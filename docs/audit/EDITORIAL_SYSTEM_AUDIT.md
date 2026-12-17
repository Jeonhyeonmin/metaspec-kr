# MetaSpec Editorial System Audit

- 감사 기준: 저장소 `Jeonhyeonmin/metaspec-kr`, 로컬 작업본 HEAD `ec7f5fd` (2026-12-17)
- 범위: 콘텐츠 생산 구조, 프롬프트, 기술 아키텍처, 발행 기사 24편 표본(정독 12편)
- 제약 준수: 이 단계에서 기존 코드는 수정하지 않았다. 라이브 D1·Cloudflare·GitHub 운영 상태는 확인하지 않았으므로 모든 진단은 저장소 파일 근거 기준이다.
- 관련 문서: [PROMPT_AUDIT.md](./PROMPT_AUDIT.md), [ARCHITECTURE_AUDIT.md](./ARCHITECTURE_AUDIT.md), [IMPROVEMENT_ROADMAP.md](./IMPROVEMENT_ROADMAP.md)

## 1. 총평

MetaSpec은 "AI 뉴스 재작성 사이트"를 벗어나려는 편집 철학(사실·추론 분리, 교차 출처, 데이터 비교, 1인칭 체험 금지, 사람 승인 발행)을 문서와 코드 양쪽에 이미 갖고 있다. 문제는 철학의 부재가 아니라 **같은 규칙이 두 개의 독립 파이프라인과 다섯 곳의 복제본으로 갈라져 서로 다른 강도로 집행되는 것**, 그리고 **품질 게이트를 통과시키는 결정적 수리 코드가 게이트 자체를 무력화하는 방향으로 작동하는 것**이다.

가장 위험한 단일 지점은 유출 검증 기사의 무승인 자동 발행이다. 가장 품질에 해로운 지점은 분량·표·이미지 장수 같은 형식 게이트가 근거 게이트(출처 수, 표본 명시, 수치 산출 근거)보다 강하게 작동해, 얇은 원자료를 패딩으로 채운 기사가 통과하는 구조다.

## 2. 현재 구조 요약

파이프라인이 두 개로 갈라져 있고 상태·중복 판정·품질 기준을 공유하지 않는다.

| | 경로 1: GitHub Actions 자동 생성 | 경로 2: 관리자(D1) 편집 시스템 |
|---|---|---|
| 진입 | `.github/workflows/update-content.yml` 6시간 cron → `scripts/fetch_and_parse.py`(1,698줄) | `.github/workflows/editorial-operations.yml` 6시간 cron → `POST /api/admin/operations {action:collect}` |
| 수집 | Steam 뉴스 RSS + PC Gamer/RPS/Gematsu RSS, Steam featured/리뷰 API | D1 `sources` 테이블의 RSS 피드 (`functions/api/admin/operations/_ops.ts`) |
| 생성 | Gemini 생성 1회 + 교정 1회, `post_rules.py` 게이트 최대 3회 재작성 | 후보 → 재료 수집→조사→기획→작성→사실 검증→편집→품질 게이트 단계 머신 (`functions/api/admin/_draft-system.ts`, 에이전트 5종 `functions/api/admin/agents/_definitions.ts`) |
| 상태 저장 | 파일: `src/content/posts/`, `content/drafts/pending-review/`, `src/data/processed.json` | D1 `EDITORIAL_DB`: candidates/articles/claims/reviews/gate/publish_records |
| 발행 | 일반 기사=검토 PR, **유출 검증=main 직접 커밋 자동 발행** | 사람 승인 + 게이트 통과 후 GitHub Contents API로 파일 생성 (`functions/api/admin/publishing/_publish.ts`) |

기사 구성(24편): 게임 소식 10편(41.7%), 트렌드 9편(37.5%), 게임 리뷰 5편(20.8%). 발행일은 2026-12-11 1편, 12-12 15편, 12-13 5편, 12-15 3편으로 대부분 초기 일괄 생성물이다.

## 3. 평가 점수 (10점 만점)

