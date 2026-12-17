# MetaSpec Architecture Audit

- 감사 기준: 저장소 HEAD `ec7f5fd` (2026-12-17), 코드 수정 없음
- 범위: AI 호출 구조, 에이전트 데이터 전달, 프롬프트 관리, DB 구조, 상태 관리, 재시도·오류, 로그·품질 평가, 자동 발행 조건
- 라이브 D1·Cloudflare·GitHub 운영 상태는 확인하지 않았다. 저장소 파일 근거 기준이다.

## 1. 전체 구조

```
경로 1 (GitHub Actions)
  update-content.yml (6h cron)
    → scripts/fetch_and_parse.py
      → RSS/Steam 수집 → Gemini 생성 → post_rules 게이트(최대 3회 재작성) → 교정
      → 일반 기사: content/drafts/pending-review/ + 검토 PR
      → 유출 검증: src/content/posts/ main 직접 커밋 (자동 발행)

경로 2 (관리자 D1 편집 시스템)
  editorial-operations.yml (6h cron)
    → POST /api/admin/operations {action:collect}
      → D1 sources RSS 수집 → 점수화 → 후보 1건 등록 + 한글화
  관리자 브라우저
    → create_draft → advance_draft 단계 반복 호출
      → 재료 수집 → research → planning → writing → fact_check → editing → 품질 게이트
      → 사람 검수 승인 → GitHub Contents API 파일 생성 → Cloudflare Pages 배포
```

워크플로는 4개뿐이다: `ci.yml`, `update-content.yml`, `editorial-operations.yml`, `sns-automation.yml`. 배포·마이그레이션·IndexNow·스팀 데이터 워크플로는 이 저장소에 없다(Cloudflare Pages Git 연동 전제).

DB는 2개다: `DB`(metaspec-comments, `migrations/` 5개), `EDITORIAL_DB`(metaspec-editorial, `migrations-editorial/` 12개). `wrangler.toml`에 두 바인딩과 database_id가 명시돼 있다.

editorial 핵심 테이블: sources, agent_runs, article_candidates, articles, article_sources, claims, claim_evidence, editorial_reviews(0001) + agent_prompt_versions(0002), quality_gate_results(0003), publish_records(0004), ops_runs/cost_records(0005), sns_jobs/attempts(0010), 후보 한글/초안 상태 컬럼(0011/0012).

## 2. 잘 된 설계 (유지)

- 관리자 발행 조건의 엄격함: status=approved + 최신 사람 검수 approved + 게이트 publish_candidate + content_hash 일치 + 중복 검사 + 덮어쓰기 금지 (`functions/api/admin/publishing/_publish.ts`).
- 결정적 35점 게이트의 재현 가능성과 해시 기반 사후 수정 차단 (`functions/api/admin/quality-gate/_gate.ts`).
- 초안 단계 머신의 단계 결과 저장(`draft_state_json`), 재개, claim, stale 회수 (`functions/api/admin/_draft-state.js`).
- 세션 HMAC 서명 쿠키(HttpOnly/Secure/SameSite=Strict, 8시간) + CSRF + same-origin (`functions/api/admin/_lib.ts`).
- 한국어 오류 사유 변환 체계.
- 수집 재시도: 피드 fetch 3회 백오프, 시간대 idempotency, 1시간 내 실패 3회 circuit breaker.
- CI의 초안 유출 검사.

## 3. 문제 목록

### T-1. 유출 검증 자동 발행 조건이 문자열 매칭뿐이다

- 문제점: credibility 하한, 교차 출처, 사람 승인 없이 main 직접 발행된다.
- 현재 구현 상태: `scripts/article_routing.py`의 `decide_publication`은 AI probe 카테고리 + 원본 제목/설명의 leak/rumor 부분 문자열로 결정한다.
- 발생 원인: 속보 예외를 검증 조건 없이 구현했다.
- 영향: 오보가 무승인으로 사이트·검색에 노출되는 최대 리스크.
- 개선 방안: 점수 하한과 교차 출처 조건 추가, 미달 시 검토 PR 강등, 사후 검수 대기열 표시.
- 수정 파일: `scripts/article_routing.py`, `.github/workflows/update-content.yml`
- 우선순위: P0

### T-2. 사실 검증·지표 표의 자기 인용

