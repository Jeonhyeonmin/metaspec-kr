# Supabase Auth 연결 절차 (0단계 잔여 + 1단계 활성화)

코드 구현은 완료됐고, 아래는 사용자 본인 확인이 필요한 지점이다.
이 절차가 끝나기 전에는 회원 기능이 열리지 않는다(fail-closed).

## 사용자가 해야 하는 것

1. Supabase 계정 생성과 약관 동의, 프로젝트 생성 (리전: 서울 `ap-northeast-2` 권장)
2. Pro 전환 여부와 월 운영비 승인 (무료 프로젝트는 비활성 시 일시 중지 위험)
3. 발송 서비스 선정과 발신 도메인 인증(SPF·DKIM·DMARC) DNS 변경 승인
4. 개인정보 보호책임자 실명·연락처를 방침에 공개하는 결정
5. 아래 환경 변수를 Cloudflare Pages에 등록 (값은 채팅·저장소에 적지 않는다)
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY` (서버 전용으로만 둔다. `PUBLIC_` 접두사 금지)
   - `SUPABASE_SERVICE_ROLE_KEY` (서버 전용, 절대 클라이언트 노출 금지)
   - `TURNSTILE_SECRET_KEY` (기존 댓글용과 같은 키 사용 가능)
   - `AUTH_RATE_LIMIT_SECRET` (선택, 긴 무작위 문자열)
   - `AUTH_SIGNUP_PROOF_SECRET` (긴 무작위 문자열. Supabase SQL Editor에서
     `private.auth_hook_config`에도 같은 값을 넣는다. 가입 전 훅이 이 서명을
     검증해 공개 API 직접 가입을 막는다)
   - `WINNER_INFO_KEY` (base64로 인코딩한 32바이트 무작위 값. 당첨자 정보
     AES-GCM 암호화 키다. 없으면 이벤트 추첨 동결과 당첨자 정보 접수가 열리지
     않는다. 키를 바꾸면 기존 암호문을 복호화할 수 없으므로 파기 전까지 유지한다)
   - `ADMIN_TOTP_SECRET` (관리자 2단계 인증. 인증 앱에 등록할 base32
     128비트 이상 비밀값. 등록하면 관리자 로그인은 비밀번호와 6자리 코드를
     모두 요구하고, 코드 없이 만든 옛 세션은 무효가 된다. 같은 코드는
     한 번만 쓸 수 있다. 비밀값을 잃으면 Cloudflare 환경 변수에서 교체한다.
     함께 비밀번호와 다른 `ADMIN_SESSION_SECRET`를 반드시 등록해야 하며,
     없거나 비밀번호와 같으면 관리자 로그인이 열리지 않는다)
   - 거래성 메일(당첨 안내·내려받기 통지)은 `MAIL_ENABLED=1`,
     `MAIL_API_URL`, `MAIL_API_KEY`, `MAIL_FROM`을 모두 등록해야 열린다.
     없으면 큐에 쌓이지 않는다. 자세한 내용은 `docs/email/README.md`
   - `AUTH_ENABLED`는 끝단 시험과 방침 고지가 끝난 뒤에만 `1`로 등록한다.
     자격 증명만으로는 회원 기능이 열리지 않는다.

## 프로젝트 설정 (대시보드)

- Authentication > Providers > Email: 활성화, **Confirm email 켜기**
  (인증 전에는 로그인 자체가 막히는 더 엄격한 기준이다. 보고서 권한표의
  인증 전 댓글·관심 게임 단계는 이 설정에서는 제공되지 않는다)
- Authentication > Policies/Password: 최소 길이 10자, 유출 비밀번호 대조 켜기
  (플랜 조건 확인), 비밀번호 변경 시 다른 세션 종료 확인
- Authentication > URL Configuration
  - Site URL: `https://metaspecdaily.com`
  - Redirect URLs: `https://metaspecdaily.com/auth/callback/`
- Authentication > SMTP: 자체 발송 서비스 연결 (내장 메일은 제한이 큼)
- Authentication > Email Templates: `docs/email/`의 가입 인증·비밀번호
  재설정 템플릿과 제목을 붙여 넣는다
- SQL Editor에서 `supabase/migrations/20261220000000_account_security.sql` 실행
  (멱등하다. 같은 이름의 테이블이 다른 모양으로 먼저 있어도 누락 컬럼·
  제약·인덱스·RLS 정책·가입 전 훅 함수를 채우므로, 실패했거나 일부만
  적용된 상태에서도 그대로 다시 실행하면 된다)
- 이어서 `supabase/migrations/20261220010000_member_sanctions.sql` 실행
  (회원 제재 기간·사유 열. 관리자 커뮤니티 화면의 제재·해제가 이 열과
  Supabase Auth 차단을 함께 쓴다)
- Authentication > Hooks > Before User Created:
  `public.before_user_created_disposable_email` 연결
