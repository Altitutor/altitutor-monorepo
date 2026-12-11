-- Rank only published metadata visible through the existing Files policies.
-- Return one extra result so the caller can show whether more matches exist.
create function public.search_admin_agent_published_skills(p_terms text[], p_offset integer)
returns table(id uuid, document_id uuid, title text, description text, document_revision bigint, approved_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with phrases as (
    select lower(btrim(term)) as phrase
    from unnest(p_terms[1:8]) term
    where length(btrim(term)) between 2 and 80
  ),
  tokens as (
    select distinct token
    from phrases cross join lateral regexp_split_to_table(phrase, '[^[:alnum:]]+') token
    where length(token)>=2
    order by token
    limit 16
  ), search_words as (
    select distinct word
    from tokens cross join lateral unnest(tsvector_to_array(to_tsvector('pg_catalog.english',token))) word
  )
  select skill.id, skill.document_id, skill.title, skill.description, skill.document_revision, skill.approved_at
  from public.workspace_skill_revisions skill
  cross join lateral (
    select tsvector_to_array(to_tsvector('pg_catalog.english',skill.title)) as title,
      tsvector_to_array(to_tsvector('pg_catalog.english',coalesce(skill.description,''))) as description
  ) words
  cross join lateral (
    select count(*) terms,
      count(*) filter (where word=any(words.title) or word=any(words.description)) matches,
      count(*) filter (where word=any(words.title)) title_matches,
      exists(select 1 from phrases where phrase=lower(btrim(skill.title))) exact_title
    from search_words
  ) relevance
  where skill.revoked_at is null and (relevance.exact_title or (relevance.terms>0 and relevance.matches=relevance.terms))
  order by relevance.exact_title desc,
    relevance.matches desc, relevance.title_matches desc, lower(skill.title), skill.id
  limit 21 offset least(greatest(coalesce(p_offset,0),0),100000);
$$;
revoke all on function public.search_admin_agent_published_skills(text[],integer) from public, anon;
grant execute on function public.search_admin_agent_published_skills(text[],integer) to authenticated;
