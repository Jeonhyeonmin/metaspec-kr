# MetaSpec Prompt Audit

- 감사 기준: 저장소 HEAD `ec7f5fd` (2026-12-17), 코드 수정 없음
- 대상: `docs/WRITING_PROMPT.md`(292줄), `docs/EDITING_PROMPT.md`(79줄), `docs/RUMOR_PROMPT.md`(98줄), `docs/EDITORIAL_GUIDELINES.md`(100줄), `docs/LONGFORM_EDITORIAL_PROMPT.md`(90줄), 코드 내 프롬프트 전체

## 1. 총평

프롬프트의 편집 철학 자체는 강하다. 사실·추론 분리, 1차 출처, 교차 출처의 독립성, 플레이 메모 없는 1인칭 금지, 독창적 분석 요구가 일관되게 반복된다. 문제는 **같은 규칙이 문서 5종, Python 수집기, 관리자 에이전트, 기계 게이트에 서로 다른 강도와 범위로 복제**돼 있다는 점이다.

품질 저하의 직접 원인은 세 가지다.

1. 상호 충돌하는 문체·마무리 지시를 한 프롬프트에 함께 넣음
2. 실행할 수 없거나 출력 스키마에 없는 지시를 계속 주입함
3. 관리자 경로는 문서 원본이 아닌 축약본을 쓰는데, 축약 과정에서 제목·description·루머 채점 등 핵심 규칙이 빠지고 게이트만 그 규칙을 강제함

`python3 scripts/check_prompt_sync.py`는 통과하지만, 아래 이유로 동기화가 보장됐다고 볼 수 없다.

## 2. 실제 사용 경로

| 경로 | 실제 프롬프트 | 평가 |
|---|---|---|
| GitHub Actions 수집기 | `scripts/fetch_and_parse.py:828-847`의 `common_rules()`가 LONGFORM, GUIDELINES, WRITING, RUMOR 원문을 전부 주입. 교정은 `edit_article()`(`:1202-1215`)에서 GUIDELINES+EDITING 주입 | 문서 원본 사용은 장점. 그러나 카테고리와 무관하게 약 31,472자의 문서를 매 생성·재작성마다 넣음 |
| 관리자 후보 초안 | `functions/api/admin/_draft-system.ts:131-191`이 research→planning→writing→fact_check→editing 실행. 시스템 프롬프트는 `functions/api/admin/agents/_definitions.ts`의 축약 `EDITORIAL_RULES`+역할 지시 | 역할 분리는 좋으나 문서 원본과 다름. `_basics_checklist`가 제목·description 등을 사용자 입력 JSON으로 보완 |
| 관리자 수동 에이전트/파이프라인 | `functions/api/admin/agents/index.ts`, `[agent].ts` → `_runner.ts:42` | `_basics_checklist`가 없어 후보 초안 경로보다 규칙이 더 빠짐 |
| 후보 한글화 | `functions/api/admin/_candidate-i18n.ts:136-143` | 번역·분석 각도 전용으로 비교적 잘 분리됨 |
| SNS | `functions/api/admin/_sns.ts:17` 한 줄 프롬프트 | 사실 가드는 있으나 편집 문서의 문체·금지 표현과 연결되지 않음 |

## 3. 기준별 평가

### 3.1 역할·목적: 양호하나 역할 경계가 흐려짐

- GUIDELINES 1~3절의 정체성, 독자, 독창성 정의는 명확하다.
- WRITING은 전담 에디터, EDITING은 데스크 에디터, RUMOR는 검증 담당으로 역할이 분명하다.
- 그러나 관리자 경로에서는 research, planning, fact_check까지 이미지 장수, 리뷰 구성, 루머 필드, 문체 금지어를 담은 공통 규칙을 모두 받는다(`_definitions.ts:15-34`). 역할별 필요 규칙만 주는 구조가 아니라서 토큰 낭비와 역할 혼선이 생긴다.
- LONGFORM은 "수석 에디터"이면서 게임 소식 1,800~2,500자 전용인데, 수집기는 리뷰 생성에도 항상 주입한다. 리뷰는 WRITING의 3,000자 이상 규칙과 함께 읽어야 하므로 우선순위를 모델이 추론해야 한다.

### 3.2 사실-추론 분리: 강점

