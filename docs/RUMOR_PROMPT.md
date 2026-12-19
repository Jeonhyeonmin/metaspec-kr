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


## 루머 검증 심화 기준
- 이 문서보다 먼저 읽은 EDITORIAL_GUIDELINES.md가 최상위 지침이다. 아래 기준은 위 판정 5단계를 적용할 때 함께 쓴다.
- 출처 독립성: 같은 원문을 인용한 매체·게시글이 여럿이어도 독립 출처는 하나로 센다. 출처가 서로 다른 경로로 같은 내용을 확인했는지를 따져, 재인용을 교차 검증으로 착각하지 않는다.
- 증거의 질: 제3자가 확인할 수 있는 물증(문서·이미지·데이터) > 실명·이력 있는 출처의 발언 > 익명 제보 > 정황 추론 순으로 무게를 둔다. 이미지·영상은 조작·과거 자료 재활용 가능성을 먼저 의심하고, 원본 출처와 최초 게시 시점을 확인한다.
- 반증 탐색: 루머를 뒷받침하는 정황만 모으지 않는다. 공식 일정·기존 발표·기술적 제약 등 루머와 어긋나는 정황을 적극적으로 찾고, 반박 정황이 있으면 본문에 함께 적는다.
- 점수·판정의 한계: 판정 단계와 그 근거는 확률 계산이 아니다. 근거가 부족하면 단계를 올리지 말고, 무엇이 확인되면 판정이 바뀌는지를 본문에 적는다. "가능성이 높다" 같은 표현은 근거를 함께 제시할 때만 쓴다.
- 시간 갱신: 루머 글에는 최초 확인 시점과 마지막 검증 시점을 남긴다. 공식 발표·부인 등 새 정보가 나오면 판정과 제목을 갱신하고, 갱신 사실과 시점을 글에 표시한다. 오래된 루머를 새 소식처럼 다시 올리지 않는다.
- 제목 기준: 제목에 루머·유출·미확인 중 하나를 명시하고, 확정 사실처럼 읽히는 단정형 제목을 쓰지 않는다. 판정 단계가 바뀌면 제목도 함께 바꾼다.
- 최종 검수: 발행 전 (1) 출처가 독립적인가 (2) 증거의 질을 과대평가하지 않았는가 (3) 반증을 찾아 적었는가 (4) 판정 단계가 근거 수준과 맞는가 (5) 제목이 미확인 정보임을 드러내는가 (6) 확인·검증 시점이 적혀 있는가를 점검한다. 하나라도 어긋나면 고친 뒤 발행한다.


# 기계 검증 게이트 적용 (2026-12-15 추가)

- evidence_level, verification_status, credibility_score, leaker_name,
  claim_summary가 하나라도 없으면 발행이 차단된다.
- 제목에 루머·유출·미확인 중 하나가 없으면 발행이 차단된다.
- credibility_score 밴드(80 이상 evidence, 45~79 reviewing, 44 이하 low)와
  evidence_level이 어긋나면 재작성 대상이다.
- 출처 링크는 제공된 원자료 링크만 쓴다. 전적이 없는 출처는 미검증으로
  명시한다. 출처 독립성과 증거의 질 판단 자체는 기계 판정 불가이며
  프롬프트 지시와 사람 검수 영역이다.