| 영역 | 점수 | 근거 요약 |
|---|---:|---|
| 1. 정보 정확성 | 4 | 사실 분리 원칙은 강하나 사실 검증 보충이 자기 인용으로 `supported`를 만들고, 장르 평균 긍정률 등 산출 근거 없는 수치가 발행 기사에 남아 있다 |
| 2. 출처 신뢰성 | 4 | 24편 중 13편에 외부 링크 0개, 소식 8/10편이 단일 원문 1개. 교차 출처는 링크 개수 채우기에 가깝다 |
| 3. 독창성 | 4 | 데이터 비교 요구는 있으나 카테고리별 템플릿이 고정돼 도입·결론 문장이 글자 그대로 반복된다 |
| 4. 분석 깊이 | 4 | `path-of-exile-2-free-launch-concurrent-record`처럼 기준에 근접한 표본이 있으나 다수는 단일 기사 요약 + 일반론 확장이다 |
| 5. 글쓰기 품질 | 5 | 금지 표현·문체 규칙은 구체적이나 상호 충돌하는 지시(단문형 vs 장문 문단형, 질문 마무리 vs 조건부 판단)가 함께 주입된다 |
| 6. 자동화 안정성 | 5 | 단계 머신·재개·stale 회수는 갖춰졌으나 실행 주체가 브라우저 탭이고 시간 예산이 서로 어긋난다 |
| 7. 유지보수성 | 4 | 규칙 복제 5곳, 게이트 이중 구현(Python/TS), 마이그레이션 비멱등, CI가 테스트 8종 중 1종만 실행 |
| 8. 확장성 | 5 | D1 스키마와 에이전트 분리는 확장 가능하나 후보당 기사 1건 UNIQUE, 예약 발행·재시도 등 껍데기 기능이 발목을 잡는다 |

## 4. 유지해야 하는 부분

- 관리자 경로 발행 조건: `status=approved` + 최신 사람 검수 승인 + 품질 게이트 통과 + content_hash 일치 + 슬러그/내용 중복 검사 + 기존 파일 덮어쓰기 금지 (`functions/api/admin/publishing/_publish.ts`). 이쪽은 엄격하고 잘 돼 있다.
- 수집기가 `docs/` 편집 문서 원문을 실제로 읽어 주입하고 없으면 중단하는 구조 (`scripts/fetch_and_parse.py`의 `load_editorial_doc`).
- 초안 단계 머신의 재개 가능성, claim(`draft_attempt_id`) 중복 실행 방지, stale 회수 (`functions/api/admin/_draft-state.js`).
- 결정적 35점 게이트의 재현 가능성과 발행 시 해시로 게이트 이후 수정을 차단하는 설계 (`functions/api/admin/quality-gate/_gate.ts`).
- 오류를 한국어 사유로 변환해 보여주는 체계 (`koreanDraftError` 등).
- 세션 쿠키 HMAC 서명 + CSRF + same-origin 검사 (`functions/api/admin/_lib.ts`).
- 편집 탈락은 정상 종료, 인프라 오류만 실패로 구분하는 수집기 정책과 `GITHUB_STEP_SUMMARY` 요약.
- CI의 초안 유출 검사(`pending_review` grep).

## 5. 문제 목록

각 문제는 문제점 / 현재 구현 상태 / 발생 원인 / 영향 / 개선 방안 / 수정 파일 / 우선순위 형식으로 정리한다.

### E-1. 유출 검증 무승인 자동 발행의 조건이 너무 약하다

- 문제점: 신빙성 하한, 교차 출처, 사람 승인 없이 유출 기사가 main에 직접 발행된다.
- 현재 구현 상태: `scripts/article_routing.py`의 `decide_publication`은 ① AI probe가 카테고리를 '유출 검증'으로 정하고 ② 원본 제목/설명에 leak/rumor/유출/루머 부분 문자열이 있으면 즉시 발행이다. `credibility_score` 0점(low) 기사도 발행되며, 워크플로는 `src/content/posts/` 변경이 있으면 무조건 main에 push한다.
- 발생 원인: 유출 속보의 신속성을 위해 만든 예외가 검증 조건 없이 문자열 매칭으로 구현됐다.
- 영향: 오보·낚시성 루머가 편집자 확인 없이 사이트와 검색엔진에 노출된다. 전문 미디어 신뢰도에 가장 큰 리스크다.
- 개선 방안: credibility 하한(예: 40점 이상)과 교차 출처 2곳 이상을 자동 발행 조건에 추가하고, 미달 시 검토 PR로 강등한다. 자동 발행 건은 관리자 화면에 사후 검수 대기열로 표시한다.
- 수정 파일: `scripts/article_routing.py`, `.github/workflows/update-content.yml`, `scripts/fetch_and_parse.py`
- 우선순위: P0

### E-2. 사실 검증이 실패할 수 없는 단계가 됐다

