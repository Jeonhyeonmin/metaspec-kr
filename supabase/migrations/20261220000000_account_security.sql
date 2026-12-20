-- 메타스펙 회원 원본 스키마 (Supabase Postgres)
-- 보고서 3.7·7장: 회원 원본은 Supabase 한곳, D1 이중 보관 없음.
-- 모든 회원 테이블 RLS 활성화 + 기본 전체 거부. 쓰기는 서버 전용 키로만 한다.
-- 적용: Supabase 프로젝트 생성 후 SQL Editor 또는 supabase db push로 실행한다.
-- 이 파일만으로 가입이 열리지 않는다. 대시보드에서 이메일 인증 필수,
-- 비밀번호 최소 10자, 유출 비밀번호 대조, 가입 전 훅 연결을 함께 설정한다
-- (docs/security/supabase-auth-setup.md).

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 12),
  nickname_key text not null unique,
  email_normalization_key text not null,
  status text not null default 'active' check (status in ('active', 'suspended', 'withdrawn')),
  suspended_until timestamptz,
  suspension_reason text check (suspension_reason is null or char_length(suspension_reason) <= 500),
  nickname_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists profiles_email_normalization_key_idx
  on public.profiles (email_normalization_key);

create table if not exists public.age_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  minimum_age integer not null check (minimum_age between 14 and 19),
  confirmed boolean not null,
  confirmation_version text not null,
  checked_at timestamptz not null default now()
);
create index if not exists age_checks_user_idx on public.age_checks (user_id);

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
create index if not exists consents_user_idx on public.consents (user_id, consent_type);

create table if not exists public.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('member', 'operator', 'admin')),
  granted_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
  user_id uuid,
  result text not null,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at);

-- RLS: 기본 전체 거부에서 본인 행 조회만 허용한다.
-- 삽입·수정·삭제는 어떤 정책도 만들지 않아 서버 전용 키(service_role)만 가능하다.
alter table public.profiles enable row level security;
alter table public.age_checks enable row level security;
alter table public.consents enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_logs enable row level security;

revoke all on public.profiles, public.age_checks, public.consents,
  public.user_roles, public.audit_logs from anon, authenticated;
-- 브라우저가 Supabase를 직접 부르지 않으므로 authenticated에도 권한을 주지 않는다.
-- 읽기와 쓰기 모두 메타스펙 서버(service_role)를 거친다. 아래 본인 행 정책은
-- 향후 직접 읽기를 열 때의 방어선으로 남기되, 권한이 없어 지금은 닿을 수 없다.

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated using (auth.uid() = id);
drop policy if exists age_checks_select_own on public.age_checks;
create policy age_checks_select_own on public.age_checks
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists consents_select_own on public.consents;
create policy consents_select_own on public.consents
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists user_roles_select_own on public.user_roles;
create policy user_roles_select_own on public.user_roles
  for select to authenticated using (auth.uid() = user_id);
-- audit_logs는 정책 없음 = 일반 회원·익명 접근 불가.

-- 가입 서명 비밀값 보관소. 운영자가 SQL Editor에서 직접 넣는다(저장소에 적지 않는다).
--   insert into private.auth_hook_config (key, value)
--   values ('signup_proof_secret', '<Cloudflare AUTH_SIGNUP_PROOF_SECRET와 같은 값>')
--   on conflict (key) do update set value = excluded.value;
create schema if not exists private;
create table if not exists private.auth_hook_config (
  key text primary key,
  value text not null
);
revoke all on schema private from public, anon, authenticated;
revoke all on private.auth_hook_config from public, anon, authenticated;

-- 가입 전 훅(Before User Created): 공개 API 직접 호출 우회 차단용 최종 방어선.
-- 일회용 도메인과 함께, 메타스펙 서버만 만들 수 있는 가입 서명(ms_proof)을
-- 검증한다. 서명이 없거나 틀리면 연령·동의 검사를 건너뛴 가입으로 보고 거부한다.
-- 비밀값이 설정되지 않았으면 fail-closed로 전부 거부한다.
-- 대시보드 Authentication > Hooks에서 이 함수를 연결해야 동작한다.
create or replace function public.before_user_created_disposable_email(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions
as $$
declare
  email text := lower(coalesce(event -> 'user' ->> 'email', ''));
  domain text := split_part(email, '@', 2);
  nickname text := coalesce(event -> 'user' -> 'user_metadata' ->> 'nickname', '');
  proof text := coalesce(event -> 'user' -> 'user_metadata' ->> 'ms_proof', '');
  proof_expires bigint := case
    when split_part(proof, '.', 1) ~ '^[0-9]{1,12}$'
      then split_part(proof, '.', 1)::bigint else 0 end;
  secret text;
  expected text;
  disposable text[] := array['10minutemail.com', '10minutemail.net', '20minutemail.com', '33mail.com', 'anonaddy.com', 'anonaddy.me', 'burnermail.io', 'deadaddress.com', 'dispostable.com', 'duck.com', 'emailondeck.com', 'fakeinbox.com', 'fakemail.net', 'getairmail.com', 'getnada.com', 'grr.la', 'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'harakirimail.com', 'inboxbear.com', 'inboxkitten.com', 'jetable.org', 'mailcatch.com', 'maildrop.cc', 'mailinator.com', 'mailinator.net', 'mailnesia.com', 'mailnull.com', 'mailsac.com', 'mintemail.com', 'moakt.com', 'mytemp.email', 'nada.email', 'owlymail.com', 'pokemail.net', 'proxygmail.com', 'relay.firefox.com', 'sharklasers.com', 'simplelogin.com', 'simplelogin.co', 'spam4.me', 'spambox.us', 'spamgourmet.com', 'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempmail.com', 'tempmail.net', 'tempmailaddress.com', 'tempmailo.com', 'temporarymail.com', 'throwawaymail.com', 'trashmail.at', 'trashmail.com', 'trashmail.de', 'trashmail.io', 'trashmail.me', 'trashmail.net', 'trashmail.org', 'yopmail.com', 'yopmail.fr', 'yopmail.net'];
begin
  select value into secret from private.auth_hook_config where key = 'signup_proof_secret';
  expected := proof_expires::text || '.' || encode(
    hmac(email || '|' || nickname || '|age14-v1-2026-12-20|terms-v2-2026-12-20|' || proof_expires::text,
      coalesce(secret, ''), 'sha256'),
    'hex'
  );
  if secret is null or proof <> expected
     or proof_expires < extract(epoch from now())::bigint
     or proof_expires > extract(epoch from now())::bigint + 900 then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', '메타스펙 회원가입 화면에서 가입해 주세요.'
      )
    );
  end if;
  if exists (
    select 1 from unnest(disposable) as d
    where domain = d or domain like '%.' || d
  ) then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', '사용할 수 없는 이메일입니다.'
      )
    );
  end if;
  return event;
end;
$$;

revoke execute on function public.before_user_created_disposable_email(jsonb)
  from public, anon, authenticated;
grant execute on function public.before_user_created_disposable_email(jsonb)
  to supabase_auth_admin;
