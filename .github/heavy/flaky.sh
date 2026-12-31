set -o pipefail
curl -fsSL https://bun.sh/install | bash -s "bun-v1.5.0" >/dev/null
ln -sf bun "$HOME/.bun/bin/bunx"; export PATH="$HOME/.bun/bin:$PATH"
bun install --frozen-lockfile >/dev/null
bun run build:shared >/dev/null & s=$!; bun run build:themes >/dev/null & t=$!; wait $s; wait $t
bun run build:components >/dev/null
if [ "$SHARD_INDEX" -lt 3 ]; then
  timeout 900 bunx vitest run --shard=1/2 > "$OUT/half.txt" 2>&1; echo "half rc=$?"; grep -E "FAIL |Tests " "$OUT/half.txt"
else
  for i in $(seq 12); do bunx vitest run src/pages/Library/Content/Page/Remakes/RemakeViewModal.test.tsx > "$OUT/one-$i.txt" 2>&1; echo "alone $i rc=$?"; done
fi
