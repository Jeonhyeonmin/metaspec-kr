/* 재료 상한·출력 스키마 축소 회귀 테스트 (2026-12-25).
   작성 입력 재료 14,000자 + 출력 스키마 5,069자가 글쓰기 집중을
   떨어뜨렸다. 사실·이미지·수치는 유지하고 총량만 줄인다. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STAGE_MATERIAL_CAPS, buildSourceMaterial } from "../functions/api/admin/_length-expand.js";

assert.deepEqual(STAGE_MATERIAL_CAPS.writing, { excerptLimit: 2200, totalCap: 14000 });
assert.deepEqual(STAGE_MATERIAL_CAPS.expand, { excerptLimit: 2200, totalCap: 14000 });
assert.deepEqual(STAGE_MATERIAL_CAPS.research, { excerptLimit: 2200, totalCap: 12000 });
assert.deepEqual(STAGE_MATERIAL_CAPS.fact_check, { excerptLimit: 1200, totalCap: 6000 });

// 상한을 줄여도 모든 출처(커뮤니티·백과 포함)가 최소 몫을 받는다
const mat = (kind, host) => ({ kind, host, url: `https://${host}/x`, title: host, excerpt: "가".repeat(3500) });
const materials = [mat("official", "a.com"), mat("news", "b.com"), mat("news", "c.com"),
  mat("reference", "en.wikipedia.org"), mat("community", "reddit.com")];
for (const stage of ["research", "writing", "expand", "editing", "fact_check"]) {
  const input = buildSourceMaterial(materials, stage);
  const total = input.reduce((s, m) => s + m.excerpt.length, 0);
  assert.equal(input.length, materials.length, `${stage}: 출처 탈락`);
  assert.ok(total <= STAGE_MATERIAL_CAPS[stage].totalCap, `${stage}: 상한 초과 ${total}`);
}

const def = readFileSync("functions/api/admin/agents/_definitions.ts", "utf8");
// 시스템이 아는 값은 AI 출력에서 뺀다
for (const gone of ["patchHistory", "steamReviewRadar", "pcPortScorecard", "score_breakdown",
  "publication_recommendation", "source_registry", "event_timeline", "registry_status"])
  assert.ok(!def.includes(gone), `스키마에 남은 중복 필드: ${gone}`);
assert.ok(def.includes("3,000~5,000자"), "분량 기준 유지");
assert.ok(def.includes("핵심 주장"), "핵심 주장 검증 유지");

const draft = readFileSync("functions/api/admin/_draft-system.ts", "utf8");
assert.ok(!draft.includes("research_dossier"), "dossier 중복 입력 제거");
assert.ok(!draft.includes("cross_sources:"), "교차 출처 중복 입력 제거");
assert.ok(draft.includes("slimDraft(state.draft)"), "보강 초안 본문 중복 제거");
assert.ok(draft.includes(".slice(0, 10)"), "이미지 후보 상한");

const collector = readFileSync("scripts/fetch_and_parse.py", "utf8");
assert.ok(collector.includes("article_text[:8000]"), "수집기 원문 재료 상한 8,000자");
assert.ok(collector.includes('review_data["reviews"][:10]'), "수집기 리뷰 재료 축소");
assert.ok(collector.includes('"gemini-helium"'), "헬륨 유지");
assert.ok(collector.includes('thinking_level="HIGH"'), "사고 높음 유지");

console.log("test_slim_material_schema ok");
