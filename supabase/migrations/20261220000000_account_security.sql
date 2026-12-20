-- 메타스펙 회원 원본 스키마 (Supabase Postgres)
-- 보고서 3.7·7장: 회원 원본은 Supabase 한곳, D1 이중 보관 없음.
-- 모든 회원 테이블 RLS 활성화 + 기본 전체 거부. 쓰기는 서버 전용 키로만 한다.
-- 적용: Supabase 프로젝트 생성 후 SQL Editor 또는 supabase db push로 실행한다.
-- 이 파일만으로 가입이 열리지 않는다. 대시보드에서 이메일 인증 필수,
-- 비밀번호 최소 10자, 유출 비밀번호 대조, 가입 전 훅 연결을 함께 설정한다
-- (docs/security/supabase-auth-setup.md).
--
-- 멱등성: 여러 번 실행해도 안전하다. 같은 이름의 테이블이 다른 모양으로
-- 먼저 있어도(예: Supabase 예제 profiles) create table if not exists에서
-- 멈추지 않고, 아래 복구 구간이 누락 컬럼·기본값·제약·인덱스·RLS 정책·
-- 가입 전 훅 함수를 모두 채운다. 기존 행은 지우지 않는다. 기존 행이
-- 새 제약을 어기면 제약은 NOT VALID로 걸어 새 행부터 강제하고, 검증
-- 실패는 notice로 남긴다(운영자가 데이터를 정리한 뒤 재실행하면 검증된다).

create extension if not exists pgcrypto;

-- 가입 전 훅은 supabase_auth_admin 역할로 실행되므로 public 스키마 사용
-- 권한이 필요하다. 역할이 없는 환경(로컬 Postgres 등)에서는 건너뛴다.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant usage on schema public to supabase_auth_admin';
  end if;
end
$$;

-- 1) 테이블 생성 (없을 때만). 제약은 3) 복구 구간에서 일괄 적용한다.
create table if not exists public.profiles (
  id uuid,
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
  id uuid default gen_random_uuid(),
  user_id uuid,
  minimum_age integer,
  confirmed boolean,
  confirmation_version text,
  checked_at timestamptz default now()
);

create table if not exists public.consents (
  id uuid default gen_random_uuid(),
  user_id uuid,
  consent_type text,
  version text,
  agreed boolean,
  agreed_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists public.user_roles (
  user_id uuid,
  role text,
  granted_at timestamptz default now()
);

create table if not exists public.audit_logs (
  id uuid default gen_random_uuid(),
  action text,
  user_id uuid,
  result text,
  created_at timestamptz default now()
);

-- 가입 서명 비밀값 보관소. 운영자가 SQL Editor에서 직접 넣는다(저장소에 적지 않는다).
--   insert into private.auth_hook_config (key, value)
--   values ('signup_proof_secret', '<Cloudflare AUTH_SIGNUP_PROOF_SECRET와 같은 값>')
--   on conflict (key) do update set value = excluded.value;
create schema if not exists private;
create table if not exists private.auth_hook_config (
  key text,
  value text
);

-- 2) 기존 테이블에 누락 컬럼·기본값 채우기.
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
alter table public.profiles
  alter column status set default 'active',
  alter column created_at set default now(),
  alter column updated_at set default now();
update public.profiles set status = 'active' where status is null;
update public.profiles set created_at = now() where created_at is null;
update public.profiles set updated_at = now() where updated_at is null;

alter table public.age_checks
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists user_id uuid,
  add column if not exists minimum_age integer,
  add column if not exists confirmed boolean,
  add column if not exists confirmation_version text,
  add column if not exists checked_at timestamptz default now();
alter table public.age_checks
  alter column id set default gen_random_uuid(),
  alter column checked_at set default now();
update public.age_checks set id = gen_random_uuid() where id is null;
update public.age_checks set checked_at = now() where checked_at is null;

alter table public.consents
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists user_id uuid,
  add column if not exists consent_type text,
  add column if not exists version text,
  add column if not exists agreed boolean,
  add column if not exists agreed_at timestamptz,
  add column if not exists withdrawn_at timestamptz,
  add column if not exists created_at timestamptz default now();
