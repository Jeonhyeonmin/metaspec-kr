/* 기본 프롬프트 회귀 (2026-12-25): 보도 인용 분석·조사 AI 제거,
   우리 의견, 본문 3,000자 이상, 맞는 이미지, 없는 핵심 사실 금지. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const defs = read("functions/api/admin/agents/_definitions.ts");
assert.ok(defs.includes('AGENT_ORDER: AgentName[] = ["writing", "fact_check"]'), "작성·검증만");
assert.ok(defs.includes("의견·해석을 담아"), "우리 의견");
assert.ok(defs.includes("3,000자 이상"), "분량");
assert.ok(defs.includes("유명한 게임 웹진 기자"), "단순 프롬프트 고정");
assert.ok(!defs.includes("최대 6장까지 넣어라"), "이미지 장수 지시 없음");
assert.ok(defs.includes("없는 수치·날짜·가격·인용"), "핵심 사실 금지");
const draft = read("functions/api/admin/_draft-system.ts");
assert.ok(!draft.includes('runAgent(env, "research"'), "조사 AI 없음");
assert.ok(draft.includes('state.stage = "writing"'), "재료 뒤 바로 작성");
assert.ok(draft.includes("publishArticle(env, db, state.articleId, actor)"), "작성 후 바로 발행");
const ops = read("functions/api/admin/operations/_ops.ts");
assert.ok(ops.includes("보도 기반 의견"), "각도 의견");
assert.ok(!ops.includes("보도 차이를 대조"), "보도 대조 없음");
const fetchPy = read("scripts/fetch_and_parse.py");
assert.ok(fetchPy.includes("의견·해석을 담아"), "수집기 의견");
assert.ok(fetchPy.includes("교정 AI 호출은 제거했다"), "수집기 교정 호출 제거");
console.log("test_basic_prompt ok");