- D1 마이그레이션 `migrations/0009_auth_rate_limits.sql` 적용
  (서버 코드가 없을 때 만들기도 하지만 운영 적용을 원칙으로 한다)
- D1 마이그레이션 `migrations/0010_portal_members.sql`,
  `migrations/0011_portal_admin.sql`, `migrations/0012_event_draw_media.sql`, `migrations/0013_member_interests_notifications.sql`,
  `migrations/0014_privacy_requests.sql`, `migrations/0015_mail_outbox.sql` 적용
  (이벤트 추첨·당첨자·갤러리 업로드 메타데이터, 관심 게임·알림·관리자 로그인 제한)
- 갤러리 업로드는 Cloudflare R2 버킷(예: `metaspec-media`)을 만들고
  `wrangler.toml`의 `[[r2_buckets]] binding = "MEDIA"` 주석을 풀어 배포해야
  열린다. 버킷이 없으면 업로드는 503으로 막힌다
  (게시판·캠페인·신고·관리자 조치 이력. API도 없을 때 만들지만 운영 적용이 원칙이다)
- 관리자 커뮤니티 화면(`/admin/community/`)에서 캠페인 등록·수정·종료,
  신고 숨김·복원·기각·삭제, 회원 제재·해제를 처리한다. 회원 기능 개방
  전에도 캠페인 초안은 등록할 수 있고, 회원 목록·제재는 Supabase 연결 뒤에만 열린다

## 활성화 전 끝단 시험 (보고서 1단계 완료 기준)

1. 실제 계정으로 가입 → 인증 메일 → 콜백 → 로그인 → 비밀번호 재설정 → 재로그인
2. 일회용 이메일 가입 거부와 화면 안내 문구("사용할 수 없는 이메일입니다") 확인
3. Supabase 공개 API 직접 호출로 가입 시도(일회용 이메일, 서명 없는 일반
   이메일 모두) → 훅 거부 확인. 연령·동의 검사를 건너뛴 가입이 막혀야 한다
   (거부 응답 상태 코드·본문 기록. 훅이 막지 못하면 공개 가입을 끄고
   서버 생성 방식으로 전환하거나 Clerk 전환을 결정한다)
4. 만 14세 경계월 가입 거부 확인
5. 이미 가입된 이메일로 가입·재설정 요청 시 계정 존재 여부를 알 수 없는지 확인
6. 공개 키와 다른 회원의 토큰으로 타인 `profiles`·`consents`·`age_checks`
   조회·수정·삭제 불가 확인 (RLS 시험)
7. 빌드 산출물과 클라이언트 코드에 service_role 키가 없는지 확인
8. 이메일 인증 전 계정으로 글쓰기·사전예약·이벤트 API 호출 시 서버 거부 확인
9. 개인정보처리방침의 처리 위탁·국외 이전 항목을 실제 계약·리전 기준으로 확정
10. 이벤트 추첨 시험: 응모 → 마감 → 동결(응모자·시드 해시 공개) → 실행 →
    공개 시드로 순서 재현, 재추첨 사유 기록, 당첨자 정보 암호화 저장·열람
    이력·기한 파기, 예비 승격 확인. 건별 5만 원 초과 경품은 세금·본인확인
    절차가 준비되기 전 정보 접수가 막히는지도 확인한다
11. 갤러리 업로드 시험: 위장 파일(확장자만 이미지) 거부, 5MB 초과 거부,
    타인 미첨부 파일 조회 불가, 게시글 첨부 뒤 공개, 고아 파일 정리 확인
12. 관리자 계정 2단계 인증 필수 적용 확인 (일반 회원과 분리).
    `ADMIN_TOTP_SECRET` 등록 뒤 비밀번호만으로는 로그인되지 않는지,
    같은 코드를 두 번 쓸 수 없는지, 코드 없이 만든 옛 세션이 거부되는지
    확인한다. 현재 `user_roles`의 role은 관리자 화면과 연결돼 있지 않으며,
    연결할 때 aal2(2단계 인증 완료 세션) 확인을 함께 강제한다
13. 관심 게임·알림 시험: 기기 목록이 계정으로 합쳐지는지, 다른 기기에서
    같은 목록이 보이는지, 댓글·답글·출시 알림이 한 번만 생기는지,
    탈퇴 시 관심 게임과 알림이 삭제되는지 확인한다. 출시 알림은 사이트 안
    알림이며 이메일 발송은 발송 서비스 연결 뒤 별도로 연다

## 구조 메모

- 브라우저는 Supabase 공개 API를 직접 부르지 않는다. 모든 인증은
  `functions/api/auth/[action].ts`를 거치고 토큰은 HttpOnly 쿠키로만 내려간다.
- 회원 원본은 Supabase Postgres 한곳이다. D1에는 속도 제한 카운터(해시 키)만 둔다.
- 표시용 최소 필드 D1 캐시는 게시판·댓글 백엔드(3단계) 때 다시 결정한다.