alter table public.consents
  alter column id set default gen_random_uuid(),
  alter column created_at set default now();
update public.consents set id = gen_random_uuid() where id is null;
update public.consents set created_at = now() where created_at is null;

alter table public.user_roles
  add column if not exists user_id uuid,
  add column if not exists role text,
  add column if not exists granted_at timestamptz default now();
alter table public.user_roles
  alter column granted_at set default now();
update public.user_roles set granted_at = now() where granted_at is null;

alter table public.audit_logs
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists action text,
  add column if not exists user_id uuid,
  add column if not exists result text,
  add column if not exists created_at timestamptz default now();
alter table public.audit_logs
  alter column id set default gen_random_uuid(),
  alter column created_at set default now();
update public.audit_logs set id = gen_random_uuid() where id is null;
update public.audit_logs set created_at = now() where created_at is null;

alter table private.auth_hook_config
  add column if not exists key text,
  add column if not exists value text;

-- 3) 제약 복구. 이미 있으면 건너뛰고, 기존 행이 어기면 NOT VALID로
--    걸어 새 행부터 강제한다(검증은 데이터 정리 후 재실행 때 통과).
do $$
declare
  item record;
  has_null boolean;
  has_dup boolean;
begin
  -- NOT NULL: 빈 값이 없을 때만 건다.
  for item in
    select * from (values
      ('public', 'profiles', 'id'),
      ('public', 'profiles', 'nickname'),
      ('public', 'profiles', 'nickname_key'),
      ('public', 'profiles', 'email_normalization_key'),
      ('public', 'profiles', 'status'),
      ('public', 'profiles', 'created_at'),
      ('public', 'profiles', 'updated_at'),
      ('public', 'age_checks', 'id'),
      ('public', 'age_checks', 'user_id'),
      ('public', 'age_checks', 'minimum_age'),
      ('public', 'age_checks', 'confirmed'),
      ('public', 'age_checks', 'confirmation_version'),
      ('public', 'age_checks', 'checked_at'),
      ('public', 'consents', 'id'),
      ('public', 'consents', 'user_id'),
      ('public', 'consents', 'consent_type'),
      ('public', 'consents', 'version'),
      ('public', 'consents', 'agreed'),
      ('public', 'consents', 'created_at'),
      ('public', 'user_roles', 'user_id'),
      ('public', 'user_roles', 'role'),
      ('public', 'user_roles', 'granted_at'),
      ('public', 'audit_logs', 'id'),
      ('public', 'audit_logs', 'action'),
      ('public', 'audit_logs', 'result'),
      ('public', 'audit_logs', 'created_at'),
      ('private', 'auth_hook_config', 'key'),
      ('private', 'auth_hook_config', 'value')
    ) as t(schema_name, table_name, column_name)
  loop
    execute format(
      'select exists (select 1 from %I.%I where %I is null)',
      item.schema_name, item.table_name, item.column_name
    ) into has_null;
    if not has_null then
      execute format(
        'alter table %I.%I alter column %I set not null',
        item.schema_name, item.table_name, item.column_name
      );
    else
      raise notice '%.%.% 에 빈 값이 있어 NOT NULL을 건너뜁니다',
        item.schema_name, item.table_name, item.column_name;
    end if;
  end loop;

  -- 기본 키: 없을 때만, 빈 값·중복이 없을 때만 건다.
  for item in
    select * from (values
      ('public', 'profiles', 'id'),
      ('public', 'age_checks', 'id'),
      ('public', 'consents', 'id'),
      ('public', 'user_roles', 'user_id'),
      ('public', 'audit_logs', 'id'),
      ('private', 'auth_hook_config', 'key')
    ) as t(schema_name, table_name, column_name)
  loop
    if exists (
      select 1 from pg_constraint
      where conrelid = format('%I.%I', item.schema_name, item.table_name)::regclass
        and contype = 'p'
    ) then
      continue;
    end if;
    execute format(
      'select exists (select 1 from %I.%I where %I is null)',
      item.schema_name, item.table_name, item.column_name
    ) into has_null;
    execute format(
      'select exists (select %I from %I.%I group by %I having count(*) > 1)',
      item.column_name, item.schema_name, item.table_name, item.column_name
    ) into has_dup;
    if not has_null and not has_dup then
      execute format(
        'alter table %I.%I add primary key (%I)',
        item.schema_name, item.table_name, item.column_name
      );
    else
      raise notice '%.% 기본 키를 건너뜁니다 (빈 값 또는 중복 존재)',
        item.schema_name, item.table_name;
    end if;
  end loop;
