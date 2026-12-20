# 메타스펙 이메일 템플릿과 발송

메일은 두 갈래다.

## 1. 가입 인증·비밀번호 재설정 (Supabase Auth 발송)

- `supabase-confirm-signup.html` — Authentication > Email Templates > Confirm signup
  - 제목: `[메타스펙] 이메일 인증을 완료해 주세요`
- `supabase-reset-password.html` — Authentication > Email Templates > Reset password
  - 제목: `[메타스펙] 비밀번호 재설정 안내`

자체 SMTP를 연결하기 전에는 Supabase 내장 메일 제한(시간당 발송 수 등)이
적용된다. 발송 서비스 선정과 발신 도메인 인증(SPF·DKIM·DMARC)은 운영자
결정이 필요하다.

## 2. 당첨 안내 등 자체 거래성 메일 (아웃박스)

`functions/api/_mail.ts`가 템플릿(당첨, 예비 승격, 내 데이터 내려받기 통지,
출시 알림)과 발송을 담당한다. 기본값은 비활성이다. 아래를 모두 등록해야
큐 적재와 발송이 열린다.

- `MAIL_ENABLED=1`
- `MAIL_API_URL` — 발송 서비스의 HTTPS JSON API 주소
- `MAIL_API_KEY` — 발송 서비스 키 (서버 전용)
- `MAIL_FROM` — 발신 주소. 예: `메타스펙 <no-reply@metaspecdaily.com>`

발송 요청 형식은 `POST { from, to, subject, text, html }`에
`Authorization: Bearer <MAIL_API_KEY>` 헤더다. 선정한 서비스 형식이 다르면
`sendOne`만 바꾼다.

동작 원칙:

- 비활성이면 큐에 쌓지 않는다. 수신자 주소를 불필요하게 보관하지 않는다.
- 같은 안내가 두 번 나가지 않게 `dedupe_key`로 중복을 막는다.
- 발송은 관리자 커뮤니티 화면의 수동 실행으로만 돌린다(한 번에 20건,
  건당 최대 5회 시도). 자동 크론은 발송 서비스 연결 뒤에 붙인다.
- 보낸 메일은 수신자·제목·본문을 지우고 30일 뒤 행을 파기한다. 대기
  메일은 30일, 실패 행은 90일이 지나면 파기한다. 파기는 관리자 화면 조회와
  발송 실행 때 돌므로, 오래 접속하지 않으면 그만큼 늦어진다.
- 당첨 취소·재추첨·회원 탈퇴·개인정보 삭제 요구가 완료되면 대기 중인
  해당 메일을 지운다.
- 발송 서비스 응답 본문은 기록하지 않는다. 중복 발송을 줄이기 위해
  `Idempotency-Key` 헤더로 큐 키를 넘긴다.
- 발송 서비스를 연결할 때 개인정보처리방침의 처리 위탁·국외 이전 항목에
  발송 사업자와 이전 국가를 확정해 적는다.
- 광고성 메일은 이 경로로 보내지 않는다. 수신 동의와 야간(21~08시)
  제한 등 별도 요건이 있어 제휴 단계에서 따로 연다.

D1 마이그레이션 `migrations/0015_mail_outbox.sql`을 운영에 적용한다.
API도 없을 때 만들지만 운영 적용이 원칙이다.