- 문제점: 보충 코드가 `supported` 판정과 evidence URL을 만들어 게이트 점수를 부풀린다. 지표 표는 정규식으로 긁은 숫자로 만든다.
- 현재 구현 상태: `functions/api/admin/_fact-check-repair.js`의 provenance 조건과 순환 URL 배정, `_draft-system.ts`의 `gatherMaterial` 숫자 추출.
- 발생 원인: 게이트 차단 문제를 검증 강화가 아닌 보충으로 해결했다.
- 영향: 검증되지 않은 기사가 발행 가능 판정을 받는다.
- 개선 방안: 보충 주장은 `unverified`로 표시, evidence는 excerpt 포함 확인 시에만 연결, 지표는 라벨·출처 확인분만 허용.
- 수정 파일: `functions/api/admin/_fact-check-repair.js`, `functions/api/admin/_draft-system.ts`, `functions/api/admin/quality-gate/_gate.ts`
- 우선순위: P0

### T-3. 인증 역할 분리가 동작하지 않는다

- 문제점: 비밀번호가 전 역할 공용 하나이고 역할은 로그인 시 본인이 입력한 이메일로 결정되며, 이메일을 비우면 admin이 된다.
- 현재 구현 상태: `functions/api/admin/session.ts`. reviewer/editor 분리는 표시용이다.
- 발생 원인: 1인 운영 전제로 단순화한 인증이 역할 체계와 결합되지 않았다.
- 영향: 비밀번호를 아는 누구나 admin 권한(발행, 전체 삭제)을 갖는다. 역할 제한을 전제로 한 코드(`transition.ts`의 admin 제한 등)가 무의미해진다.
- 개선 방안: 역할별 비밀번호 또는 이메일 허용 목록으로 역할을 서버에서 결정한다.
- 수정 파일: `functions/api/admin/session.ts`, `functions/api/admin/_lib.ts`
- 우선순위: P1

### T-4. 마이그레이션 정합성 붕괴

- 문제점: 신규 DB에 마이그레이션을 순서대로 적용하면 0012에서 깨진다.
- 현재 구현 상태: 0012의 UPDATE가 `draft_error`, `draft_started_at`을 참조하는데 이 컬럼을 만드는 마이그레이션이 없다. 런타임 `ensureCandidateColumns`가 먼저 실행된 DB에서만 통과한다. 0006/0011/0012의 ALTER는 재실행 시 중복 컬럼 오류로 실패하는 비멱등 마이그레이션이다. 0007은 0001과 동일한 CHECK로 테이블을 재생성하는 무의미한 마이그레이션이고 0008이 이를 다시 고친다. 둘 다 `INSERT INTO ... SELECT *`라 컬럼 순서 변경에 취약하다. 런타임 `ensure*Table` 5종이 마이그레이션과 별도로 FK·CHECK 없는 축소판 테이블을 만들어 실제 스키마가 적용 경로에 따라 달라진다.
- 발생 원인: 런타임 자동 생성과 마이그레이션을 이중 관리했다.
- 영향: DB 복구·이전·신규 환경 구축이 불가능하거나 조용히 다른 스키마가 된다.
- 개선 방안: 현재 운영 스키마를 기준으로 베이스라인 마이그레이션을 만들고 ensure 계열을 제거하거나 마이그레이션과 일치시킨다.
- 수정 파일: `migrations-editorial/`, `functions/api/admin/_candidate-i18n.ts` 등 ensure 보유 파일
- 우선순위: P1

### T-5. 초안 실행 시간 예산 충돌

- 문제점: 단계 마감(최대 약 270초)과 stale 기준(180초)이 충돌해 정상 실행 중인 작업이 버려질 수 있다.
- 현재 구현 상태: `callGemini` 마감 120초, 게이트 재작성은 그 이후부터 다시 150초(`stageDeadline`을 첫 호출 뒤에 계산), fact_check 재호출은 새 120초. 한 단계가 180초를 넘기면 `reapStaleDrafts`가 failed로 되돌리고 claim을 지워, 완료된 단계 저장이 `draft_attempt_id` 불일치로 버려지고 "다른 화면에서 생성 중"이라는 잘못된 응답이 나간다. `_draft-state.js` 주석의 "heartbeat 20초 갱신"은 실제 코드(명시적 미갱신)와 반대다.
- 발생 원인: 마감과 stale 기준을 따로 정했다.
- 영향: 초안 생성이 간헐적으로 실패하고 원인이 화면에 잘못 표시된다.
- 개선 방안: 단계 전체 마감을 하나로 통일하고 stale 기준을 그보다 길게 잡거나, 실행 중 heartbeat를 실제로 갱신한다.
- 수정 파일: `functions/api/admin/agents/_runner.ts`, `functions/api/admin/candidates.ts`, `functions/api/admin/_draft-state.js`
- 우선순위: P1