end
$$;

-- 체크 제약과 외래 키: 이름이 없을 때만 NOT VALID로 추가하고 검증을 시도한다.
do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('profiles', 'profiles_nickname_length_check',
       'check (char_length(nickname) between 2 and 12)'),
      ('profiles', 'profiles_status_check',
       'check (status in (''active'', ''suspended'', ''withdrawn''))'),
      ('profiles', 'profiles_suspension_reason_length_check',
       'check (suspension_reason is null or char_length(suspension_reason) <= 500)'),
      ('profiles', 'profiles_id_auth_users_fk',
       'foreign key (id) references auth.users (id) on delete cascade'),
      ('age_checks', 'age_checks_minimum_age_check',
       'check (minimum_age between 14 and 19)'),
      ('age_checks', 'age_checks_user_id_auth_users_fk',
       'foreign key (user_id) references auth.users (id) on delete cascade'),
      ('consents', 'consents_consent_type_check',
       'check (consent_type in (''terms'', ''privacy'', ''marketing_email''))'),
      ('consents', 'consents_user_id_auth_users_fk',
       'foreign key (user_id) references auth.users (id) on delete cascade'),
      ('user_roles', 'user_roles_role_check',
       'check (role in (''member'', ''operator'', ''admin''))'),
      ('user_roles', 'user_roles_user_id_auth_users_fk',
       'foreign key (user_id) references auth.users (id) on delete cascade')
    ) as t(table_name, constraint_name, definition)
  loop
    if not exists (
      select 1 from pg_constraint
      where conrelid = format('public.%I', item.table_name)::regclass
        and conname = item.constraint_name
    ) then
      execute format(
        'alter table public.%I add constraint %I %s not valid',
        item.table_name, item.constraint_name, item.definition
      );
    end if;
    begin
      execute format(
        'alter table public.%I validate constraint %I',
        item.table_name, item.constraint_name
      );
    exception when others then
      raise notice 'public.% 제약 % 검증 보류: %',
        item.table_name, item.constraint_name, sqlerrm;
    end;
  end loop;
end
$$;

-- 닉네임 키 유일성: 중복이 없을 때만 유일 인덱스를 만든다.
do $$
begin
  if exists (
    select nickname_key from public.profiles
    where nickname_key is not null
    group by nickname_key having count(*) > 1
  ) then
    raise notice 'profiles.nickname_key 중복이 있어 유일 인덱스를 건너뜁니다';
  else
    create unique index if not exists profiles_nickname_key_uidx
      on public.profiles (nickname_key);
  end if;
end
$$;

create index if not exists profiles_email_normalization_key_idx
  on public.profiles (email_normalization_key);
create index if not exists profiles_status_suspended_until_idx
  on public.profiles (status, suspended_until);
create index if not exists age_checks_user_idx on public.age_checks (user_id);
create index if not exists consents_user_idx on public.consents (user_id, consent_type);
create index if not exists audit_logs_created_idx on public.audit_logs (created_at);

-- 4) RLS: 기본 전체 거부에서 본인 행 조회만 허용한다.
-- 삽입·수정·삭제는 어떤 정책도 만들지 않아 서버 전용 키(service_role)만 가능하다.
alter table public.profiles enable row level security;
alter table public.age_checks enable row level security;
alter table public.consents enable row level security;
alter table public.user_roles enable row level security;
alter table public.audit_logs enable row level security;
alter table private.auth_hook_config enable row level security;

-- 기존 테이블에 남아 있던 낯선 정책(예: 예제 공개 조회 정책)은 제거한다.
do $$
declare
  item record;
