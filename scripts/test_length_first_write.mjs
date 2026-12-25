/* 회귀 방지(2026-12-25): 본문 822자 초안이 검수까지 갔다.
   차단이 아니라 작성 단계에서 처음부터 3,000자를 넘겨야 한다. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_TIME_BUDGETS } from "../functions/api/admin/_draft-state.js";
import { STAGE_MATERIAL_CAPS } from "../functions/api/admin/_length-expand.js";
import { repairDraftBasics } from "../functions/api/admin/_draft-repair.js";

const defs = readFileSync(new URL("../functions/api/admin/agents/_definitions.ts", import.meta.url), "utf8");
assert.ok(defs.includes("3,000자 이상(상한 없음)으로 처음부터 길게"), "기본 프롬프트 분량 지시");
assert.ok(defs.includes("의견·해석을 담아"), "우리 의견 지시");
assert.ok(defs.includes("완결 문장 2개"), "summary 완결 문장 지시");
assert.ok(AGENT_TIME_BUDGETS.writing.maxOutputTokens === 8192, "3,000자 글 출력 상한 8192");
assert.ok(AGENT_TIME_BUDGETS.writing.initialMs >= 92000, "작성 한 풀 92초 확보");
assert.ok(STAGE_MATERIAL_CAPS.writing.totalCap === 7000, "작성 재료 폭 7,000");
const runner = readFileSync(new URL("../functions/api/admin/agents/_runner.ts", import.meta.url), "utf8");
assert.ok(runner.includes("8192"), "Helium 작성 출력 상한 8192");
assert.ok(!runner.includes("Math.min(900"), "분량 부족분 벌점 상한 제거 (긴 쪽 선택)");
// description: 술어 없는 요약·제목만 있어도 완결 문장이 된다
const out = repairDraftBasics(
  { title: "카루이 진영 대규모 부패의 무기 예고", summary: "카루이 진영의 반격", sections: [{ heading: "핵심 사실", paragraphs: ["개발진은 이번 주 토요일 카루이 진영이 부패의 무기를 꺼내 들 것이라고 예고했다."] }], sources: [], tags: [] },
  { sourceUrls: [], imageCandidates: [], tags: [] });
assert.ok(/(했다|이다|예정이다)\.?$/.test(out.summary.trim()), "summary 완결 문장: " + out.summary);
assert.ok(defs.includes("검증은 핵심 주장만 엄격히"), "검증 프롬프트 핵심 주장만");
assert.ok(defs.includes("커뮤니티 반응은 반응으로 구분해 쓰면 그 자체로 문제 삼지 마라"), "커뮤니티 반응 자르지 않음");
assert.ok(!defs.includes("보도 차이를 대조하고"), "보도 대조 지시 없음");
const policy = JSON.parse(readFileSync(new URL("../src/data/editorial-policy.json", import.meta.url), "utf8"));
assert.equal(policy.body_chars.max, null, "본문 상한 없음");
console.log("test_length_first_write ok");
