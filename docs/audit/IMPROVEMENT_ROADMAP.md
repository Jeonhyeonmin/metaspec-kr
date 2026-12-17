# MetaSpec Improvement Roadmap

- 근거: [EDITORIAL_SYSTEM_AUDIT.md](./EDITORIAL_SYSTEM_AUDIT.md), [PROMPT_AUDIT.md](./PROMPT_AUDIT.md), [ARCHITECTURE_AUDIT.md](./ARCHITECTURE_AUDIT.md)
- 원칙: 규칙을 더 추가하지 않는다. 중복 제거, 충돌 해소, 실행 가능한 지시만 남기기, 형식 게이트를 근거 게이트로 교체하기.
- 각 단계는 완료 조건을 충족해야 다음 단계로 넘어간다. 기존 기사·URL·SEO·댓글·디자인은 보존한다.

## 현재 점수 (10점 만점)

| 영역 | 현재 | 1단계 후 목표 | 최종 목표 |
|---|---:|---:|---:|
| 정보 정확성 | 4 | 6 | 8 |
| 출처 신뢰성 | 4 | 6 | 8 |
| 독창성 | 4 | 5 | 7 |
| 분석 깊이 | 4 | 5 | 7 |
| 글쓰기 품질 | 5 | 6 | 8 |
| 자동화 안정성 | 5 | 7 | 8 |
| 유지보수성 | 4 | 6 | 7 |
| 확장성 | 5 | 6 | 7 |

## 1단계: 신뢰 리스크 차단 (P0)

목표: 검증되지 않은 내용이 무승인으로 발행되거나, 검증된 것처럼 보이는 경로를 닫는다.

| 작업 | 내용 | 수정 파일 | 완료 조건 |
|---|---|---|---|
| 1-1 유출 자동 발행 조건 강화 | credibility 하한과 교차 출처 2곳 이상을 자동 발행 조건에 추가, 미달 시 검토 PR 강등, 자동 발행 건 사후 검수 대기열 표시 | `scripts/article_routing.py`, `.github/workflows/update-content.yml` | 점수 미달·단일 출처 유출 기사가 main에 직접 발행되지 않음을 테스트로 확인 |
| 1-2 사실 검증 자기 인용 제거 | 보충 주장은 `unverified` 표시, evidence는 excerpt 포함 확인 시에만 연결, fact_check 실패는 실패로 유지 | `functions/api/admin/_fact-check-repair.js`, `functions/api/admin/quality-gate/_gate.ts` | 근거 없는 주장만 있는 초안이 게이트에서 발행 가능 판정을 받지 않음 |
| 1-3 수리 패딩 제한 | 수리는 형식(길이 상한, 금지 표현)까지만, 분량·섹션 산문·표는 재작성으로만 채움. 지표 표는 라벨·출처 확인분만 | `functions/api/admin/_draft-repair.js`, `functions/api/admin/_draft-system.ts` | 빈 섹션·정형 산문·정규식 지표 표가 초안에 삽입되지 않음 |
| 1-4 기존 수치 검증/삭제 | 장르 평균 긍정률 5편, ace-combat `pcPortScorecard`, half-life-3 가상 지표, professor-layton 운영 논란 서술을 검증하거나 삭제 | `src/content/posts/*.md` 해당 편 | 산출 근거 없는 수치가 발행 기사에 남아 있지 않음 |

## 2단계: 근거 게이트로 교체 (P1)

목표: 형식(글자수·장수)보다 근거(출처·표본·산출법)를 먼저 검사한다.

| 작업 | 내용 | 수정 파일 | 완료 조건 |
|---|---|---|---|
| 2-1 근거 게이트 도입 | 외부 링크 최소 2개(공식+교차), 수치마다 출처·기준 시점·표본 명시, 캡션은 alt와 다른 편집 문장 | `scripts/post_rules.py`, `functions/api/admin/_post-rules.ts` | 단일 출처·표본 미명시 초안이 게이트에서 차단됨 |
| 2-2 얇은 재료 판정 | 원문 본문 추출을 재료에 포함, 재료 기준 미만이면 분량 요구 하향 또는 후보 탈락 | `scripts/fetch_and_parse.py`, `functions/api/admin/_draft-system.ts` | RSS 설명만으로 장문 기사가 생성되지 않음 |
| 2-3 이미지 적합성 검증 | Steam 검색 결과 앱 이름 일치 검증, 이미지 URL 해시로 기사 간 재사용 차단 | `functions/api/admin/_draft-system.ts`, `scripts/fetch_and_parse.py`, `scripts/post_rules.py` | 다른 게임 이미지와 중복 스크린샷이 게이트에서 차단됨 |
| 2-4 템플릿 반복 제거 | 도입·결론 고정 문장 금지, description 메타 서술형 공식 금지 | `docs/WRITING_PROMPT.md`, `docs/LONGFORM_EDITORIAL_PROMPT.md`, 게이트 양쪽 | 신규 기사에서 고정 문장이 반복되지 않음 |

## 3단계: 프롬프트 단일화 (P1)

목표: 같은 규칙의 복제본을 없애고 충돌을 해소한다.