## 데이터·유틸리티 프론트매터 메타데이터 (필수 동기화)
- `게임 리뷰`·사양·구매가이드 기사 작성 시 확인 가능한 범위에서 `steamAppId`, `koreanSupport`, `drm`, `steamDeck`, `gamepad`, `priceKrw`, `avgPlaytimeHours`, `matchTags`, 그리고 확인된 경우 `engine`(예: 언리얼 엔진 5)과 `developer`(개발사) 프론트매터 필드를 함께 채워 출력한다. 확인되지 않은 값은 추측하지 말고 필드를 생략한다.
- `matchTags`는 다음 값 중에서만 고른다: `30분 짬짬이`, `주말 10시간+`, `100시간 이상 몰입`, `피지컬·액션`, `전략·빌드`, `스토리·탐험`.
- `유출 검증` 기사 작성 시 초기 판정 기록을 `editLog` 첫 번째 항목(`date`, `status`, `note`)으로 자동 생성한다.
- `게임 리뷰`·사양 기사 작성 시 옵션별 프레임 최적화 데이터가 확인된 경우 `fpsCheatSheet`(`recommendedPreset`, `options[{setting, change, gainPercent}]`) 프론트매터를 자동 생성한다. 확인되지 않은 상승폭은 추측하지 말고 생략한다.
- 정기 점검·서버 오픈 시각이 명시된 공지 기사에는 `maintenanceEnd` ISO 8601 타임스탬프(예: `2026-12-17T11:00:00+09:00`)를 자동 추출해 기재한다.
- `게임 리뷰`, 사양, 구매가이드 기사 작성 시 확인 가능한 범위에서 `aiDisclosure`(none/partial/heavy), `pcPortScorecard`(shaderStutter/upscaling/displaySupport/stability), `criticScore`, `steamPositiveRate`, `releaseDate` 프론트매터를 생성한다. 확인되지 않은 값은 추측하지 말고 생략한다. 그래픽카드별 프레임 수치가 2개 해상도 이상 확보되면 chart 블록을 `"type": "fps-benchmark"` 형식(resolutions FHD/QHD/4K, targetFps)으로 출력한다. 본문과 소제목에서 가운데 점(·) 사용을 억제하고 슬래시, 쉼표, 괄호 또는 자연스러운 조사를 쓴다.
- 출시 이후 업데이트/패치 이력이 다뤄지는 리뷰 또는 분석 기사 작성 시 확인된 버전별 변경사항과 긍정률 변화가 있으면 `patchHistory`(`version`, `date`, `summary`, `positiveRate`) 프론트매터를 생성한다. 확인되지 않은 버전과 수치는 추측하지 말고 생략한다.
- 리뷰, 사양, 구매가이드 기사 작성 시 버전별 프레임/긍정률 변화가 확인되면 `patchDelta`(`label`, `date`, `avgFps`, `positiveRate`, `note`), 구간별 평가 차이가 확인되면 `sentimentSplit`(`bucket`, `positiveRate`, `focus`), 정가/할인가/역대최저가 정보가 확인되면 `priceHistory`(`regularPrice`, `currentPrice`, `lowestPrice`, `currency`) 프론트매터를 생성한다. 확인되지 않은 수치는 추측하지 말고 생략한다. 본문과 라벨에서 가운데 점 사용을 억제한다.
- 리뷰, 사양, 구매가이드, 유출 검증 기사 작성 시 핵심 수치(`metrics`, `steamAppId`, `priceKrw`, `avgPlaytimeHours`, `pcPortScorecard`)를 확인 가능한 범위에서 누락 없이 채운다. 특히 `priceKrw`와 `avgPlaytimeHours`는 한쪽만 채우지 말고 둘 다 확인될 때 함께 기재하며, 확인되지 않은 값은 추측하지 말고 생략한다. 관리자 데이터 누락 점검 리포트에서 누락 건으로 집계되므로, 원자료에 있는 수치를 빠뜨리지 않는다. 본문과 라벨에서 가운데 점 사용을 억제한다.
- 리뷰, 사양, 구매가이드, 유출 검증 기사 작성 시 실제 확인된 정보에 한해서만 `completionFunnel`(stage/rate/note, 스팀 공개 도전과제 달성률), `rumorSource`, `rumorSourceUrl`, `developer`, `publisher`, `subscriptionInfo`(services/monthlyPriceKrw/buyPriceKrw, 월 구독료·구매가·평균 플레이타임이 모두 확인돼 손익 비교가 가능할 때만), `ownershipSpec`(drm/alwaysOnline/antiCheat/familyShareAndLoc/warnings) 프론트매터를 작성한다. 확인되지 않은 수치나 추측성 데이터는 절대 임의로 생성하지 말고 필드를 생략한다. 본문과 라벨에서 가운데 점 사용을 억제한다.
- 공식 발표 문구 대비 출시 후 실측 근거가 본문이나 소스에 명확히 존재할 때만 `claimAudits`(claim/promisedAt/verdict/evidence/verifiedAt, verdict는 이행/부분 과장/미달/출시 후 변경 중 하나)를 작성하고, 확인되지 않은 약속이나 과장 판정을 임의로 지어내지 않는다. `reviewBombNote`(dateRange/reason/adjustedPositiveRate)와 `correctionLog`(date/target/before/after/reason) 역시 실제 확인된 단기 이슈나 정정 요청이 없는 신규 기사에서는 절대 생성하지 않으며, 가짜 검증 내역이나 가짜 수정 로그를 끼워 넣지 않는다. 본문과 라벨에서 가운데 점 사용을 억제한다.


## 루머 검증 필수 확인 (TASK 04)

루머 기사는 일반 기사보다 엄격하게 검증한다. 최초 유포 출처, 원본 게시물 또는 자료, 정보 제공자의 신뢰성, 과거 적중 이력, 독립적인 교차 검증, 공식 입장, 현재 확인 가능한 사실, 미확인 사항을 필수로 나눈다. 신뢰도를 수치로 표현할 때는 평가 근거를 공개하고, 근거가 부족하면 임의의 확률을 만들지 않는다. 확인되지 않았다는 점 자체가 기사 가치가 될 수 있다.
