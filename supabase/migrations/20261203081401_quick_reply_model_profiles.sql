alter table public.admin_quick_reply_settings
  add column default_model_profile_id uuid references public.ucat_ai_generation_model_profiles(id) on delete set null,
  add column mail_model_profile_id uuid references public.ucat_ai_generation_model_profiles(id) on delete set null,
  add column messages_model_profile_id uuid references public.ucat_ai_generation_model_profiles(id) on delete set null;

-- Preserve unambiguous overrides on the original provider. The implicit Luna
-- default and unmapped selections inherit. Retain the old columns for rolling deploys.
with legacy_profiles as (
  select profile.model, (array_agg(profile.id))[1] as id
  from public.ucat_ai_generation_model_profiles as profile
  join public.ucat_ai_generation_providers as provider on provider.id = profile.provider_id
  where profile.is_enabled and provider.is_enabled
    and provider.provider_kind = 'chat_completions'
    and rtrim(provider.base_url, '/') = 'https://api.openai.com/v1'
    and provider.secret_env_var_name = 'OPENAI_API_KEY'
  group by profile.model
  having count(*) = 1
)
update public.admin_quick_reply_settings as settings
set default_model_profile_id = (select id from legacy_profiles where model = settings.default_model and settings.default_model <> 'gpt-6-luna'),
    mail_model_profile_id = (select id from legacy_profiles where model = settings.mail_model),
    messages_model_profile_id = (select id from legacy_profiles where model = settings.messages_model);