| 작업 | 내용 | 수정 파일 | 완료 조건 |
|---|---|---|---|
| 3-1 카테고리별 프롬프트 조립 | 소식/리뷰/유출별로 필요한 문서 부분만 주입 | `scripts/fetch_and_parse.py`, `docs/*.md` | 리뷰 생성 프롬프트에 RUMOR·LONGFORM이 들어가지 않음 |
| 3-2 문체·마무리 기준 확정 | 카테고리별 기준 확정, 폐기 기준 문서에서 제거 | `docs/WRITING_PROMPT.md`, `docs/EDITING_PROMPT.md`, `docs/LONGFORM_EDITORIAL_PROMPT.md`, `functions/api/admin/agents/_definitions.ts` | 반대 지시가 한 프롬프트에 함께 들어가지 않음 |
| 3-3 스키마-프롬프트 일치 | 받을 스키마 없는 메타데이터 지시 제거 또는 스키마·저장 경로 동시 확장 | `docs/*.md`, `scripts/fetch_and_parse.py`, `functions/api/admin/agents/_definitions.ts` | 지시된 모든 필드가 실제로 저장됨 |
| 3-4 관리자 축약본 해소 | 문서 핵심 규칙을 빌드 시점에 생성해 수동 복제 제거 | `functions/api/admin/agents/_definitions.ts` | 제목·description·루머 채점 규칙이 관리자 경로에도 동일 적용 |
| 3-5 동기화 검사 확장 | 상수·규칙 단위 검사로 확장하고 CI 연결, 버전 문서 갱신 | `scripts/check_prompt_sync.py`, `.github/workflows/ci.yml`, `docs/AI_EDITORIAL_AGENTS.md` | 규칙 상수 불일치 시 CI가 실패함 |

## 4단계: 구조 정합성 (P1~P2)

목표: 동작하지 않는 기능을 완성하거나 제거하고, 이중 관리를 하나로 합친다.

| 작업 | 내용 | 수정 파일 | 완료 조건 |
|---|---|---|---|
| 4-1 인증 역할 분리 | 역할별 비밀번호 또는 이메일 허용 목록으로 서버에서 역할 결정 | `functions/api/admin/session.ts`, `functions/api/admin/_lib.ts` | 이메일 비우기로 admin이 되지 않음 |
| 4-2 마이그레이션 베이스라인 | 운영 스키마 기준 베이스라인 작성, ensure 계열 정리 | `migrations-editorial/`, ensure 보유 파일 | 신규 DB에 순서대로 적용해 동일 스키마가 됨 |
| 4-3 시간 예산 통일 | 단계 마감과 stale 기준 정합, heartbeat 실제 갱신 또는 기준 상향 | `functions/api/admin/agents/_runner.ts`, `functions/api/admin/candidates.ts` | 정상 실행 중인 단계가 stale로 버려지지 않음 |
| 4-4 껍데기 기능 정리 | retry_agent, 예약 발행, sources 시딩을 완성하거나 UI에서 제거 | `functions/api/admin/operations/index.ts`, `migrations-editorial/` | 화면에 보이는 기능이 실제로 동작함 |
| 4-5 발행 frontmatter 복원 | 구조화 메타데이터 JSON 컬럼 추가, validate 경고 실패 승격 | `functions/api/admin/publishing/_publish.ts`, `scripts/validate_posts.py` | 관리자 발행본에 game/metrics/유출 필드가 유지됨 |
| 4-6 CI 테스트 편입 | 기존 테스트 7종과 prompt sync, functions 타입체크를 CI에 연결 | `.github/workflows/ci.yml`, `package.json` | 회귀 시 CI가 실패함 |
| 4-7 두 파이프라인 상태 공유 | 발행 슬러그·주제 해시를 양쪽이 공유해 중복 생성 방지 | `scripts/fetch_and_parse.py`, `functions/api/admin/operations/_ops.ts` | 같은 주제가 양쪽에서 중복 생성되지 않음 |

## 5단계: 독자 재방문 콘텐츠 (P2)

목표: 검색 유입 이후에도 돌아올 이유를 만든다. 1~4단계 완료 후 착수한다.

| 작업 | 내용 | 완료 조건 |
|---|---|---|
| 5-1 겹치는 가이드 통합 | 사양 가이드 3종을 1편으로 통합하고 나머지는 리다이렉트 | 중복 가이드가 색인에서 정리됨 |
| 5-2 사건 없는 글 정리 | 비뉴스·수치 없는 기사 재작성 또는 비공개 | 전문성 인상을 해치는 기사가 목록에서 사라짐 |
| 5-3 데이터 축적형 콘텐츠 | 가격 이력, 동접·긍정률 시계열처럼 시간이 쌓일수록 가치가 오르는 분석을 정기 발행 | 재방문 지표(주간 요약 조회 등)로 확인 |
| 5-4 관측성 | 실행 입력·출력 보관, 실패 알림, 시크릿 부재 시 명시적 실패 | 실패를 당일 발견함 |

## 우선순위 요약

1. **P0 (즉시)**: 유출 자동 발행 조건, 사실 검증 자기 인용, 수리 패딩, 기존 무근거 수치
2. **P1 (다음)**: 근거 게이트, 얇은 재료 판정, 프롬프트 단일화, 인증·마이그레이션·CI 정합성
3. **P2 (이후)**: 상태 모델 정리, 브라우저 구동 해소, 콘텐츠 통합과 재방문 설계

각 단계의 수정은 기존 파이프라인을 훼손하지 않는 범위에서 진행하고, 단계 완료 조건을 실제 초안·발행 흐름으로 검증한 뒤 다음 단계로 넘어간다.
