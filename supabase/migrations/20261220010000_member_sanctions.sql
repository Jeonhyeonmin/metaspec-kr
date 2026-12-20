-- 회원 제재 기간·사유. 이미 첫 마이그레이션을 적용한 프로젝트용이다.
-- 제재 실행과 해제는 메타스펙 서버(service_role)만 하며, RLS 정책은 바꾸지 않는다.
-- 멱등성: 여러 번 실행해도 안전하고, profiles가 아직 없거나
-- status 컬럼이 없는 기존 profiles에도 적용된다.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text,
  nickname_key text,
  email_normalization_key text,
  status text default 'active',
  suspended_until timestamptz,
  suspension_reason text,
  nickname_changed_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

alter table public.profiles
  add column if not exists status text default 'active',
  add column if not exists suspended_until timestamptz,
  add column if not exists suspension_reason text;

alter table public.profiles
  alter column status set default 'active';
update public.profiles set status = 'active' where status is null;

do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('profiles_status_check',
       'check (status in (''active'', ''suspended'', ''withdrawn''))'),
      ('profiles_suspension_reason_length_check',
       'check (suspension_reason is null or char_length(suspension_reason) <= 500)')
    ) as t(constraint_name, definition)
  loop
    if not exists (
      select 1 from pg_constraint
      where conrelid = 'public.profiles'::regclass
        and conname = item.constraint_name
    ) then
      execute format(
        'alter table public.profiles add constraint %I %s not valid',
        item.constraint_name, item.definition
      );
    end if;
    begin
      execute format(
        'alter table public.profiles validate constraint %I',
        item.constraint_name
      );
    exception when others then
      raise notice 'public.profiles 제약 % 검증 보류: %',
        item.constraint_name, sqlerrm;
    end;
  end loop;
end
$$;

create index if not exists profiles_status_suspended_until_idx
  on public.profiles (status, suspended_until);
