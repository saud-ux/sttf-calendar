-- البرنامج الزمني للاتحاد السعودي لكرة الطاولة — قاعدة البيانات
-- 1) المواعيد المشتركة (يقرأها ويعدّلها كل من يفتح الرابط)
create table if not exists public.sttf_events (
  id          text primary key check (char_length(id) between 1 and 80),
  title       text not null check (char_length(title) between 1 and 200),
  start_date  date not null,
  end_date    date not null,
  start_time  text check (start_time is null or start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  place       text check (place is null or char_length(place) <= 200),
  notes       text check (notes is null or char_length(notes) <= 2000),
  cat         text not null default 'mine' check (cat in ('sport','para','asia','study','holiday','mine')),
  type        text check (type is null or type in ('أولاد','بنات','فردي','ثانيا','صعود','كأس')),
  color       text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),
  approx      boolean not null default false,
  days        int check (days is null or days between 0 and 400),
  updated_at  timestamptz not null default now(),
  constraint sttf_events_dates check (end_date >= start_date and end_date - start_date <= 400)
);

create or replace function public.sttf_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists sttf_events_touch on public.sttf_events;
create trigger sttf_events_touch before update on public.sttf_events
  for each row execute function public.sttf_touch();

alter table public.sttf_events enable row level security;
drop policy if exists "sttf_events_select" on public.sttf_events;
drop policy if exists "sttf_events_insert" on public.sttf_events;
drop policy if exists "sttf_events_update" on public.sttf_events;
drop policy if exists "sttf_events_delete" on public.sttf_events;
-- رابط واحد يعدّل فيه الجميع (حسب طلب صاحب المشروع)
create policy "sttf_events_select" on public.sttf_events for select to anon, authenticated using (true);
create policy "sttf_events_insert" on public.sttf_events for insert to anon, authenticated with check (true);
create policy "sttf_events_update" on public.sttf_events for update to anon, authenticated using (true) with check (true);
create policy "sttf_events_delete" on public.sttf_events for delete to anon, authenticated using (true);
revoke all on public.sttf_events from anon, authenticated;
grant select, insert, update, delete on public.sttf_events to anon, authenticated;
grant select, insert, update, delete on public.sttf_events to service_role;

-- 2) اشتراكات الإشعارات (لا يصل لها إلا السيرفر)
create table if not exists public.sttf_push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);
create table if not exists public.sttf_alarms (
  endpoint   text not null references public.sttf_push_subs(endpoint) on delete cascade,
  event_id   text not null,
  offset_key text not null check (offset_key in ('start','1h','1d','1w')),
  primary key (endpoint, event_id)
);
create table if not exists public.sttf_sent (
  endpoint  text not null,
  event_id  text not null,
  fire_key  text not null,
  sent_at   timestamptz not null default now(),
  primary key (endpoint, event_id, fire_key)
);
create index if not exists sttf_alarms_event_idx on public.sttf_alarms(event_id);
alter table public.sttf_push_subs enable row level security;
alter table public.sttf_alarms   enable row level security;
alter table public.sttf_sent     enable row level security;
revoke all on public.sttf_push_subs, public.sttf_alarms, public.sttf_sent from anon, authenticated;

-- 3) التنبيهات المستحقة الآن (تُحسب من التاريخ الحالي للموعد، فلو انسحب الموعد يتعدل التنبيه تلقائياً)
create or replace function public.sttf_due_alarms()
returns table (endpoint text, p256dh text, auth text, event_id text, title text,
               start_date date, end_date date, start_time text, place text, offset_key text, fire_key text)
language sql stable security definer set search_path = '' as $$
  with x as (
    select a.endpoint, s.p256dh, s.auth, e.id as event_id, e.title, e.start_date, e.end_date, e.start_time, e.place, a.offset_key,
           ((e.start_date + coalesce(e.start_time, '08:00')::time) at time zone 'Asia/Riyadh')
             - case a.offset_key when 'start' then interval '0' when '1h' then interval '1 hour'
                                 when '1d' then interval '1 day' else interval '7 days' end as fire_ts,
           e.start_date::text || '|' || coalesce(e.start_time, '') || '|' || a.offset_key as fire_key
    from public.sttf_alarms a
    join public.sttf_push_subs s on s.endpoint = a.endpoint
    join public.sttf_events e on e.id = a.event_id
  )
  select x.endpoint, x.p256dh, x.auth, x.event_id, x.title, x.start_date, x.end_date, x.start_time, x.place, x.offset_key, x.fire_key
  from x
  where x.fire_ts <= now()
    and x.fire_ts > now() - interval '6 hours'
    and not exists (select 1 from public.sttf_sent t
                    where t.endpoint = x.endpoint and t.event_id = x.event_id and t.fire_key = x.fire_key)
  limit 2000;
$$;
revoke execute on function public.sttf_due_alarms() from public, anon, authenticated;
grant execute on function public.sttf_due_alarms() to service_role;