### T-6. 실행 주체가 브라우저 탭이다

- 문제점: 초안 단계 진행을 브라우저가 `advance_draft` 반복 호출로 구동한다. 탭을 닫으면 멈추고 서버 측 큐/cron 재개가 없다.
- 현재 구현 상태: `candidates.ts`, `src/pages/admin/candidates.astro`(timeout 180초).
- 발생 원인: Pages Functions 백그라운드 실행 강제 종료 문제를 브라우저 구동으로 우회했다.
- 영향: 1인 운영자가 탭을 열어 둬야 생성이 완료된다. 모바일에서 특히 취약하다.
- 개선 방안: 단계 실행을 cron/큐로 옮기거나, 최소한 운영 화면 진입 시 미완료 작업을 자동 재개한다.
- 수정 파일: `functions/api/admin/candidates.ts`, `functions/api/admin/operations/index.ts`
- 우선순위: P2

### T-7. 있는 것처럼 보이지만 동작하지 않는 기능 3종

- 문제점: retry_agent, 예약 발행, sources 시딩이 껍데기다.
- 현재 구현 상태: `retry_agent`(`operations/index.ts`)는 `runAgent`가 metadata에 input과 retryCount를 저장하지 않아 빈 입력으로 실행되고 재시도 한도 카운터도 영원히 0이다. `scheduled` 상태와 `scheduled_at`은 있지만 실행하는 cron/워커가 없다. `sources` 기본 피드 시딩이 없어 수동 등록 전에는 수집 cron이 아무것도 수집하지 않는다.
- 발생 원인: 스키마와 UI를 먼저 만들고 실행 경로를 연결하지 않았다.
- 영향: 운영자가 동작한다고 믿고 계획을 세우면 조용히 실패한다.
- 개선 방안: 각 기능을 완성하거나 UI에서 제거해 상태를 정직하게 만든다.
- 수정 파일: `functions/api/admin/operations/index.ts`, `functions/api/admin/agents/_runner.ts`, `migrations-editorial/`
- 우선순위: P1

### T-8. 상태 이중 관리와 임의 전이

- 문제점: 후보 상태와 초안 상태가 이중 관리되고 전이 규칙 없이 임의 전이가 허용된다.
- 현재 구현 상태: `status` + `draft_status/draft_stage`. fact_check에서 실패해도 후보는 이미 `drafted`이고, 후보를 `published`로 바꿔도 기사 상태와 연동되지 않는다. `candidates.ts` PATCH와 `control.ts`는 임의 전이를 허용하며 control은 editor 권한으로 scheduled까지 가능해 `transition.ts`의 admin 제한을 우회한다. `articles.candidate_id UNIQUE`라 후보당 기사 1건만 존재할 수 있어 재작성·버전 관리가 불가능하고, writing 재시도 시 UNIQUE 위반을 슬러그 충돌로 오인해 슬러그를 바꿔가며 7번 실패한 뒤 "같은 슬러그" 오류를 낸다(`_runner.ts`의 `applySideEffects`).
- 발생 원인: 상태 모델을 한곳에서 정의하지 않았다.
- 영향: 화면 상태와 실제 상태 불일치, 권한 우회, 재작성 불가.
- 개선 방안: 상태 전이 표를 한곳에 정의하고 모든 경로가 이를 거치게 한다. 기사 버전은 별도 테이블로 분리한다.
- 수정 파일: `functions/api/admin/candidates.ts`, `functions/api/admin/control.ts`, `functions/api/admin/articles/[id]/transition.ts`, `migrations-editorial/0001_create_editorial_database.sql`
- 우선순위: P2

