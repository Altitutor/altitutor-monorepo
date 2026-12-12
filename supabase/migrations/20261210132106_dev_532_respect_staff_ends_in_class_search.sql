-- Keep current Staff in both the Class search filter and relationship payload
-- until their scheduled end, preserving the native search implementation.
do $$
declare
  definition text := pg_get_functiondef(
    'public.search_classes_admin_core(text,text[],uuid[],uuid[],uuid[],boolean,boolean,boolean,integer,integer,text,boolean)'::regprocedure
  );
  old_clause constant text := 'cs.unassigned_at IS NULL';
  effective_clause constant text := '(cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now()))';
begin
  if length(definition) - length(replace(definition, old_clause, '')) <> 2 * length(old_clause) then
    raise exception 'Expected two Class Staff coverage predicates in Class search';
  end if;
  execute replace(definition, old_clause, effective_clause);
end;
$$;
