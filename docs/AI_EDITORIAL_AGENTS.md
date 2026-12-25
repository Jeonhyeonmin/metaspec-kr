# AI Editorial Agents (4단계)

Research → Planning → Writing → Fact-check → Editing 에이전트를 분리했습니다. 각 에이전트는 독립 프롬프트 버전과 입출력 JSON 스키마를 가지며, 개별 실행과 전체 파이프라인 실행이 모두 가능합니다.

| 에이전트 | 프롬프트 | 역할 | DB 반영 (dry-run/mock 제외) |
| --- | --- | --- | --- |
| `research` | `research-v1` | 사실·출처·미확인 사항 조사 | 후보 요약·상태 갱신 |
| `planning` | `planning-v1` | 제목·각도·목차 기획 | 기사 분류·태그 갱신 |
| `writing` | `writing-v1` | Markdown 초안 작성 | 초안 기사 생성 또는 초안 갱신, 후보 `drafted` |
| `fact_check` | `fact-check-v1` | 주장 추출·근거 대조 | `claims`, `claim_evidence` 저장 |
| `editing` | `editing-v1` | 문장·제목·SEO 다듬기 | 초안/검수 중 기사 갱신 |

## API

- `GET /api/admin/agents` — 에이전트 목록, 순서, 입출력 JSON 스키마, 최근 실행, 프롬프트 버전 기록 (reviewer+)
- `GET /api/admin/agents/:agent` — 개별 에이전트 스키마와 mock 출력 (reviewer+)
- `POST /api/admin/agents/:agent` — 개별 실행 (editor+ + CSRF). 본문: `{ candidateId?, articleId?, input?, dryRun?, mock? }`
- `POST /api/admin/agents` — `{ agent, ... }` 개별 실행 또는 `{ action: "pipeline", ... }` 전체 파이프라인 (editor+ + CSRF)

관리자 화면은 `/admin/agents/` 입니다.

## JSON 스키마와 검증

출력 스키마는 `functions/api/admin/agents/_definitions.ts`에 정의됩니다. AI 출력은 저장 전에 스키마 검증을 통과해야 하며, 실패하면 실행은 `failed`로 기록되고 부수효과는 적용되지 않습니다.

## DB 저장과 프롬프트 버전

- 모든 실행은 `agent_runs`에 기록됩니다: 에이전트, 실행 유형(`manual`/`dry_run`/`test`), 상태, 모델, `prompt_version`, 입력·출력 해시, 메타데이터(입력·출력·사용량·부수효과), 오류, 시작·종료 시각.
- 프롬프트 버전은 `agent_prompt_versions`에 기록됩니다 (`migrations-editorial/0002_agent_prompt_versions.sql`). API가 `CREATE TABLE IF NOT EXISTS`로도 보장하므로 마이그레이션 적용 전에도 동작합니다. 프롬프트를 바꾸면 `promptVersion`을 올리세요. 같은 버전의 프롬프트 해시가 바뀌어도 기존 기록은 덮어쓰지 않습니다.

## 개별 테스트

- `mock: true`로 실행하면 AI를 호출하지 않고 스키마를 만족하는 샘플 출력으로 검증·기록 경로를 테스트할 수 있습니다. `GEMINI_API_KEY`가 없어도 동작합니다.
- `dryRun: true`는 실제 AI를 호출하되 기사·후보·주장 등 부수효과를 적용하지 않습니다.
- 실제 실행에는 Cloudflare Pages 환경변수 `GEMINI_API_KEY`가 필요합니다. 초안 생성 모델은 `GEMINI_DRAFT_MODEL`로 바꿀 수 있고 기본값은 무료 등급 후속인 `gemini-helium`이며 글쓰기 단계는 사고 수준 높음(HIGH)으로 호출하고, 할당량·과부하(503)에 걸리면 `gemini-3.8-flash`·`gemini-3.6-flash`·`gemini-3.5-flash-lite`·`gemini-3.1-flash-lite` 순으로 폴백합니다. 단계 자동 재시도에서는 모델 순서를 회전해 과부하인 모델만 반복하지 않고, 한도 초과·과부하는 15초·30초·60초 간격으로 다시 시도합니다. 후보 번역·SNS 같은 단순 작업은 `GEMINI_MODEL`(기본 `gemini-3.5-flash-lite`)에 남아 Helium의 할당량을 초안에 아낍니다.
- `EDITORIAL_DB` 바인딩이 없으면 실행 결과는 반환되지만 `stored: false`로 기록되지 않습니다.


## 2026-12-15 개정 (작업 B)

- 에이전트 프롬프트는 docs/ 편집 문서를 런타임에 읽을 수 없어 핵심 규칙을
  `_definitions.ts`의 EDITORIAL_RULES에 옮겨 적고 promptVersion을 v2로
  올렸다. 문서가 원본이며 동기화는 `scripts/check_prompt_sync.py`가 검사한다.
- writing/editing 출력은 post-rules-v2 기계 검증 게이트를 통과해야 저장된다.
  위반 시 위반 목록을 주고 최대 3회 재작성시키고, 끝까지 실패하면
  422 `post_rules_blocked`로 저장하지 않는다. mock은 게이트를 적용하지 않는다.
- 입력에 `play_memo`, `image_candidates`, `source_urls`를 줄 수 있다.
  후보 밖 이미지·출처 URL과 플레이 메모 없는 1인칭 체험은 차단된다.
- 카테고리는 게임 소식/게임 리뷰/트렌드/유출 검증으로 고정하고, 슬러그는
  writing 출력 `slug_en`(영단어 하이픈)만 쓴다.

## 2026-12-16 사실 검증 복구

- `fact_check`는 핵심 주장 최소 3건과 주장별 근거 URL 최소 1건을 요구한다.
- AI가 주장을 비우거나 적게 주면 한 번 재호출하고, 그래도 부족하거나 호출이 실패하면 후보·조사·출처 재료에서 검증 가능한 문장을 결정적으로 보충해 `claims`와 `claim_evidence`에 저장한다.
- 출처 재료와 겹치는 주장만 `supported`로 두고 나머지는 `unverified`로 남긴다. 주장 0건이면 성공으로 처리하지 않는다.
