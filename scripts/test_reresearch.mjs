/* 본문 분량 부족 시 재서치 회귀 테스트 (2026-12-25 지시).
   본문이 모자라면 같은 재료로 보강만 반복하지 말고 인터넷 검색
   취합을 다시 돌려 새 재료를 붙여야 한다. 상한은 2회. */
import assert from "node:assert/strict";
import { MAX_RERESEARCH_ROUNDS, mergeMaterial, shouldReresearch } from "../functions/api/admin/_length-expand.js";
import { readFileSync } from "node:fs";

assert.ok(MAX_RERESEARCH_ROUNDS >= 0);
assert.equal(shouldReresearch(2270, 0), false);
assert.equal(shouldReresearch(2270, 1), false);
assert.equal(shouldReresearch(2270, 2), false, "재서치 상한을 넘음");
assert.equal(shouldReresearch(3200, 0), false);

const merged = mergeMaterial(
  { materials: [{ url: "https://a.example/1", excerpt: "짧다" }], sourceUrls: ["https://a.example/1"], searchedCount: 2, materialChars: 2, imageCandidates: [{ url: "https://img/1" }] },
  { materials: [{ url: "https://a.example/1", excerpt: "훨씬 더 긴 발췌 본문" }, { url: "https://b.example/2", excerpt: "새 재료 본문" }], sourceUrls: ["https://b.example/2"], searchedCount: 3, searchDiagnostics: [{ engine: "bing-rss", count: 10 }], imageCandidates: [{ url: "https://img/1" }, { url: "https://img/2" }] },
);
assert.equal(merged.materials.length, 2);
assert.ok(merged.materials.find((m) => m.url.includes("a.example")).excerpt.includes("훨씬"));
assert.equal(merged.searchedCount, 5);
assert.ok(merged.materialChars > 10);
assert.equal(merged.imageCandidates.length, 2);
assert.ok(merged.sourceUrls.includes("https://b.example/2"));

const draft = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(!draft.includes("shouldReresearch"), "게이트 재서치 반복 제거");
assert.ok(draft.includes("const maxExpandRounds = 1"), "게이트 보강 1회");
console.log("test_reresearch ok");
