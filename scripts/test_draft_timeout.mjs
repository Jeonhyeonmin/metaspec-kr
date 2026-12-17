import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_TIME_BUDGETS, DRAFT_STAGE_DEADLINE_MS, DRAFT_STALE_MS } from "../functions/api/admin/_draft-state.js";

/* 회귀 방지: 초기 호출 뒤 재작성 마감을 새로 시작하면 작성·편집
   한 단계가 화면 제한을 넘겨 시간 초과로 굳는다. 모든 에이전트의
   초기+재작성 합계가 단계 마감 안에 들어와야 한다. */
for (const [agent, budget] of Object.entries(AGENT_TIME_BUDGETS)) {
  assert.ok(budget.initialMs + budget.rewriteMs <= DRAFT_STAGE_DEADLINE_MS - 5000, agent + " 예산이 단계 마감을 넘음");
  assert.ok(budget.maxOutputTokens <= 6144, agent + " 출력 상한 과다");
}
assert.ok(DRAFT_STALE_MS > DRAFT_STAGE_DEADLINE_MS, "stale 기준은 단계 마감보다 길어야 함");

const runner = readFileSync(new URL("../functions/api/admin/agents/_runner.ts", import.meta.url), "utf8");
assert.ok(!runner.includes("Date.now() + 150000"), "재작성 마감 재시작 금지");
assert.ok(!runner.includes("Date.now() + 120000"), "120초 단일 호출 금지");
assert.ok(runner.includes("stageStartedAt + budget.initialMs"), "초기 호출은 단계 예산 사용");

const system = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(system.includes("slimCandidate(candidate)"), "후보 원본 행 재귀 입력 금지");
assert.ok(system.includes("Promise.all(sourceUrls"), "출처 수집 병렬화");

const page = readFileSync(new URL("../src/pages/admin/candidates.astro", import.meta.url), "utf8");
assert.ok(page.includes("timeoutMs: 105000"), "화면 타임아웃은 단계 마감보다 조금 길게");
console.log("draft timeout tests passed");