- 문제점: 사실 검증 보충 코드가 근거 없는 주장을 `supported`로 만들고, evidence URL을 실제 근거가 아닌 순환 배정으로 붙인다.
- 현재 구현 상태: `functions/api/admin/_fact-check-repair.js`에서 research/candidate 출신 문장은 출처 재료와 겹치지 않아도 `supported`로 판정된다. research 자체가 AI 산출물이라 자기 인용이다. evidence URL은 `urls[selected.length % urls.length]`로 배정돼 excerpt가 그 URL에 없는 내용일 수 있다. AI fact_check가 실패하거나 claims가 비어도 결정적 보충으로 최소 3건을 채워 게이트로 넘긴다.
- 발생 원인: "주장 0건이면 게이트에서 막힌다"는 운영 문제를, 검증 강화가 아니라 보충으로 해결했다.
- 영향: 품질 게이트의 사실 점수가 부풀려져 검증되지 않은 기사가 발행 가능 판정을 받는다. 독자에게는 검증된 기사처럼 보인다.
- 개선 방안: 보충 주장은 전부 `unverified`로 표시하고 게이트에서 감점한다. evidence는 excerpt가 실제 출처 텍스트에 포함될 때만 연결한다. fact_check 실패는 실패로 남기고 재시도 경로를 제공한다.
- 수정 파일: `functions/api/admin/_fact-check-repair.js`, `functions/api/admin/agents/_definitions.ts`, `functions/api/admin/quality-gate/_gate.ts`
- 우선순위: P0

### E-3. 결정적 수리가 게이트 통과용 패딩을 직접 넣는다

- 문제점: 제목 패딩 문구, summary 정형 문장 덧붙이기, 빈 섹션 정형 산문 삽입, 정규식으로 긁은 숫자 표 삽입이 시스템 코드에 들어 있다.
- 현재 구현 상태: `functions/api/admin/_draft-repair.js`의 `repairDraftBasics`가 제목 35~48자 패딩, summary 110자 미만 시 정형 문장, 빈 섹션 산문, 이미지 분산, 출처 섹션을 기계로 채운다. `gatherMaterial`은 재료 텍스트에서 숫자+단위(GB/%/명/년)를 정규식으로 긁어 전부 "확인된 수치" 라벨 표로 만든다. 날짜·연도가 지표로 둔갑할 수 있다.
- 발생 원인: 게이트 위반으로 초안이 버려지는 문제를 수리로 해결하면서, "빈 섹션·이미지 채우기 편법을 시스템으로 막는다"는 운영 원칙과 반대 방향이 됐다.
- 영향: 게이트 통과율은 오르지만 기사 밀도와 신뢰도가 떨어진다. 근거 없는 표는 데이터 웹진의 정체성을 훼손한다.
- 개선 방안: 수리는 형식(길이 상한, 금지 표현 교체)까지만 허용하고, 분량·섹션 산문·표는 재작성으로만 채운다. 지표 표는 라벨과 출처가 확인된 수치만 허용한다.
- 수정 파일: `functions/api/admin/_draft-repair.js`, `functions/api/admin/_draft-system.ts`
- 우선순위: P0

### E-4. 원자료가 얇은데 분량 요구가 크다

- 문제점: 뉴스 본문을 가져오지 않고 RSS 제목+설명(외신 2,000자 절단)만으로 1,800~2,500자 분석 기사를 쓴다.
- 현재 구현 상태: `scripts/fetch_and_parse.py`는 원문 페이지를 fetch하지 않는다. 교차 출처도 원본 링크 1개 + 스팀 스토어/공식 웹사이트 URL을 허용 목록에 넣어 형식적으로 2곳을 만든다. 관리자 경로 재료 수집(`gatherMaterial`)은 후보+교차 출처 최대 4개 URL을 태그 제거 수준으로 추출해(네비·광고 노이즈 포함, 4,500자 절단) 쓴다.
- 발생 원인: 수집 비용과 실패율을 낮추려는 선택이 분석 깊이 요구와 충돌한다.
- 영향: 단일 기사 번역·요약에 일반론을 얹은 기사가 된다. 표본에서 `bioshock-remake-ken-levine-feedback`는 사실 한 문장을 소제목 3개로 늘렸고, `cd-projekt-ai-tools-human-developers-witcher`는 무근거 전제를 얹어 분량을 만들었다.
- 개선 방안: 원문 본문 추출(읽기 모드 수준)을 재료에 포함하고, 재료가 기준 미만이면 분량 요구를 낮추거나 후보를 탈락시키는 "얇은 재료" 판정을 둔다.
- 수정 파일: `scripts/fetch_and_parse.py`, `functions/api/admin/_draft-system.ts`
- 우선순위: P1

