-- 운영 스키마 정렬: 서버 코드는 public.profiles / age_checks / consents /
-- user_roles / audit_logs 테이블만 기대한다.
-- 운영 DB에 어떤 테이블이 있는지는 가정하지 않는다. 코드가 기대하는
-- 테이블만 만들고, 이미 있으면 빠진 컬럼만 보완한다.
-- 다른 이름의 기존 테이블과 행은 건드리지 않는다.
-- 여러 번 실행해도 안전하다.

create extension if not exists pgcrypto;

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

create table if not exists public.age_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  minimum_age integer,
  confirmed boolean,
  confirmation_version text,
  checked_at timestamptz default now()
);

create table if not exists public.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  consent_type text,
  version text,
  agreed boolean,
  agreed_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists public.user_roles (
  user_id uuid references auth.users (id) on delete cascade,
  role text,
  granted_at timestamptz default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text,
  user_id uuid,
  result text,
  created_at timestamptz default now()
);

-- 같은 이름의 테이블이 다른 모양으로 먼저 있었으면 빠진 컬럼만 추가한다.
alter table public.profiles
  add column if not exists id uuid,
  add column if not exists nickname text,
  add column if not exists nickname_key text,
  add column if not exists email_normalization_key text,
  add column if not exists status text default 'active',
  add column if not exists suspended_until timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists nickname_changed_at timestamptz,
  add column if not exists created_at timestamptz default now(),
  add column if not exists updated_at timestamptz default now();

alter table public.age_checks
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists user_id uuid,
  add column if not exists minimum_age integer,
  add column if not exists confirmed boolean,
  add column if not exists confirmation_version text,
  add column if not exists checked_at timestamptz default now();

alter table public.consents
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists user_id uuid,
  add column if not exists consent_type text,
  add column if not exists version text,
  add column if not exists agreed boolean,
  add column if not exists agreed_at timestamptz,
  add column if not exists withdrawn_at timestamptz,
  add column if not exists created_at timestamptz default now();

alter table public.user_roles
  add column if not exists user_id uuid,
  add column if not exists role text,
  add column if not exists granted_at timestamptz default now();

alter table public.audit_logs
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists action text,
  add column if not exists user_id uuid,
  add column if not exists result text,
  add column if not exists created_at timestamptz default now();

alter table public.profiles
  alter column status set default 'active',
  alter column created_at set default now(),
  alter column updated_at set default now();
alter table public.age_checks
  alter column id set default gen_random_uuid(),
  alter column checked_at set default now();
alter table public.consents
  alter column id set default gen_random_uuid(),
  alter column created_at set default now();
alter table public.user_roles
  alter column granted_at set default now();
alter table public.audit_logs
  alter column id set default gen_random_uuid(),
  alter column created_at set default now();

update public.profiles
  set nickname_key = lower(nickname)
  where nickname_key is null and nickname is not null;
update public.profiles set status = 'active' where status is null;
update public.profiles set created_at = now() where created_at is null;
update public.profiles set updated_at = now() where updated_at is null;
update public.age_checks set id = gen_random_uuid() where id is null;
update public.age_checks set checked_at = now() where checked_at is null;
update public.consents set id = gen_random_uuid() where id is null;
update public.consents set created_at = now() where created_at is null;
update public.user_roles set granted_at = now() where granted_at is null;
update public.audit_logs set id = gen_random_uuid() where id is null;
update public.audit_logs set created_at = now() where created_at is null;

-- 닉네임 중복이 이미 있으면 고유 인덱스 때문에 전체가 실패하지 않게 한다.
do $$
begin
  if not exists (
    select 1 from public.profiles
    where nickname_key is not null
    group by nickname_key
    having count(*) > 1
  ) then
    execute 'create unique index if not exists profiles_nickname_key_uidx '
      || 'on public.profiles (nickname_key)';
  else
    raise notice 'nickname_key 중복이 있어 고유 인덱스 생성을 건너뜁니다.';
  end if;
end
$$;

create index if not exists profiles_email_normalization_key_idx
  on public.profiles (email_normalization_key);
create index if not exists age_checks_user_idx on public.age_checks (user_id);
create index if not exists consents_user_idx on public.consents (user_id, consent_type);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at);

alter table public.profiles enable row level security;
alter table public.age_checks enable row level security;
alter table public.consents enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_logs enable row level security;

-- 쓰기는 메타스펙 서버(service_role)만 한다.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.profiles, '
      || 'public.age_checks, public.consents, public.user_roles, '
      || 'public.audit_logs to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.profiles, public.age_checks, public.consents, '
      || 'public.user_roles, public.audit_logs from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.profiles, public.age_checks, public.consents, '
      || 'public.user_roles, public.audit_logs from authenticated';
  end if;
end
$$;

-- 기존 테이블에 코드가 채우지 않는 NOT NULL 컬럼이 남아 있으면
-- 가입 프로필 기록이 23502로 실패한다. 코드가 채우는 컬럼과
-- 기본값이 있는 컬럼은 그대로 두고, 알 수 없는 레거시 컬럼만
-- NOT NULL을 풀어 서버 기록이 막히지 않게 한다. 행은 지우지 않는다.
do $$
declare
  col record;
begin
  for col in
    select table_name, column_name
    from information_schema.columns
    where table_schema = 'public'
      and is_nullable = 'NO'
      and column_default is null
      and is_identity = 'NO'
      and not exists (
        select 1
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on kcu.constraint_schema = tc.constraint_schema
         and kcu.constraint_name = tc.constraint_name
         and kcu.table_schema = tc.table_schema
         and kcu.table_name = tc.table_name
        where tc.table_schema = 'public'
          and tc.constraint_type = 'PRIMARY KEY'
          and tc.table_name = information_schema.columns.table_name
          and kcu.column_name = information_schema.columns.column_name
      )
      and (
        (table_name = 'profiles' and column_name not in
          ('id','nickname','nickname_key','email_normalization_key','status','created_at','updated_at'))
        or (table_name = 'age_checks' and column_name not in
          ('id','user_id','minimum_age','confirmed','confirmation_version','checked_at'))
        or (table_name = 'consents' and column_name not in
          ('id','user_id','consent_type','version','agreed','agreed_at','withdrawn_at','created_at'))
        or (table_name = 'user_roles' and column_name not in
          ('user_id','role','granted_at'))
        or (table_name = 'audit_logs' and column_name not in
          ('id','action','user_id','result','created_at'))
      )
  loop
    execute format('alter table public.%I alter column %I drop not null',
      col.table_name, col.column_name);
    raise notice '%.% 레거시 NOT NULL 해제', col.table_name, col.column_name;
  end loop;
end
$$;

notify pgrst, 'reload schema';
