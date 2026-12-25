import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { getAccountDb } from '#account-db';
import { config } from '#load-config';
import { insertUser } from '#services/user-service';

import { loginWithOpenIdFinalize, loginWithOpenIdSetup } from './openid';

// A real provider over HTTP, so that the library's own checks run.
const CLIENT_SECRET = 'a-client-secret-long-enough-for-hs256';

type Alg = 'RS256' | 'ES256' | 'EdDSA' | 'ML-DSA-65' | 'HS256';

function keyPair(alg: Alg) {
  switch (alg) {
    case 'RS256':
      return generateKeyPairSync('rsa', { modulusLength: 2048 });
    case 'ES256':
      return generateKeyPairSync('ec', { namedCurve: 'P-256' });
    case 'ML-DSA-65':
      // The Node 22 types do not list ML-DSA yet.
      return generateKeyPairSync('ml-dsa-65' as 'ed25519');
    default:
      return generateKeyPairSync('ed25519');
  }
}

function signToken(alg: Alg, key: KeyObject, secret: string, claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const data = `${encode({ alg, kid: 'key' })}.${encode(claims)}`;
  let signature: Buffer;
  if (alg === 'HS256') {
    signature = createHmac('sha256', secret).update(data).digest();
  } else if (alg === 'ES256') {
    signature = sign('sha256', Buffer.from(data), {
      key,
      dsaEncoding: 'ieee-p1363',
    });
  } else {
    signature = sign(alg === 'RS256' ? 'sha256' : null, Buffer.from(data), key);
  }
  return `${data}.${signature.toString('base64url')}`;
}

let server: Server;
let base: string;
let options: {
  alg: Alg;
  forged?: boolean;
  userInfo: Record<string, unknown>;
  issuer?: string;
};
let publicKey: KeyObject;
let privateKey: KeyObject;
let authorization: string | undefined;

beforeAll(async () => {
  server = createServer((req, res) => {
    const json = (body: object) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/.well-known/openid-configuration') {
      return json({
        issuer: options.issuer ?? base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        userinfo_endpoint: `${base}/userinfo`,
        jwks_uri: `${base}/jwks`,
        id_token_signing_alg_values_supported: [options.alg],
      });
    }
    if (req.url === '/jwks') {
      return json({
        keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'key' }],
      });
    }
    if (req.url === '/token') {
      authorization = req.headers.authorization;
      const now = Math.floor(Date.now() / 1000);
      const key = options.forged ? keyPair(options.alg).privateKey : privateKey;
      return json({
        access_token: 'access',
        token_type: 'Bearer',
        expires_in: 3600,
        id_token: signToken(
          options.alg,
          key,
          options.forged ? `not-${CLIENT_SECRET}` : CLIENT_SECRET,
          {
            iss: options.issuer ?? base,
            aud: 'client',
            sub: 'subject',
            iat: now,
            exp: now + 300,
          },
        ),
      });
    }
    return json(options.userInfo);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  insertUser('provider-user', 'provider-admin', '', 1, 'BASIC');
});

afterEach(() => {
  const db = getAccountDb();
  db.mutate("DELETE FROM auth WHERE method = 'openid'");
  db.mutate('DELETE FROM pending_openid_requests');
  db.mutate("DELETE FROM sessions WHERE auth_method = 'openid'");
  db.mutate("DELETE FROM users WHERE id = 'provider-user'");
});

async function signIn(
  next: Partial<typeof options>,
  settings: Record<string, unknown> = {},
) {
  options = {
    alg: 'RS256',
    userInfo: { sub: 'subject', preferred_username: 'provider-admin' },
    ...next,
  };
  if (options.alg !== 'HS256') {
    ({ publicKey, privateKey } = keyPair(options.alg));
  }
  getAccountDb().mutate(
    "INSERT INTO auth (method, active, extra_data) VALUES ('openid', 1, ?)",
    [
      JSON.stringify({
        issuer: base,
        client_id: 'client',
        client_secret: CLIENT_SECRET,
        server_hostname: 'https://actual.example',
        ...settings,
      }),
    ],
  );
  const start = await loginWithOpenIdSetup('https://actual.example');
  const state = new URL(start.url ?? '').searchParams.get('state');
  return loginWithOpenIdFinalize({ code: `code-${state}`, state });
}

const signedIn = { url: expect.stringContaining('/openid-cb?token=') };

it.each(['RS256', 'ES256', 'EdDSA', 'ML-DSA-65', 'HS256'] as const)(
  'signs in with a %s ID token',
  async alg => {
    expect(await signIn({ alg })).toEqual(signedIn);
    expect(authorization).toMatch(/^Basic /);
  },
);

it.each(['RS256', 'ES256', 'EdDSA', 'ML-DSA-65', 'HS256'] as const)(
  'rejects a %s ID token signed with another key',
  async alg => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await signIn({ alg, forged: true })).toEqual({
      error: 'openid-grant-failed',
    });
  },
);

it('accepts an issuer that differs from the configured URL', async () => {
  expect(await signIn({ issuer: 'https://issuer.example/' })).toEqual(signedIn);
});

it('accepts user info without "sub" from an OAuth 2.0 provider', async () => {
  expect(
    await signIn(
      { userInfo: { login: 'provider-admin' } },
      { authMethod: 'oauth2' },
    ),
  ).toEqual(signedIn);
});

it('takes the session expiry from the provider', async () => {
  const previous = config.get('token_expiration');
  config.set('token_expiration', 'openid-provider');
  onTestFinished(() => {
    config.set('token_expiration', previous);
  });

  await signIn({});

  const { expires_at } = getAccountDb().first(
    "SELECT expires_at FROM sessions WHERE auth_method = 'openid'",
  );
  expect(expires_at - Math.floor(Date.now() / 1000)).toBeGreaterThan(3500);
});
