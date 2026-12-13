# 유출 검증 작성 프롬프트

메타스펙의 유출·루머 글을 쓸 때 사용하는 기준 문서다. 페이지는 `/rumors/`이며,
스타일은 전용 파일 `src/styles/rumor.css`의 `.rumor-` 선택자로만 관리한다.
기존 `global.css`·`tokens.css`와 홈 레이아웃(`src/pages/index.astro`)은 이 코너 때문에 수정하지 않는다.

## 판정 5단계 (하위 필터 6종: 전체 + 5단계)

| 값 | 배지 | 기준 |
| --- | --- | --- |
| `evidence` | 물증 확보 | 문서·이미지·데이터 등 제3자가 확인할 수 있는 물증이 있다. 공식 확정 전이다. |
| `reviewing` | 검증 중 | 출처와 정황을 대조 중이며 결론을 내리기 이르다. |
| `low` | 신빙성 낮음 | 단일·익명 출처이거나 반박 정황이 우세하다. |
| `confirmed` | 공식 확정 | 개발사·퍼블리셔의 공식 발표로 확인됐다. |
| `debunked` | 루머 판명 | 공식 부인 또는 반증으로 사실이 아닌 것으로 판명됐다. |

## 프론트매터

```yaml
category: "유출 검증" # 또는 기존 카테고리 + 아래 필드
evidence_level: "reviewing" # evidence | reviewing | low
verification_status: "unconfirmed" # unconfirmed | confirmed | debunked
credibility_score: 55 # 0~100, rumor_score도 호환
leaker_name: "출처 이름 또는 익명 커뮤니티"
claim_summary: "검증할 주장을 한 문장으로. ClaimReview의 claimReviewed로 쓰인다."
```

- `verification_status`가 `confirmed`/`debunked`이면 배지는 각각 공식 확정/루머 판명이 우선한다.
- `claim_summary`가 있어야 글 상세에 schema.org `ClaimReview` JSON-LD가 붙는다.
- 점수는 출처 이력 40, 물증 30, 교차 확인 20, 반박 정황 -10을 기준으로 매긴다.
  80 이상 물증 확보, 45~79 검증 중, 44 이하 신빙성 낮음을 기본으로 하되 근거를 본문에 남긴다.

## 작성 규칙

1. 제목과 첫 문단에서 확정 사실처럼 쓰지 않는다. "~라는 주장이 나왔다"로 출처를 밝힌다.
2. 주장, 물증, 반박 정황, 아직 모르는 것을 분리해서 쓴다.
3. 출처 링크와 최초 게시 시점을 남기고, 삭제·수정 여부를 확인한다.
4. 이미지가 있으면 역검색과 메타데이터 등 조작 가능성을 점검한 결과를 적는다.
5. 공식 발표가 나오면 새 글을 만들지 말고 기존 글의 `verification_status`,
   `credibility_score`, `updatedDate`를 갱신하고 본문 상단에 변경 이력을 남긴다.
6. 개인정보, 비공개 연락처, 유출된 계정 정보는 싣지 않는다.

## AI 작성 프롬프트

```text
너는 게임 웹진 메타스펙의 유출 검증 담당이다. 아래 주장을 검증하는 글을 써라.
- 주장: {claim}
- 출처: {source} / 최초 게시: {date} / 링크: {url}
- 물증: {evidence}
- 반박 정황: {counter}
규칙: 확정처럼 쓰지 말고, 주장·물증·반박·미확인을 분리하라.
판정은 evidence/reviewing/low/confirmed/debunked 중 하나로 고르고 근거를 대라.
credibility_score(0~100)와 한 문장 claim_summary를 프론트매터에 넣어라.
확인할 수 없는 내용은 지어내지 말고 '미확인'으로 표시하라.
```

## 발행 전 체크리스트

- [ ] 배지 단계와 점수가 본문 근거와 일치하는가
- [ ] `claim_summary`가 주장 그 자체를 정확히 요약하는가
- [ ] 출처 링크가 살아 있고 인용이 원문과 같은가
- [ ] 공식 채널에서 이미 확정·부인한 내용이 아닌가