-- 4) البيانات الأولية للموسم
insert into public.sttf_events (id,title,start_date,end_date,start_time,place,notes,cat,type,color,approx,days) values
('s1','دوري 19-17-15-13 أولاد - التجمع الأول','2026-10-05','2026-10-09',null,'الصالة الخضراء - الرياض',null,'sport','أولاد',null,false,4),
('s2','دوري 13-15-17-19 بنات وسيدات - التجمع الأول','2026-10-15','2026-10-17',null,'نادي الرياض',null,'sport','بنات',null,false,3),
('s3','بطولة الفردي 11-13-15-17-19 أولاد - التجمع الأول','2026-10-21','2026-10-24',null,'الملز - الرياض',null,'sport','فردي',null,false,4),
('s4','دوري 19-17-15-13 أولاد - التجمع الثاني','2026-11-03','2026-11-05',null,'مدينة الأمير عبدالله بن جلوي - الأحساء',null,'sport','أولاد',null,false,4),
('s5','دوري ثانيا وأندية الدرجة الأولى - التجمع الأول','2026-11-12','2026-11-14',null,'مدينة الأمير عبدالله بن جلوي - الأحساء',null,'sport','ثانيا',null,false,3),
('s6','بطولة الفردي 11-13-15-17-19 سيدات وبنات - التجمع الأول','2026-11-18','2026-11-20',null,'الصالة الخضراء - الرياض',null,'sport','فردي',null,false,3),
('s7','بطولة الفردي رجال - التجمع الأول','2026-12-09','2026-12-11',null,'الصالة الخضراء - الرياض',null,'sport','فردي',null,false,3),
('s8','دوري ثانيا وأندية الدرجة الأولى - التجمع الثاني','2026-12-15','2026-12-17',null,'الشرائع - مكة',null,'sport','ثانيا',null,false,3),
('s9','دوري 19-17-15-13 أولاد - التجمع الثالث','2026-12-22','2026-12-25',null,'نادي أحد - المدينة المنورة',null,'sport','أولاد',null,false,4),
('s10','دوري ثانيا وأندية الدرجة الأولى - التجمع الثالث','2027-01-07','2027-01-09',null,'مدينة الأمير نايف الرياضية - القطيف',null,'sport','ثانيا',null,false,3),
('s11','بطولة الصعود 17-15-13 للفئات العمرية','2027-01-13','2027-01-16',null,'نادي أحد - المدينة المنورة',null,'sport','صعود',null,false,4),
('s12','دوري 13-15-17-19 بنات وسيدات - التجمع الثاني','2027-01-19','2027-01-23',null,'الصالة الخضراء - الرياض',null,'sport','بنات',null,false,3),
('s13','بطولة الصعود الدرجة الثانية رجال - 19','2027-01-27','2027-01-30',null,'المجمعة',null,'sport','صعود',null,false,3),
('s14','دوري 19-17-15-13 أولاد - التجمع الرابع','2027-02-02','2027-02-05',null,'الصالة الخضراء - الرياض',null,'sport','أولاد',null,false,4),
('s15','دوري ثانيا وأندية الدرجة الأولى - التجمع الرابع','2027-03-16','2027-03-18',null,'الصالة الخضراء - الرياض',null,'sport','ثانيا',null,false,3),
('s16','دوري ثانيا للمحترفين - التجمع الخامس','2027-03-19','2027-03-20',null,'الصالة الخضراء - الرياض',null,'sport','ثانيا',null,false,2),
('s17','بطولة الفردي رجال - التجمع الثاني','2027-04-07','2027-04-09',null,'TBD',null,'sport','فردي',null,false,3),
('s18','بطولة الفردي 11-13-15-17-19 أولاد - التجمع الثاني','2027-04-21','2027-04-23',null,'TBD',null,'sport','فردي',null,false,3),
('s19','بطولة الفردي 11-13-15-17-19 سيدات وبنات - التجمع الثاني','2027-04-27','2027-04-29',null,'TBD',null,'sport','فردي',null,false,3),
('s20','كأس الاتحاد السعودي','2027-05-05','2027-05-08',null,'الصالة الخضراء - الرياض',null,'sport','كأس',null,false,4),
('st1','بداية العام الدراسي 1448-1449','2026-08-23','2026-08-23',null,null,null,'study',null,null,false,null),
('st2','بداية الفصل الدراسي الثاني','2027-01-17','2027-01-17',null,null,null,'study',null,null,false,null),
('st3','بداية إجازة نهاية العام (بعد دوام الخميس)','2027-06-24','2027-06-24',null,null,null,'study',null,null,true,null),
('h1','إجازة اليوم الوطني','2026-09-23','2026-09-24',null,null,null,'holiday',null,null,false,null),
('h2','إجازة الخريف','2026-11-20','2026-11-28',null,null,null,'holiday',null,null,true,null),
('h3','إجازة منتصف العام','2027-01-07','2027-01-16',null,null,null,'holiday',null,null,true,null),
('h4','إجازة يوم التأسيس','2027-02-21','2027-02-22',null,null,null,'holiday',null,null,false,null),
('h5','بداية إجازة عيد الفطر','2027-02-25','2027-02-25',null,null,null,'holiday',null,null,true,null),
('h6','يوم العلم','2027-03-11','2027-03-11',null,null,null,'holiday',null,null,false,null)
on conflict (id) do nothing;