- WRITING 1절, GUIDELINES 3~5절, `_definitions.ts`의 사실 규칙, `fetch_and_parse.py`의 `ANALYSIS_DESIGN`이 모두 "원자료에 없는 수치·인용·장면 창작 금지, 해석은 근거와 함께 표시"를 요구한다.
- 플레이 메모가 없을 때 1인칭 체험을 금지하는 규칙도 문서, 수집기, 관리자, 기계 게이트에 일관되게 들어 있다.
- 약점은 분량 압력이다. research는 `key_facts` 최소 10건(`_definitions.ts:39`), writing/editing은 섹션별 글자수 예산과 최소 분량을 강하게 요구한다. 원자료가 얇을 때 "되묻기"를 요구하는 WRITING 2절과 달리 자동화 경로는 JSON 출력을 계속 강제하므로, 사실 분리보다 분량 채우기가 우선될 위험이 있다.

### 3.3 출처 검증: 원칙은 좋으나 실행 지시가 서로 다름

- GUIDELINES 5절과 RUMOR 심화 기준의 출처 독립성, 반증 탐색, 증거의 질 구분은 수준이 높다.
- 그러나 WRITING 150-177행은 이미지·링크를 직접 검색하고 실제 접속해 검증하라고 요구하는 반면, 수집기와 관리자 경로는 검색 도구가 없어 후보 URL만 쓰라고 한다(`fetch_and_parse.py`의 `IMAGE_RULES`, `_definitions.ts` 이미지·출처 규칙). 수집기는 두 지시를 함께 넣으면서 어느 쪽이 우선인지 명시하지 않는다. "JSON 스키마가 출력 형식 예시보다 우선"이라는 문장만으로는 이 충돌이 해소되지 않는다.
- EDITING은 원본 링크 재접속, 잘못된 링크 교체·삭제, 이미지 직접 확인을 요구하지만 수집기 `edit_article()`은 링크·이미지 URL·캡션 출처를 한 글자도 바꾸지 말라고 하고, 교정 호출에는 이미지 파트도 넘기지 않는다. 즉 교정 단계에서 수행 불가능한 지시이다.
- fact_check는 주장마다 근거 URL 최소 1건을 강제한다(`_definitions.ts:66`). 근거가 없는 주장까지 URL을 붙여야 하므로, 무관한 출처를 근거처럼 붙이는 방향으로 모델을 밀 수 있다. "근거 없으면 unverified"와 스키마의 `evidence minItems: 1`이 긴장 관계이다.

### 3.4 독창성: 요구는 명확하나 판정 장치가 약함

- 데이터 비교, 과거 사례, 유저 행동, 사양 평가 중 최소 하나를 요구하는 규칙은 GUIDELINES, WRITING 8·11절, 관리자 축약본에 모두 있다.
- 반면 모든 기사에 수치 표를 강제하면 데이터가 없는 기사에서 형식적인 표, 공개되지 않은 항목 나열, 약한 비교가 생기기 쉽다. 이는 LONGFORM의 "확인되지 않았다 반복 열 금지"와도 충돌한다.
- WRITING/EDITING의 35점 자가채점은 출력 필드가 없어 실제로 기록·검증되지 않는다. 관리자 품질 게이트의 35점은 GUIDELINES의 7개 항목×5점이 아니라 사실 15+논리 10+편집 10의 다른 체계이다(`functions/api/admin/quality-gate/_gate.ts`). 같은 "35점"이라는 이름만 공유하므로 점수 해석이 혼동된다.

### 3.5 문체: 가장 큰 충돌 지점

- WRITING 6절과 EDITING 교정 방법은 8~12자 단문과 50~70자 문장을 섞고, 1문장 문단을 최소 두 곳 넣으라고 한다.
- LONGFORM은 단문 메모장식 문체를 피하고 2~3문장, 160~240자 문단으로 쓰라고 한다.
- 수집기는 두 문서를 동시에 주입한다. 게임 소식에서는 LONGFORM이 최신 기준처럼 보이지만, 문서 우선순위 문장은 GUIDELINES 최상위만 정하고 LONGFORM과 WRITING 사이의 우열은 정하지 않는다.
- 마무리도 충돌한다. WRITING 점검과 EDITING은 요약·질문으로 끝내지 말고 조건부 판단으로 끝내라고 하지만, WRITING 112행, LONGFORM, 관리자 축약본은 독자 판단 마지막 줄에 1줄 질문을 요구한다. 카테고리별 적용 범위가 명확히 분리돼 있지 않다.
- 금지 표현 목록은 문서마다 조금씩 다르고, 관리자 축약본은 일부만 옮겼다. 기계 게이트 `scripts/post_rules.py`의 목록이 사실상 최종 기준인데 프롬프트와 완전히 같지 않다.

### 3.6 반복·프롬프트 비대

