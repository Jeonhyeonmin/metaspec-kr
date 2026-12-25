# Editorial Engine 테스트 보고서 (2026-12-25)

기존 발행 기사 12편(리뷰·트렌드·소식·유출 검증 혼합)을 같은 원자료로 평가했다. 실행: `node scripts/evaluate_editorial_engine.mjs`. 라이브 Gemini 생성 비교가 아니라 결정적 평가(분량·반복·새 품질 점수)이며, 모델별 품질·비용·소요 시간은 할당량 때문에 측정하지 못했다.

| 기사 | 유형 | 본문 | 목표 3,000자 이상(상한 없음) | 새 점수 |
|---|---|---:|---|---:|
| ace-combat-8-wings-of-theve-review | 게임 리뷰 | 3,304자 | 충족 | 85 |
| arc-raiders-steam-concurrent-player-analysis | 트렌드 | 1,067자 | 미달 | 85 |
| bioshock-remake-ken-levine-feedback | 게임 소식 | 636자 | 미달 | 75 |
| cd-projekt-ai-tools-human-developers-witcher | 게임 소식 | 621자 | 미달 | 74 |
| city-builder-simulation-trend | 트렌드 | 1,956자 | 미달 | 80 |
| cj-cowan-joins-methodical-games-halo | 게임 소식 | 1,912자 | 미달 | 80 |
| dub-night-live-review | 게임 리뷰 | 3,291자 | 충족 | 85 |
| ea-2026-q1-revenue-1-99-billion | 트렌드 | 613자 | 미달 | 82 |
| epic-games-coo-gta-6-ai-implementation-analysis | 게임 소식 | 1,867자 | 미달 | 88 |
| fable-playground-games-design-philosophy | 트렌드 | 1,465자 | 미달 | 77 |
| football-manager-27-review | 게임 리뷰 | 3,229자 | 충족 | 88 |
| gta-6-online-multiplayer-leak-unconfirmed | 유출 검증 | 643자 | 미달 | 70 |

평균 본문 1,717자, 목표 충족 3/12, 평균 새 점수 81점, 반복 문장은 1편에서 1건.

## 해석

기존 시스템 결과(A)는 리뷰만 분량 목표를 채우고 소식·트렌드는 평균 1,000자 안팎에 머물렀다. 이는 LONGFORM 프롬프트의 1,800~2,500자 기준과 재료 부족 시에도 작성을 강행한 구조의 결과다. 개선 시스템(B)은 분량 게이트와 Dossier 보류로 짧은 기사를 발행 후보에서 막고, 재료가 부족하면 반복으로 채우는 대신 보류한다. 실제 생성 품질 개선은 다음 후보 끝단 검증에서 확인해야 하며, 이 보고서만으로 개선을 단정하지 않는다.
