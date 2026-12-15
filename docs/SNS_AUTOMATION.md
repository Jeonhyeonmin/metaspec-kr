# MetaSpec SNS 자동화

기사 발행 → AI 분석/생성 → 플랫폼별 콘텐츠 → 카드 이미지 → 품질검증 → 관리자 승인 대기 → 예약/게시 → 결과 저장 → 재시도.

## Phase 상태
- Phase 1 분석: Astro 정적 사이트, Cloudflare Pages Functions, EDITORIAL_DB(D1), 기존 관리자 세션/CSRF, Satori/Resvg OG, GitHub Actions를 재사용한다. 기존 기사 생성 시스템은 재구현하지 않는다.
- Phase 2 DB/백엔드: `migrations-editorial/0010_sns_automation.sql`, `functions/api/admin/sns.ts`. `(article_slug, platform, content_hash)` unique로 중복 방지.
- Phase 3 AI 생성: Gemini(`GEMINI_API_KEY`, 선택 `GEMINI_MODEL`) 사용, 실패/품질 미달 시 결정적 폴백. X 280자, Instagram 2200자, 기사 URL·해시태그·금지 표현 검증.
- Phase 4 이미지: `/sns/{post.id}.png` 1080x1080, 기존 Pretendard/Satori/Resvg 재사용.
- Phase 5 관리자: `/admin/sns`에서 초안 생성, 승인, 반려, 1시간 뒤 예약, 게시/재시도, 오류·결과 확인.
- Phase 6 외부 연동: X API v2 `POST /2/tweets`, Instagram Graph media→media_publish. 자격증명이 없으면 `config_missing`으로 실패 기록하며 성공으로 표시하지 않는다.
- Phase 7 테스트: `node --test scripts/sns-core.test.mjs`, PR 워크플로 `.github/workflows/sns-automation.yml`.

## 승인 게이트 (필수)
초안은 `pending_approval`로만 생성된다. 게시 API는 `approved`, 예약 시각이 지난 `scheduled`, 승인 이력이 있는 `failed` 재시도만 허용한다. 동시 실행은 상태 선점(`publishing`)으로 중복 게시를 막는다.

## 배포 전 필수 설정 (값은 코드에 넣지 않음)
1. D1 마이그레이션 적용: `wrangler d1 migrations apply metaspec-editorial --remote` (기존 editorial DB 기준; 실제 바인딩/DB명은 배포 환경에서 재확인).
2. Cloudflare Pages 환경변수/Secret: `X_USER_ACCESS_TOKEN`(X 자동 게시에 필수, 없으면 `config_missing:X_USER_ACCESS_TOKEN`으로 실패 기록), `INSTAGRAM_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`. 이미 등록된 대체 이름 `INSTAGRAM_BUSINESS_ACCOUNT_ID`(=`INSTAGRAM_USER_ID`), `META_PAGE_ACCESS_TOKEN`(=`INSTAGRAM_ACCESS_TOKEN`)도 코드가 인정하므로 재등록하지 않아도 된다. Gemini는 기존 `GEMINI_API_KEY` 재사용.
3. 예약 자동 게시용 GitHub Secret `ADMIN_SESSION_COOKIE` (기존 관리자 세션 쿠키 전체). 없으면 워크플로는 경고 후 건너뛴다. 세션 만료 시 갱신 필요 — 장기 운영은 전용 크론 토큰으로 교체 권장(미구현).
4. Instagram은 공개 접근 가능한 카드 이미지 URL이 필요하므로 배포 후 `/sns/{post.id}.png` 접근을 먼저 확인한다.

## 미완료/주의
- 실제 SNS 계정 자격증명 등록 여부 미확인. 실제 게시는 관리자 승인 후에만 하며, 이 PR에서는 실제 게시를 실행하지 않았다.
- X 이미지 첨부 업로드, Instagram 릴스/캐러셀, 토큰 자동 갱신, 전용 크론 토큰은 미구현이다.
- 기사 발행 시 자동 초안 생성 훅은 기존 발행 파이프라인을 건드리지 않기 위해 관리자 화면/API 호출 방식으로 분리했다. 자동 훅 연결은 후속 작업이다.
