-- أنواع البارالمبية: فرق، فردي، زوجي
-- يسمح بالنوعين الجديدين «فرق» و«زوجي» بجانب الأنواع الحالية
alter table public.sttf_events drop constraint if exists sttf_events_type_check;
alter table public.sttf_events add constraint sttf_events_type_check
  check (type is null or type in ('أولاد','بنات','فردي','ثانيا','صعود','كأس','فرق','زوجي'));

-- البارالمبية لا تقبل إلا: فرق، فردي، زوجي (أي نوع آخر يُزال)
update public.sttf_events set type = null
  where cat = 'para' and type is not null and type not in ('فرق','فردي','زوجي');
