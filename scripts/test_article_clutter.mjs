import assert from "node:assert";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const slug = read("src/pages/posts/[...slug].astro");
assert.ok(!slug.includes("SaleCycleWidget"), "할인 주기 예측은 기사에 붙지 않는다");
assert.equal((slug.match(/게시판 보기/g) || []).length, 1, "게시판 보기 버튼은 하나만 있다");
assert.ok(slug.includes("displayMetrics"), "화면 지표는 걸러서 최대 3개만 보인다");
assert.ok(slug.includes("reactionLabels"), "일반 반응은 숨긴다");

const { deriveDataFeatures, reconcileDataFeatures } = await import("../functions/api/admin/_data-features.js");
const derived = deriveDataFeatures({
  material: { steamData: { appId: 1, priceKrw: 10000, steamPositiveRate: 90 }, metrics: [{ label: "이용자 수", value: "4명" }] },
  draft: { body_markdown: "## 독자 판단\n\n구매하겠는가?\n\n| 항목 | 수치 |\n| --- | --- |\n| 출시일 | 2027년 3월 |" },
});
assert.equal(derived.metrics, undefined, "지표 자동 생성 없음");
assert.equal(derived.poll, undefined, "투표 자동 생성 없음");
assert.equal(derived.reactions, undefined, "반응 자동 생성 없음");
const reconciled = reconcileDataFeatures({ metrics: [{ label: "영화 편수", value: "25편" }] }, "영화는 25편이다.");
assert.equal(reconciled.metrics, undefined, "편수 지표는 버린다");

const { repairDraftBasics } = await import("../functions/api/admin/_draft-repair.js");
const repaired = repairDraftBasics(
  { title: "예시 기사 제목", category: "게임 소식", tags: ["예시", "게임", "소식"], body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 설명한다. ".repeat(30) },
  { metrics: [{ label: "출시일", value: "2027년 3월" }, { label: "이용자 수", value: "4명" }], sourceUrls: ["https://example.com/a"] },
);
assert.ok(!repaired.body_markdown.includes("## 지표 비교"), "지표만으로 표를 만들지 않는다");

const backrooms = read("src/content/posts/backrooms-savior-march-2027-release.md");
assert.ok(backrooms.includes('gameTitle: "Backrooms: Savior"'));
for (const bad of ["Benny's Backrooms", "GameName", "appId: 2562390", "priceKrw: 8250", "## 독자 판단", "후보 원문 기준", "metrics:", "reactions:", "poll:"]) {
  assert.ok(!backrooms.includes(bad), "Backrooms 기사에 남은 오염: " + bad);
}
console.log("test_article_clutter ok");
