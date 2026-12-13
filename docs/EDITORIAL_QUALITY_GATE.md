# Editorial Quality Gate (5단계)

발행 전 사실·논리·편집 검증을 35점 체계로 코드 강제합니다. 평가는 결정적 규칙 기반이라 같은 입력에는 같은 결과가 나오며, 결과는 `quality_gate_results`와 `editorial_reviews`(reviewer_type=agent)에 기록됩니다.

## 점수 체계 (35점)

| 영역 | 배점 | 항목 |
| --- | --- | --- |
| 사실 검증 | 15 | 출처 수 5, 출처 신뢰도 4, 주장 검증 비율 6 (거짓 주장 -6, 논쟁 주장 -3) |
| 논리 검증 | 10 | 요약 2, 부제 1, 본문 길이 3, 제목 구조 2, 문단 구성 2 |
| 편집 검증 | 10 | 분류 2, 태그 2, 슬러그 1, 미완성 표시 없음 2, 제목 톤·길이 2, 작성자 1 |

## 결과와 발행 차단 규칙

| 결과 | 조건 | 발행 |
| --- | --- | --- |
| `publish_candidate` | 28점 이상, 차단·보류 사유 없음 | 가능 (승인 상태 + admin 필요) |
| `needs_revision` | 20-27점 또는 수정 사유 존재 | 차단 |
| `hold` | 출처 없음, 주장 검증 미실행, 논쟁 주장, 미확인 주장 과반, 또는 20점 미만 | 차단 |
| `rejected` | 15점 미만, 거짓 주장, 미완성 표시 잔존 | 차단 |

차단은 화면 표시만이 아니라 서버 코드로 강제됩니다. `POST /api/admin/articles/:id/transition`으로 `scheduled`/`published`로 이동할 때와 6단계 발행 파이프라인에서 최신 게이트 결과를 재검증합니다. 게이트 이후 기사가 수정되면 콘텐츠 해시가 달라져 발행이 차단되고 재실행이 필요합니다.

## API와 화면

- `POST /api/admin/quality-gate` `{ articleId }` — 게이트 실행 (editor+ + CSRF)
- `GET /api/admin/quality-gate?articleId=<id>` — 최신 결과와 이력 (reviewer+)
- `GET /api/admin/quality-gate?ids=1,2,3` — 목록용 최신 결과 일괄 조회
- 관리자 화면: Review 화면의 품질 게이트 패널(영역별 점수 바, 결과, 차단 사유)과 Articles 목록의 결과 배지(`outcome · 점수/35`)
