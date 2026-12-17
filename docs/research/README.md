# 자체 데이터 연구

메타스펙이 직접 수집해 누적하는 데이터셋과 분석 파이프라인이다. 첫 데이터셋은 스팀 동시 접속자와 리뷰 긍정률 시계열이다.

## 구성

- `src/data/research/steam-history.json`: 스냅샷 누적 저장소. 데이터셋 메타데이터(source, collectionDate, methodology, dataVersion, limitations)와 스냅샷별 measurementPeriod를 포함한다.
- `src/utils/research-core.mjs`: 수집 스크립트와 사이트가 공유하는 코어. 스냅샷 정규화, 중복 방지 누적, 결측·이상치 플래그, 기간 변화 계산, 인과 단정 없는 사실 문장 생성을 담당한다.
- `scripts/fetch-steam-data.mjs`: 기존 스팀 수집 실행마다 스냅샷을 누적한다. 같은 값이면 추가하지 않고, 실패하면 기존 이력을 보존한다.
- `src/pages/research.astro`: 공개 연구 데이터 페이지. 최신 수치, 기간 변화, 전체/최근 긍정률 비교, 방법론과 한계, 결측·이상치 기록을 표시한다.
- `scripts/build-research-sample.mjs`: 누적 데이터로 샘플 분석 원고를 생성한다(미발행 검증용, `docs/research/SAMPLE_STEAM_ANALYSIS.md`).
- `docs/DATA_JOURNALISM_PROMPT.md`: 데이터 분석 기사 작성 규칙.

## 원칙

- 실제 접근 가능한 공개 API만 사용하고, 수집하지 않은 데이터를 만들지 않는다.
- 표본이 2회 미만이면 추세를 판단하지 않는다.
- 상관관계를 인과관계로 표현하지 않는다. 원인 분석은 별도 출처가 있을 때만 한다.
- 결측은 0이 아니라 결측으로 표시하고, 이상치는 삭제하지 않고 기록한다.

## 확장 순서

한 데이터셋을 완성한 뒤 확장한다. 다음 후보는 가격·할인 이력 누적, 언어권 리뷰 시계열, 도전과제 달성률 변화 순이다. 성능(FPS) 데이터는 실측 환경이 갖춰질 때만 다룬다.
