# MetaSpec Editorial Admin Dashboard (3단계)

독자 사이트와 분리된 관리자 화면입니다. 기존 독자 디자인 토큰(`src/styles/tokens.css`)을 재사용하되, 독자용 헤더·내비게이션은 포함하지 않습니다.

## 화면

| 경로 | 화면 |
| --- | --- |
| `/admin/` | Dashboard: 후보·기사 상태 집계, 검수 대기열, 최근 에이전트 실행 |
| `/admin/candidates/` | Candidates: 검색·상태 필터, 상태 변경, 기사 초안 전환, 후보 직접 추가 |
| `/admin/articles/` | Articles: 검색·상태 필터, 새 초안, 품질 게이트 결과 배지 |
| `/admin/article/?id=<id>` | Article Detail: 본문 편집, 출처·주장·검수 이력, 상태 전환 |
| `/admin/review/?id=<id>` | Review: 체크리스트 검수 결정, Editorial Quality Gate 실행·표시 |

관리자 경로는 `noindex`, robots Disallow, sitemap 제외가 적용됩니다.

## API (Cloudflare Pages Functions)

| 메서드·경로 | 권한 | 설명 |
| --- | --- | --- |
| `GET /api/admin/session` | reviewer+ | 세션·CSRF 토큰 확인 |
| `POST /api/admin/session` | - | 로그인 (서명 세션 쿠키 발급) |
| `DELETE /api/admin/session` | reviewer+ + CSRF | 로그아웃 |
| `GET /api/admin/dashboard` | reviewer+ | 대시보드 집계 |
| `GET/PATCH/POST /api/admin/candidates` | 조회 reviewer+, 변경 editor+ | 후보 목록·상태 변경·초안 전환 |
| `GET/POST /api/admin/articles` | 조회 reviewer+, 생성 editor+ | 기사 목록·초안 생성 |
| `GET/PATCH/DELETE /api/admin/articles/:id` | 조회 reviewer+, 편집 editor+, 보관 admin | 기사 상세·편집·보관 |
| `POST /api/admin/articles/:id/review` | reviewer+ | 검수 결정 기록 (`editorial_reviews`) |
| `POST /api/admin/articles/:id/transition` | editor+, 예약·발행 admin | 허용된 상태 전환만 수행 |

## 인증·CSRF·권한

- 로그인은 기존 `ADMIN_PASSWORD`를 사용합니다. 비밀번호는 상수 시간 비교로 검증하고, 실패 시 지연 후 일반 오류만 반환합니다.
- 세션은 HMAC-SHA256 서명 토큰을 `HttpOnly; Secure; SameSite=Strict` 쿠키로 발급합니다 (8시간). 서명 키는 `ADMIN_SESSION_SECRET`가 있으면 그것을, 없으면 `ADMIN_PASSWORD`를 사용합니다. 전용 시크릿 설정을 권장합니다.
- 모든 변경 요청(POST/PATCH/DELETE)은 동일 출처 검사와 `X-CSRF-Token` 헤더 검사를 통과해야 합니다. CSRF 토큰은 세션 id에서 파생되며 페이지 메모리에만 보관됩니다.
- 역할은 `reviewer < editor < admin` 순으로 검사합니다. 예약·발행과 발행 기사 수정, 보관은 admin만 가능합니다. 작성자 본인의 승인도 차단됩니다.
- 역할 지정: 로그인 이메일이 `ADMIN_REVIEWER_EMAILS` 또는 `ADMIN_EDITOR_EMAILS`(쉼표 구분)에 있으면 해당 역할로, 그 외에는 admin으로 로그인합니다. `ADMIN_EMAIL`을 설정하면 다른 이메일의 admin 로그인을 거부합니다.

## 필수 설정

1. Cloudflare Pages 프로젝트에 편집 DB 바인딩을 추가합니다: 변수 이름 `EDITORIAL_DB`, 값은 2단계에서 만든 editorial D1 데이터베이스. `wrangler.toml` 하단 주석 예시를 참고하세요. 바인딩이 없으면 관리자 API는 503과 설정 안내를 반환하고, 화면에 안내가 표시됩니다.
2. `ADMIN_PASSWORD` 환경변수(기존 댓글 관리와 동일)가 필요합니다.
3. 권장: `ADMIN_SESSION_SECRET`(긴 무작위 문자열), `ADMIN_EMAIL`.

## 데이터

2단계 스키마(`migrations-editorial/0001_create_editorial_database.sql`)의 `article_candidates`, `articles`, `article_sources`, `claims`, `claim_evidence`, `editorial_reviews`, `agent_runs`, `sources`를 그대로 사용합니다. 독자 사이트의 정적 기사와 댓글 DB(`DB`)는 변경하지 않습니다.
