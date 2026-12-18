/* 한국 독자 기준 현지화 회귀 테스트.
   스크린샷 재현: 후보 제목 "Steam Winter Sale 2026 시작 - 10파운드 이하
   추천작 모음"이 원화 기준으로 바뀌어야 한다. */
import assert from "node:assert";
import { hasForeignCurrency, krwBand, localizeForeignCurrency } from "../functions/api/admin/_localize.js";
import { repairDraftBasics } from "../functions/api/admin/_draft-repair.js";

assert.equal(krwBand(18500), "2만 원");
assert.equal(krwBand(14500), "1만 5천 원");
assert.equal(krwBand(4000), "5천 원");

assert.equal(
  localizeForeignCurrency("Steam Winter Sale 2026 시작 - 10파운드 이하 추천작 모음"),
  "Steam Winter Sale 2026 시작 - 2만 원 이하 추천작 모음",
);
assert.equal(localizeForeignCurrency("20달러 이하 게임"), "3만 원 이하 게임");
assert.equal(localizeForeignCurrency("under £10 picks"), "2만 원 이하 picks");
assert.equal(localizeForeignCurrency("$19.99 할인"), "3만 원 할인");
assert.equal(localizeForeignCurrency("15유로 미만"), "2만 5천 원 미만");
assert.ok(!hasForeignCurrency("2만 원 이하 추천작"));
assert.ok(hasForeignCurrency("10파운드 이하"));

/* 본문 thresholdsOnly: 문턱만 바꾸고 표 가격 수치는 남긴다. */
const body = "10파운드 이하 추천작이다.\n\n| 게임명 | 정가 (USD) |\n| --- | --- |\n| Spyro | $40.00 |";
const localizedBody = localizeForeignCurrency(body, { thresholdsOnly: true });
assert.ok(localizedBody.includes("2만 원 이하 추천작"));
assert.ok(localizedBody.includes("$40.00"), "표의 해외 가격 수치는 데이터로 유지");

/* 초안 수리: 제목·요약·본문 문턱이 원화 기준으로 저장된다. */
const repaired = repairDraftBasics({
  title: "Steam 겨울 할인 시작 10파운드 이하 추천작 모음 핵심 발표",
  summary: "10파운드 이하 추천작을 모았다. 한국 독자가 가격 구간별로 판단할 수 있게 할인율과 절약액을 표로 비교하고, 행사 기간과 종료 시점까지 함께 정리한 기사다.",
  category: "게임 소식",
  body_markdown: "## 핵심 사실\n\n10파운드 이하 추천작이 공개됐다. 행사 기간과 할인 폭을 확인해야 한다.\n\n## 왜 이슈인가\n\n저가 구간 게임은 구매 판단이 빠르다.\n\n## 독자 판단\n\n가격 구간을 보고 고르면 된다.\n\n이번 할인에서 살 게임이 있는가?",
}, {});
assert.ok(!hasForeignCurrency(repaired.title), "초안 제목에 해외 통화 기준이 남으면 안 됨: " + repaired.title);
assert.ok(repaired.title.includes("2만 원 이하"), repaired.title);
assert.ok(!/파운드/.test(repaired.summary), repaired.summary);
assert.ok(repaired.body_markdown.includes("2만 원 이하 추천작"), "본문 문턱 현지화");

console.log("test_localize 통과");
