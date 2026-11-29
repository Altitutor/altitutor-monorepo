alter table public.admin_ai_chat_threads
  drop constraint admin_ai_chat_threads_reasoning_effort_check,
  add constraint admin_ai_chat_threads_reasoning_effort_check
    check (reasoning_effort in ('none', 'low', 'medium', 'high', 'xhigh', 'max'));

alter table public.admin_ai_chat_settings
  add column reasoning_effort text check (reasoning_effort in ('none', 'low', 'medium', 'high', 'xhigh', 'max'));