### E-5. 발행 기사에 산출 근거 없는 수치가 남아 있다

- 문제점: 장르 평균 긍정률, 가상 지표, 본문 근거 없는 성적표가 발행 기사 프론트매터와 본문에 있다.
- 현재 구현 상태: `city-builder-simulation-trend` 85%, `steam-indie-meta-report` 88%, `roguelike-deckbuilder-meta`·`horror-game-sound-design` 90%, `rpg-openworld-spec-guide` 85%가 표본·산출법·출처 없이 반복 등장한다. `half-life-3-missing-game-awards-again`에는 "시리즈 팬 기대도 최상위" 가상 지표가, `ace-combat-8-wings-of-theve-review`에는 본문 근거 없는 `pcPortScorecard`가 있다. 리뷰 5편에서 "유저들은"이 30회 등장하며 빈도를 단정하지만 인용 리뷰도 표본 명시도 없다.
- 발생 원인: 초기 일괄 생성 시점의 샘플·추정 수치가 검증 없이 발행됐고, 사후 감사 경로가 없다.
- 영향: 데이터 웹진에서 가장 치명적인 유형의 신뢰 훼손이다. 검색 유입 독자가 처음 보는 기사에서 발견하면 재방문 동기가 사라진다.
- 개선 방안: 해당 수치를 검증하거나 삭제한다. 이후에는 수치마다 출처·기준 시점·표본을 프론트매터에 강제하고 게이트에서 검사한다.
- 수정 파일: `src/content/posts/*.md`(해당 7편), `scripts/post_rules.py`, `functions/api/admin/_post-rules.ts`
- 우선순위: P0 (수치 검증/삭제), P1 (게이트 강제)

### E-6. 카테고리 템플릿 고정과 문장 반복

- 문제점: 리뷰 5편의 소제목 5개, 도입 마지막 문장, 결론 첫 문장이 글자 그대로 동일하다. 본문 길이가 3,759~3,798자로 39자 범위 안에 몰려 있다.
- 현재 구현 상태: "이런 플레이어에게 맞는다" 8편, "남은 확인 지점" 7편, "구매 전에 확인할 것" 6편. description 18/24편이 "~정리했다/짚었다/따졌다" 메타 서술형으로 끝나고 리뷰 5편은 전부 같은 공식이다. 캡션 115장 중 99장(86%)이 "이미지 출처: Steam 공식 스토어", 106장(92%)은 alt 텍스트 반복이다.
- 발생 원인: 글자수·장수 게이트에 맞춘 패딩과 고정 구성 지시가 결합됐다.
- 영향: AI 특유의 기계적 인상을 만들어 재방문과 브랜드 신뢰를 떨어뜨린다.
- 개선 방안: 길이 하한보다 근거 게이트(외부 링크 최소 2개, 인용 표본 명시, 캡션은 alt와 다른 편집 문장)로 교체한다. 도입·결론 고정 문장을 프롬프트와 게이트 양쪽에서 금지한다.
- 수정 파일: `docs/WRITING_PROMPT.md`, `docs/LONGFORM_EDITORIAL_PROMPT.md`, `scripts/post_rules.py`, `functions/api/admin/_post-rules.ts`
- 우선순위: P1

### E-7. 두 파이프라인의 상태·중복·기준 분리

- 문제점: `processed.json`(news 8건·reviewed 5건)과 D1 후보가 서로를 몰라 같은 주제가 양쪽에서 중복 생성될 수 있고 품질 기준도 다르다.
- 현재 구현 상태: 경로 1은 기계 게이트만, 경로 2는 기계 게이트+35점 게이트+사람 승인이다. 후보 수집은 점수화해 1건만 등록하고 나머지를 버려 다음 실행에서 같은 풀을 다시 평가한다. `sources` 시딩이 없어 운영자가 수동 등록하기 전에는 관리자 수집 cron이 아무것도 수집하지 않는다.
- 발생 원인: 단계별 구축 과정에서 통합 지점을 만들지 않았다.
- 영향: 중복 기사, 기준 불일치, 운영자가 어느 경로가 무엇을 만들었는지 추적하기 어렵다.
- 개선 방안: 후보 등록부를 하나로 합치거나, 최소한 발행 슬러그·주제 해시를 양쪽이 공유하게 한다. 기본 피드 시딩을 마이그레이션에 넣는다.
- 수정 파일: `scripts/fetch_and_parse.py`, `functions/api/admin/operations/_ops.ts`, `migrations-editorial/`
- 우선순위: P1

