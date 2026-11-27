-- إعدادات داخلية للسيرفر فقط (مفاتيح VAPID تُنشأ تلقائياً أول مرة، وسر المهمة المجدولة)
create table if not exists public.sttf_settings (
  key   text primary key,
  value text not null
);
alter table public.sttf_settings enable row level security;
revoke all on public.sttf_settings from anon, authenticated;
grant select, insert, update, delete on public.sttf_settings, public.sttf_push_subs, public.sttf_alarms, public.sttf_sent to service_role;
insert into public.sttf_settings (key, value)
values ('cron_secret', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;