### T-9. 에이전트 직접 실행 우회 경로

- 문제점: editor가 임의 입력으로 writing을 돌려 후보 없이 기사를 만들 수 있다.
- 현재 구현 상태: `functions/api/admin/agents/index.ts` pipeline, `[agent].ts`. pipeline은 5단계를 한 요청에서 동기 실행해 타임아웃에 취약하고 초안 시스템과 로직이 중복된다.
- 발생 원인: 테스트용 경로가 운영 경로와 분리되지 않았다.
- 영향: 품질 게이트·후보 추적을 우회한 기사가 생길 수 있다.
- 개선 방안: 직접 실행을 admin 전용으로 제한하거나 초안 시스템으로 일원화한다.
- 수정 파일: `functions/api/admin/agents/index.ts`, `functions/api/admin/agents/[agent].ts`
- 우선순위: P2

### T-10. 게이트 이중 구현과 채점 후함

- 문제점: 기계 게이트 `post-rules-v1`이 Python과 TS에 이중 구현돼 있고 동기화 검사는 문구 존재 확인뿐이며 CI에서 돌지 않는다. 35점 게이트 채점이 후하다.
- 현재 구현 상태: `scripts/post_rules.py`, `functions/api/admin/_post-rules.ts` 상수는 현재 일치한다. 출처 신뢰도가 없으면(null) 0점이 아니라 1점, 단일 출처여도 fact 10/15 가능해 총 30점으로 `publish_candidate`가 될 수 있다. logic 점수는 산문 800자면 만점 구간이라 카테고리 최소 분량(1,800자)과 무관하다(단, post-rules 위반이 blocker로 남아 발행을 막기는 한다). 게이트 실행마다 `editorial_reviews`에 agent 결정이 쌓여 사람 검수 이력과 섞인다(`verifyApproval`이 human만 보므로 발행 판정 자체는 오염되지 않는다).
- 발생 원인: 두 언어 환경에 같은 규칙이 필요했고, 채점은 통과율을 의식해 조정됐다.
- 영향: 규칙이 한쪽만 바뀌면 경로별 기준이 갈라진다. 단일 출처 기사가 발행 가능 판정을 받는다.
- 개선 방안: 규칙 상수를 단일 원본에서 생성하고, 단일 출처·신뢰도 없음에 대한 감점을 강화한다.
- 수정 파일: `scripts/post_rules.py`, `functions/api/admin/_post-rules.ts`, `functions/api/admin/quality-gate/_gate.ts`, `scripts/check_prompt_sync.py`
- 우선순위: P1

### T-11. 관리자 발행 frontmatter 손실과 빌드 게이트 면제

- 문제점: 발행 마크다운에 game/metrics/coverImage/appId/유출 필드가 없고, 빌드 검증은 이를 경고만 한다.
- 현재 구현 상태: `buildMarkdown`의 빈약한 frontmatter, `articles` 테이블 컬럼 부재, `validate_posts.py`의 경고 통과. 현재 posts 24편 중 `editorialGate` 보유 0편.
- 발생 원인: 편집 DB 스키마가 사이트 스키마보다 좁다.
- 영향: 관리자 발행본이 위젯 데이터 없는 반쪽 기사가 된다.
- 개선 방안: 구조화 메타데이터 JSON 컬럼 추가, validate 경고의 실패 승격.
- 수정 파일: `functions/api/admin/publishing/_publish.ts`, `scripts/validate_posts.py`, `migrations-editorial/`
- 우선순위: P1

### T-12. 로그·관측성 부족

- 문제점: 실행 재현·감사가 불가능하고 실패 알림이 없다.
- 현재 구현 상태: `agent_runs`에 input/output hash와 키 목록, usage, effects만 있고 본문은 저장하지 않는다. `cost_records` 단가는 env 미설정 시 0원이다. 서버 로그는 `console.error` 2곳뿐이고 구조화 로그·알림이 없다. 워크플로 실패 알림도 없다. `agent_runs`에 stale 회수가 없어 강제 종료된 실행은 `running`으로 영원히 남고, run_type도 실제 단계가 아니라 manual/dry_run/test로만 기록된다. `OPS_CRON_SECRET`이 없으면 워크플로가 조용히 성공(exit 0)으로 끝난다. SNS 워크플로도 같은 패턴이다.
- 발생 원인: 운영 관측보다 기능 구현이 우선됐다.
- 영향: 실패를 늦게 발견하고 원인 재현이 어렵다.
- 개선 방안: 실행 입력·출력 보관(기간 제한), 실패 알림, 시크릿 부재 시 명시적 실패로 전환한다.
- 수정 파일: `functions/api/admin/agents/_runner.ts`, `.github/workflows/*.yml`
- 우선순위: P2