begin
  for item in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('profiles', 'age_checks', 'consents', 'user_roles', 'audit_logs')
      and policyname not in (
        'profiles_select_own', 'age_checks_select_own',
        'consents_select_own', 'user_roles_select_own'
      )
  loop
    execute format('drop policy %I on public.%I', item.policyname, item.tablename);
  end loop;
end
$$;

-- 브라우저가 Supabase를 직접 부르지 않으므로 authenticated에도 권한을 주지 않는다.
-- 읽기와 쓰기 모두 메타스펙 서버(service_role)를 거친다. 아래 본인 행 정책은
-- 향후 직접 읽기를 열 때의 방어선으로 남기되, 권한이 없어 지금은 닿을 수 없다.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.profiles, public.age_checks, public.consents, '
      || 'public.user_roles, public.audit_logs from anon, authenticated';
    execute 'revoke all on schema private from public, anon, authenticated';
    execute 'revoke all on private.auth_hook_config from public, anon, authenticated';
  end if;
end
$$;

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
  -- 훅 페이로드의 메타데이터 키 이름은 버전에 따라 user_metadata /
  -- raw_user_meta_data, app_metadata / raw_app_meta_data로 갈릴 수 있다.
  -- 한 위치만 읽으면 정상 가입 서명을 못 찾아 거부하므로 모두 확인한다.
  nickname text := coalesce(
    event -> 'user' -> 'user_metadata' ->> 'nickname',
    event -> 'user' -> 'raw_user_meta_data' ->> 'nickname',
    event -> 'user' -> 'app_metadata' ->> 'nickname',
    event -> 'user' -> 'raw_app_meta_data' ->> 'nickname', '');
  proof text := coalesce(
    event -> 'user' -> 'user_metadata' ->> 'ms_proof',
    event -> 'user' -> 'raw_user_meta_data' ->> 'ms_proof',
    event -> 'user' -> 'app_metadata' ->> 'ms_proof',
    event -> 'user' -> 'raw_app_meta_data' ->> 'ms_proof', '');
  proof_expires bigint := case
    when split_part(proof, '.', 1) ~ '^[0-9]{1,12}$'
      then split_part(proof, '.', 1)::bigint else 0 end;
  secret text;
  expected text;
  disposable text[] := array['10minutemail.com', '10minutemail.net', '20minutemail.com', '33mail.com', 'anonaddy.com', 'anonaddy.me', 'burnermail.io', 'deadaddress.com', 'dispostable.com', 'duck.com', 'emailondeck.com', 'fakeinbox.com', 'fakemail.net', 'getairmail.com', 'getnada.com', 'grr.la', 'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'harakirimail.com', 'inboxbear.com', 'inboxkitten.com', 'jetable.org', 'mailcatch.com', 'maildrop.cc', 'mailinator.com', 'mailinator.net', 'mailnesia.com', 'mailnull.com', 'mailsac.com', 'mintemail.com', 'moakt.com', 'mytemp.email', 'nada.email', 'owlymail.com', 'pokemail.net', 'proxygmail.com', 'relay.firefox.com', 'sharklasers.com', 'simplelogin.com', 'simplelogin.co', 'spam4.me', 'spambox.us', 'spamgourmet.com', 'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempmail.com', 'tempmail.net', 'tempmailaddress.com', 'tempmailo.com', 'temporarymail.com', 'throwawaymail.com', 'trashmail.at', 'trashmail.com', 'trashmail.de', 'trashmail.io', 'trashmail.me', 'trashmail.net', 'trashmail.org', 'yopmail.com', 'yopmail.fr', 'yopmail.net'];
begin
  select btrim(value) into secret from private.auth_hook_config where key = 'signup_proof_secret';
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

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon')
     and exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke execute on function '
      || 'public.before_user_created_disposable_email(jsonb) '
      || 'from public, anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    execute 'grant usage on schema public to supabase_auth_admin';
    execute 'grant execute on function '
      || 'public.before_user_created_disposable_email(jsonb) '
      || 'to supabase_auth_admin';
  end if;
end
$$;
