-- 운영 스키마 정렬: 서버 코드는 public.profiles / age_checks / consents /
-- user_roles / audit_logs 테이블을 기대한다. 운영 DB에 member_profiles 등
-- 다른 이름의 테이블만 있으면 프로필 기록이 실패해 가입이 깨진다.
-- 이 파일은 코드가 기대하는 테이블을 정확한 컬럼으로 만들고(있으면 유지),
-- service_role 권한과 RLS를 보장한 뒤 PostgREST 스키마 캐시를 새로 읽게 한다.
-- 기존 member_* 테이블과 행은 지우지 않는다. 여러 번 실행해도 안전하다.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null,
  nickname_key text not null,
  email_normalization_key text,
  status text not null default 'active' check (status in ('active', 'suspended', 'withdrawn')),
  suspended_until timestamptz,
  suspension_reason text,
  nickname_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.age_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  minimum_age integer not null,
  confirmed boolean not null,
  confirmation_version text not null,
  checked_at timestamptz not null default now()
);

create table if not exists public.consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  consent_type text not null check (consent_type in ('terms', 'privacy', 'marketing_email')),
  version text not null,
  agreed boolean not null,
  agreed_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('member', 'operator', 'admin')),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  user_id uuid,
  result text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists profiles_nickname_key_uidx
  on public.profiles (nickname_key);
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

-- 쓰기는 메타스펙 서버(service_role)만 한다. 기본 권한이 빠져 있으면
-- PostgREST가 403으로 거부하므로 명시적으로 부여한다.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update, delete on public.profiles, '
      || 'public.age_checks, public.consents, public.user_roles, '
      || 'public.audit_logs to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.profiles, public.age_checks, public.consents, '
      || 'public.user_roles, public.audit_logs from anon, authenticated';
  end if;
end
$$;

-- PostgREST가 새 테이블을 바로 인식하게 스키마 캐시를 새로 읽는다.
notify pgrst, 'reload schema';