### T-13. 테스트·CI 미연결

- 문제점: 테스트 파일 8개 중 CI는 `test_article_routing`만 돌린다.
- 현재 구현 상태: `test_fetch_and_parse.py`, `test_post_rules.py`, `test_draft_*.mjs`, `test_fact_check_repair.mjs`, `check_prompt_sync.py`는 CI 미실행. TS 타입체크도 없어 `functions/` 코드는 빌드 검증 없이 배포된다(`: any` 168곳).
- 발생 원인: 테스트를 작성한 뒤 CI에 연결하는 단계가 빠졌다.
- 영향: 이미 잡아 둔 회귀가 다시 들어와도 발견되지 않는다.
- 개선 방안: 기존 테스트와 prompt sync 검사를 CI에 편입하고 functions 타입체크를 추가한다.
- 수정 파일: `.github/workflows/ci.yml`, `package.json`
- 우선순위: P1

### T-14. 수집·생성 경로의 세부 결함

- 문제점: 재시도와 실패 분류가 경로마다 다르다.
- 현재 구현 상태: Python `fetch_bytes`에 재시도가 없고 외신 RSS는 `feedparser.parse(url)`이라 타임아웃 제어가 없다. Gemini 재시도는 모델 폴백 4종+primary 재시도인데 할당량 오류에도 primary를 10초 뒤 다시 부른다. 출력 잘림으로 pydantic 검증이 실패하면 일시 오류로 분류되지 않아 후보가 systemic failure로 기록된다. `update-content.yml`은 validate 실패 시 이후 단계(유출 발행·초안 PR)가 전부 건너뛰어진다. 반대로 유출 발행 커밋에 `processed.json`이 함께 들어가면 아직 머지 안 된 초안 PR의 처리 이력까지 main에 반영돼 PR을 닫으면 그 뉴스는 영원히 재시도되지 않는다. 후보 목록 조회는 최근 300건을 매번 읽어 O(n²) 제목 유사도를 돌린다.
- 발생 원인: 경로별 예외 처리를 따로 만들었다.
- 영향: 간헐 실패와 영구 누락, 후보 증가 시 성능 저하.
- 개선 방안: 실패 분류를 통일하고 processed 이력을 PR 단위로 분리한다. 유사도 계산은 등록 시점에 캐시한다.
- 수정 파일: `scripts/fetch_and_parse.py`, `.github/workflows/update-content.yml`, `functions/api/admin/candidates.ts`
- 우선순위: P2

### T-15. 발행 원자성

- 문제점: 발행은 GitHub 파일 생성 후 D1 갱신이라 원자적이지 않다.
- 현재 구현 상태: 중간 실패 시 파일은 있는데 기사 상태는 approved로 남는다. 재시도 시 파일 내용 대조로 alreadyPublished 복구는 된다.
- 발생 원인: 두 시스템(GitHub, D1) 간 트랜잭션이 없다.
- 영향: 상태 불일치가 남을 수 있으나 복구 경로가 있어 위험도는 낮다.
- 개선 방안: 발행 기록을 먼저 남기고 상태를 맞추는 현재 복구 경로를 유지하되, 불일치 감지를 대시보드에 표시한다.
- 수정 파일: `functions/api/admin/publishing/_publish.ts`
- 우선순위: P3

## 4. 결론

아키텍처의 뼈대(에이전트 분리, D1 상태, 사람 승인 발행, 결정적 게이트)는 1인 운영 반자동 편집국에 적합하다. 문제는 뼈대가 아니라 **검증 단계의 자기 인용, 동작하지 않는 껍데기 기능, 이중 관리되는 스키마와 규칙, CI에 연결되지 않은 테스트**다. 이 네 가지를 정리하면 같은 구조로 품질과 안정성을 함께 올릴 수 있다.
