# MetaSpec Editorial Architecture

기존 파이프라인을 교체하지 않고 점진 개선한 구조다. 후보 수집 → 출처 재료 수집 → Research → Planning(Editorial) → Writing → Fact-check → Critical Editor(Editing) → Publication Gate(품질 게이트) → 사람 승인 → 발행.

## 운영 원칙

- 속보(breaking_news)는 fast, 산업·데이터·기술·루머·오피니언은 deep, 리뷰는 standard 깊이로 처리한다. 깊이는 `pipelineDepthFor`가 정하고 기획 결과에 남는다.
- 핵심 사실이 확인되지 않거나 재료가 없으면 자동 발행하지 않는다. 재료와 확인된 사실이 모두 없으면 `editorialDecision`이 하드 보류한다.
- 근거가 부족한 기사는 길게 쓰지 않는다. 분량 게이트를 없는 사실로 채우지 않는다.
- 에이전트별 결과는 `agent_runs`에 프롬프트 버전·입출력 해시·모델·비용으로 남는다.
- 실패한 단계는 초안 상태 머신이 마지막 완료 단계부터 재개한다.
- AI 생성 자료와 실제 출처 자료를 구분한다. 근거 URL이 등록 출처에 없으면 게이트가 출처 조작 가능성으로 차단한다.
- 발행은 품질 게이트 통과와 사람 승인이 모두 필요하다. 크론은 발행할 수 없다.

## 기사 상태

TASK 02 상태(DISCOVERED, RESEARCHING, VERIFICATION_REQUIRED, EDITORIAL_REVIEW, WRITING, EDITING, APPROVAL_REQUIRED, APPROVED, PUBLISHED, REJECTED)는 기존 DB 상태와 매핑해 `articles.editorial_state`에 병행 기록한다. 매핑은 `_editorial-contract.js`의 `PIPELINE_STATE_MAP`이 원본이다.