- WRITING, RUMOR, LONGFORM 말미의 "데이터·유틸리티 프론트매터 메타데이터" 블록은 **2,741자로 완전히 동일**하다. 수집기 생성 프롬프트에서는 같은 블록이 세 번 들어가 약 8,223자를 차지한다.
- 더 큰 문제는 그 필드 대부분이 출력 스키마에 없다는 점이다. 수집기 `Article` 모델(`fetch_and_parse.py:125-163`)에는 `game`, `metrics`는 있지만 `steamAppId`, `fpsCheatSheet`, `claimAudits` 등은 없다. 관리자 writing 스키마에는 `description`, `game`, `metrics`조차 없다. 모델에게 만들 수 없는 출력을 반복 지시하는 셈이다.
- RUMOR 문서에도 리뷰·사양 메타데이터 블록이 붙어 있어 루머 검증과 무관한 지시가 섞인다.
- LONGFORM 예시는 분량·구조 예시로는 유용하지만, 구체적인 미래 일정과 수치를 담은 완성 기사 형태라 모델이 구조뿐 아니라 사실 패턴까지 모방할 수 있다. 예시 description은 97자로 자체 기준 110~130자에도 맞지 않는다.

### 3.7 동기화 검사: 통과하지만 얕음

`scripts/check_prompt_sync.py`는 핵심 문구 9개의 존재 여부만 검사한다.

- LONGFORM은 문서 로딩 검사 대상에서도 빠져 있다.
- 제목 35~48자, description 110~130자, 루머 점수 가중치, 금지 표현 전체, 메타데이터 필드처럼 실제 충돌이 생기는 항목은 검사하지 않는다.
- 문구가 주석에만 있어도 통과한다. 실제로 `_definitions.ts` 말미 주석은 메타데이터 규칙을 "따른다"고만 적고 프롬프트 본문에는 넣지 않는다.
- CI(`.github/workflows/ci.yml`)에서 이 검사를 실행하지 않는다.
- `docs/AI_EDITORIAL_AGENTS.md`의 프롬프트 버전 표는 v1/v2 수준으로 남아 있지만 코드는 research-v3, planning-v2, writing-v5, fact-check-v3, editing-v4이다.

## 4. 문제 목록

### P-1. 카테고리와 무관한 전 문서 주입

- 문제점: 리뷰 생성에도 소식 전용 LONGFORM과 RUMOR가, 루머 검증에도 리뷰 메타데이터 블록이 들어간다.
- 현재 구현 상태: 수집기는 약 31,472자 문서를 매 생성·재작성마다 주입한다.
- 발생 원인: "전부 넣어야 규칙이 지켜진다"는 운영 결정이 카테고리별 조립 없이 구현됐다.
- 영향: 토큰 비용, 충돌 지시의 동시 존재, 모델의 우선순위 추론 부담.
- 개선 방안: 카테고리별 프롬프트 조립으로 전환한다. 게임 소식에는 LONGFORM+GUIDELINES+WRITING 소식 부분만, 리뷰에는 WRITING 리뷰 부분만, 유출 검증에만 RUMOR를 넣는다.
- 수정 파일: `scripts/fetch_and_parse.py`, `docs/*.md`
- 우선순위: P1

### P-2. 문체·마무리 기준 충돌

- 문제점: 단문 혼합형과 장문 문단형, 질문 마무리와 조건부 판단 마무리가 함께 지시된다.
- 현재 구현 상태: WRITING/EDITING과 LONGFORM/관리자 축약본이 반대 기준을 갖고 있고 우선순위가 없다.
- 발생 원인: 기준이 개정될 때 옛 기준을 폐기 표시 없이 남겼다.
- 영향: 기사마다 문체가 흔들리고, 게이트는 한쪽 기준만 강제해 재작성이 반복된다.
- 개선 방안: 카테고리별 문체 기준을 확정하고 폐기된 기준은 문서에서 제거한다.
- 수정 파일: `docs/WRITING_PROMPT.md`, `docs/EDITING_PROMPT.md`, `docs/LONGFORM_EDITORIAL_PROMPT.md`, `functions/api/admin/agents/_definitions.ts`
- 우선순위: P1

### P-3. 출력 스키마에 없는 필드 지시