### E-8. 관리자 발행 시 프론트매터가 대량 손실된다

- 문제점: 관리자 경로로 발행한 기사는 game, metrics, coverImage, appId, specMetrics, 유출 검증 필드가 전부 사라진다.
- 현재 구현 상태: `buildMarkdown`은 title/pubDate/description/category/status/gameTitle(=tags[0])/tags/editorial id·hash만 쓴다. `articles` 테이블 자체에 해당 컬럼이 없고, writing 에이전트 출력의 유출 필드도 `applySideEffects`가 버린다. `scripts/validate_posts.py`는 `editorialGate` 표시 없는 발행 기사를 경고만 하고 통과시키며 현재 posts 24편 중 보유는 0편이다.
- 발생 원인: 편집 DB 스키마가 사이트 스키마보다 좁게 설계됐다.
- 영향: 관리자 발행본은 사이트 위젯·유출 페이지 데이터가 빈 반쪽 기사가 된다. 빌드 단계 게이트도 사실상 면제다.
- 개선 방안: articles에 구조화 메타데이터 컬럼(JSON)을 추가하고 발행 시 그대로 내보낸다. validate 경고는 실패로 승격한다.
- 수정 파일: `functions/api/admin/publishing/_publish.ts`, `migrations-editorial/0001_create_editorial_database.sql`, `scripts/validate_posts.py`
- 우선순위: P1

### E-9. 이미지 무검증 사용과 재사용

- 문제점: 이미지 부족 시 Steam 상점 검색 첫 결과를 무검증으로 쓰고, 같은 스크린샷이 다른 기사에 재사용된다.
- 현재 구현 상태: `steamImages`(관리자)와 `search_steam_app`(Python) 모두 제목 유사도 검증 없이 첫 결과를 사용한다. `counter-strike-2-pgl-singapore-major-final`과 `fps-input-latency-frame-guide`는 CS2 스크린샷 4장이 완전히 동일하다. `hp-omnibook-ultra-16-rtx-spark-laptop-review`의 마지막 이미지는 파일명상 14인치 모델로 기사 대상과 다르다.
- 발생 원인: 장수 게이트를 채우는 것이 이미지 적합성보다 우선됐다.
- 영향: 다른 게임·다른 제품 이미지가 기사에 들어가면 독자 신뢰가 즉시 깨진다.
- 개선 방안: 검색 결과의 앱 이름 일치 검증을 추가하고, 이미지 URL 해시로 기사 간 재사용을 게이트에서 차단한다.
- 수정 파일: `functions/api/admin/_draft-system.ts`, `scripts/fetch_and_parse.py`, `scripts/post_rules.py`
- 우선순위: P1

### E-10. 사건 없는 글과 겹치는 가이드

- 문제점: "발표가 없었다"가 전부인 비뉴스, 사양 수치가 하나도 없는 노트북 기사, 서로 겹치는 상시 가이드 3종이 발행돼 있다.
- 현재 구현 상태: `half-life-3-missing-game-awards-again`, `hp-omnibook-ultra-16-rtx-spark-laptop-review`, `fps-input-latency-frame-guide`/`pc-action-optimization-spec-guide`/`rpg-openworld-spec-guide`가 해당한다.
- 발생 원인: 후보 선별에 "새 사실이 있는가" 판정이 없고, 초기 물량 확보가 우선됐다.
- 영향: 검색 색인 품질과 사이트 전문성 인상을 떨어뜨린다.
- 개선 방안: 후보 점수에 신규 사실 유무를 반영하고, 겹치는 가이드는 1편으로 통합한다.
- 수정 파일: `functions/api/admin/operations/_ops.ts`, `src/content/posts/`(통합 대상)
- 우선순위: P2

## 6. 결론

MetaSpec의 현재 구조는 "편집 철학은 갖췄으나 집행이 갈라진 시스템"이다. 다음 단계는 규칙 추가가 아니라 ① 유출 자동 발행 조건 강화, ② 사실 검증·수리의 자기 인용 제거, ③ 형식 게이트를 근거 게이트로 교체, ④ 두 파이프라인의 상태 공유, 순서로 진행해야 한다. 세부 순서는 [IMPROVEMENT_ROADMAP.md](./IMPROVEMENT_ROADMAP.md)에 정리했다.
