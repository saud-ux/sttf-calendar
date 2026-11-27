-- مهمة مجدولة كل دقيقتين تستدعي دالة الإرسال
-- غيّر YOUR_PROJECT_REF إلى معرّف مشروعك في Supabase
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create or replace function public.sttf_run_push()
returns bigint language plpgsql security definer set search_path = '' as $$
declare rid bigint;
begin
  select net.http_post(
    url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/sttf-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select value from public.sttf_settings where key = 'cron_secret')),
    body := '{"action":"cron"}'::jsonb,
    timeout_milliseconds := 30000
  ) into rid;
  return rid;
end $$;
revoke execute on function public.sttf_run_push() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'sttf-push-every-2-min';
select cron.schedule('sttf-push-every-2-min', '*/2 * * * *', $$select public.sttf_run_push();$$);
