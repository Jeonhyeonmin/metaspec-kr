/* 본문 분량 부족 시 재서치 회귀 테스트 (2026-12-25 지시).
   본문이 모자라면 같은 재료로 보강만 반복하지 말고 인터넷 검색
   취합을 다시 돌려 새 재료를 붙여야 한다. 상한은 2회. */
import assert from "node:assert/strict";
import { MAX_RERESEARCH_ROUNDS, mergeMaterial, shouldReresearch } from "../functions/api/admin/_length-expand.js";
import { readFileSync } from "node:fs";

assert.equal(MAX_RERESEARCH_ROUNDS, 2);
assert.equal(shouldReresearch(2270, 0), true);
assert.equal(shouldReresearch(2270, 1), true);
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
assert.ok(draft.includes('stage === "reresearch"'), "재서치 단계가 없음");
assert.ok(draft.includes("gatherMaterial(db, candidate)"), "재서치가 검색 취합을 다시 돌리지 않음");
assert.ok(draft.includes("mergeMaterial(state.material, fresh)"), "새 재료를 기존 재료에 붙이지 않음");
assert.ok(draft.includes('state.stage = "expand"'), "재서치 뒤 보강으로 이어지지 않음");
assert.ok(draft.includes("shortBlocker && shouldReresearch"), "게이트 분량 차단에서 재서치로 가지 않음");
assert.ok(draft.includes("재서치 ${Number(state.reresearchRounds"), "보류 문구에 실제 재서치 수치가 없음");
const labels = readFileSync(new URL("../functions/api/admin/_draft-state.js", import.meta.url), "utf8");
assert.ok(labels.includes('reresearch: "재서치"'), "재서치 단계 라벨이 없음");
console.log("test_reresearch ok");
