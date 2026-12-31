\pset footer off
select 'project', p.title, u.username, p.difficulty_level, coalesce(p.moderation,'-'), p.is_draft, p.deleted, p.published_at is null, p.comment_count, (select count(*) from project_steps s where s.project_id=p.id), (select count(*) from remakes r where r.project_id=p.id), (current_date - p.created_at::date) from projects p join profiles u on u.id=p.created_by order by p.title;
select 'research', r.title, u.username, r.status, r.collaborators, r.is_draft, r.deleted, (select string_agg(x.title||'#'||x."order"||case when x.is_draft then ' draft' else '' end, '; ' order by x."order") from research_updates x where x.research_id=r.id) from research r join profiles u on u.id=r.created_by order by r.title;
select 'question', q.title, u.username, q.is_draft, q.deleted, q.comment_count, a.username from questions q join profiles u on u.id=q.created_by left join comments c on c.id=q.accepted_answer_id left join profiles a on a.id=c.created_by order by q.title;
select 'news', n.title, u.username, n.is_draft, n.deleted, n.content_reach, n.poll is not null, (select string_agg(b.name,',') from news_badges_relations nb join profile_badges b on b.id=nb.profile_badge_id where nb.news_id=n.id), n.summary from news n join profiles u on u.id=n.created_by order by n.title;
select 'option', description, vote_count, (select count(*) from poll_votes v where v.poll_option_id=o.id) from poll_options o order by description;
select 'pin', u.username, m.moderation, coalesce(m.moderation_feedback,'-'), m.name from map_pins m join profiles u on u.id=m.profile_id order by u.username;
select 'organisation', username, moderation, coalesce(moderation_feedback,'-') from profiles where moderation is not null order by username;
select 'votes', content_type, count(*) from useful_votes group by 2 order by 2;
select 'BAD comment count', q.title from questions q where q.comment_count <> (select count(*) from comments c where c.source_type='questions' and c.source_id=q.id and c.deleted is not true);
select 'BAD vote count', o.description from poll_options o where o.vote_count <> (select count(*) from poll_votes v where v.poll_option_id=o.id);
select 'BAD project tag', p.title from projects p, unnest(p.tags) t where not exists (select 1 from tags g where g.id::text=t);
select 'BAD research tag', r.title from research r, unnest(r.tags) t where not exists (select 1 from tags g where g.id::text=t);
select 'BAD pin', u.username from map_pins m join profiles u on u.id=m.profile_id where u.moderation is not null and (m.moderation, coalesce(m.moderation_feedback,'')) is distinct from (u.moderation, coalesce(u.moderation_feedback,''));
select 'BAD future date', title from projects where created_at > now() + interval '1 minute';
