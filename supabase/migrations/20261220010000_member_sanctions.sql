-- 회원 제재 기간·사유. 이미 첫 마이그레이션을 적용한 프로젝트용이다.
-- 제재 실행과 해제는 메타스펙 서버(service_role)만 하며, RLS 정책은 바꾸지 않는다.
alter table public.profiles
  add column if not exists suspended_until timestamptz,
  add column if not exists suspension_reason text
    check (suspension_reason is null or char_length(suspension_reason) <= 500);

create index if not exists profiles_status_suspended_until_idx
  on public.profiles (status, suspended_until);
