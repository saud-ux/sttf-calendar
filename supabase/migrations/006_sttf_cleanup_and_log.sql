-- 1) إزالة بقايا الإشعارات (أُزيلت من الموقع): المهمة المجدولة والدوال والجداول والمفاتيح
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'sttf-push-every-2-min';
  end if;
end $$;
drop function if exists public.sttf_run_push();
drop function if exists public.sttf_due_alarms();
drop table if exists public.sttf_sent;
drop table if exists public.sttf_alarms;
drop table if exists public.sttf_push_subs;
delete from public.sttf_settings where key in ('cron_secret', 'vapid_public', 'vapid_private');

-- 2) سجل التعديلات: كل إضافة/تعديل/حذف على المواعيد ينحفظ تلقائياً (للسيرفر فقط)
create table if not exists public.sttf_events_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  action    text not null check (action in ('insert', 'update', 'delete')),
  event_id  text not null,
  old_row   jsonb,
  new_row   jsonb
);
create index if not exists sttf_events_log_at_idx on public.sttf_events_log (at desc);
alter table public.sttf_events_log enable row level security;
revoke all on public.sttf_events_log from anon, authenticated;
grant select, insert, delete on public.sttf_events_log to service_role;

create or replace function public.sttf_log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb; n jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.sttf_events_log (action, event_id, new_row) values ('insert', new.id, to_jsonb(new) - 'updated_at');
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old) - 'updated_at'; n := to_jsonb(new) - 'updated_at';
    if o is distinct from n then
      insert into public.sttf_events_log (action, event_id, old_row, new_row) values ('update', new.id, o, n);
    end if;
  else
    insert into public.sttf_events_log (action, event_id, old_row) values ('delete', old.id, to_jsonb(old) - 'updated_at');
  end if;
  return null;
end $$;
revoke execute on function public.sttf_log_change() from public, anon, authenticated;

drop trigger if exists sttf_events_log_trg on public.sttf_events;
create trigger sttf_events_log_trg after insert or update or delete on public.sttf_events
  for each row execute function public.sttf_log_change();