- 문제점: 메타데이터 블록이 요구하는 필드 대부분을 받을 스키마가 없다.
- 현재 구현 상태: 수집기 `Article` 모델과 관리자 writing 스키마 모두 일부 필드만 받는다.
- 발생 원인: 사이트 위젯이 늘 때마다 프롬프트 블록만 추가하고 스키마·저장 경로를 맞추지 않았다.
- 영향: 모델이 만들 수 없는 출력을 지시받아 토큰을 낭비하고, 위젯 데이터는 비어 있다.
- 개선 방안: 받을 스키마가 없으면 지시를 제거하고, 받을 계획이면 수집기와 관리자 양쪽 스키마·저장 경로를 함께 맞춘다.
- 수정 파일: `docs/WRITING_PROMPT.md`, `docs/RUMOR_PROMPT.md`, `docs/LONGFORM_EDITORIAL_PROMPT.md`, `scripts/fetch_and_parse.py`, `functions/api/admin/agents/_definitions.ts`
- 우선순위: P1

### P-4. 실행 불가능한 검증 지시

- 문제점: 검색·접속 검증, 교정 단계 링크 교체처럼 도구 없는 경로에서 수행할 수 없는 지시가 주입된다.
- 현재 구현 상태: WRITING/EDITING의 검증 지시와 수집기·관리자의 "후보 URL만 사용" 지시가 충돌한다.
- 발생 원인: 사람이 쓰는 프롬프트와 자동화 프롬프트를 분리하지 않았다.
- 영향: 모델이 검증한 것처럼 서술하거나, 충돌 해소를 임의로 한다.
- 개선 방안: 자동화 경로에서는 실행 가능한 지시만 남기고, 검증은 코드(링크 상태 확인, 이미지 해시)가 담당하게 한다.
- 수정 파일: `docs/WRITING_PROMPT.md`, `docs/EDITING_PROMPT.md`, `scripts/fetch_and_parse.py`
- 우선순위: P1

### P-5. 관리자 축약본의 규칙 누락

- 문제점: 제목 패턴, description, 루머 채점 가중치, 반증 탐색이 축약본에 없는데 게이트는 강제한다.
- 현재 구현 상태: `_definitions.ts`의 `EDITORIAL_RULES`는 수동 축약본이며 `_basics_checklist`가 일부를 보완한다. 수동 에이전트 경로는 그 보완도 없다.
- 발생 원인: 문서 원본을 빌드 시점에 주입하는 경로가 관리자 쪽에 없다.
- 영향: 초안이 게이트를 반복 위반해 재작성 비용과 실패율이 오른다.
- 개선 방안: 축약본을 보완하거나, 문서에서 핵심 규칙을 빌드 시점에 생성해 수동 복제를 없앤다.
- 수정 파일: `functions/api/admin/agents/_definitions.ts`, `functions/api/admin/_draft-system.ts`
- 우선순위: P1

### P-6. 동기화 검사의 얕음과 CI 미연결

- 문제점: 문구 존재 확인만으로 동기화를 보장한다고 보고 있다.
- 현재 구현 상태: 핵심 문구 9개 검사, LONGFORM 제외, CI 미실행, 버전 문서 낡음.
- 발생 원인: 검사를 만든 뒤 규칙 상수가 늘어나는 속도를 따라가지 못했다.
- 영향: 충돌이 생겨도 검사는 통과하므로 발견이 늦어진다.
- 개선 방안: 분량, 제목, description, 금지어, 루머 밴드, 스키마 필드 같은 상수·규칙 단위로 검사하고 CI에 연결한다.
- 수정 파일: `scripts/check_prompt_sync.py`, `.github/workflows/ci.yml`, `docs/AI_EDITORIAL_AGENTS.md`
- 우선순위: P2

### P-7. 35점 체계의 이름 충돌

- 문제점: 편집자 자가평가(7항목×5점)와 기계 품질 게이트(사실15+논리10+편집10)가 같은 이름을 쓴다.
- 현재 구현 상태: 자가채점은 출력 필드가 없어 기록되지 않고, 게이트 점수만 남는다.
- 발생 원인: 두 체계를 따로 설계했다.
- 영향: 점수 해석 혼동, 자가채점 지시의 무의미화.
- 개선 방안: 이름을 나누거나 항목을 실제로 일치시킨다.
- 수정 파일: `docs/EDITORIAL_GUIDELINES.md`, `docs/WRITING_PROMPT.md`, `functions/api/admin/quality-gate/_gate.ts`
- 우선순위: P2

## 5. 결론

프롬프트의 편집 방향은 이미 충분히 구체적이다. 다음 개선은 규칙을 더 추가하는 것이 아니라 **중복 제거, 충돌 해소, 실행 가능한 지시만 남기기, 스키마와의 일치**에 집중하는 것이 맞다.
