-- «المساعد» (الشات) في نسخة الإدارة: سجل استخدام لحد الرسائل بالساعة — للسيرفر فقط
create table if not exists public.sttf_chat_usage (
  id    bigint generated always as identity primary key,
  at    timestamptz not null default now(),
  model text
);
create index if not exists sttf_chat_usage_at_idx on public.sttf_chat_usage(at);
alter table public.sttf_chat_usage enable row level security;
revoke all on public.sttf_chat_usage from anon, authenticated;
grant select, insert, delete on public.sttf_chat_usage to service_role;
-- نموذج المساعد يُحفظ في sttf_settings بالمفتاح chat_model (الافتراضي أوبس إذا ما وُجد)
