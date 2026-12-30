import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_TIME_BUDGETS, DRAFT_STAGE_DEADLINE_MS, DRAFT_STALE_MS } from "../functions/api/admin/_draft-state.js";

/* 회귀 방지: 초기 호출 뒤 재작성 마감을 새로 시작하면 작성·편집
   한 단계가 화면 제한을 넘겨 시간 초과로 굳는다. 모든 에이전트의
   초기+재작성 합계가 단계 마감 안에 들어와야 한다. */
for (const [agent, budget] of Object.entries(AGENT_TIME_BUDGETS)) {
  assert.ok(budget.initialMs + budget.rewriteMs <= DRAFT_STAGE_DEADLINE_MS - 5000, agent + " 예산이 단계 마감을 넘음");
  assert.ok(budget.maxOutputTokens <= 16384, agent + " 출력 상한 과다");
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
assert.ok(page.includes("백그라운드 작업 등록 후에는 상태만 조회"), "화면은 등록 후 상태 조회");
/* 속도 회귀 방지: 순차 단계 예산 합계(보강 1회 포함)가 5분을 넘지 않는다. */
const sequentialMs = Object.values(AGENT_TIME_BUDGETS).reduce((sum, b) => sum + b.initialMs + b.rewriteMs, 0);
assert.ok(sequentialMs <= 600000, "순차 단계 예산 합계 과다: " + sequentialMs);
assert.ok(runner.includes('writing || deepHigh ? "HIGH"'), "글쓰기·편집 Helium 사고 수준 높음");
assert.ok(runner.includes('def.name === "writing" && model === "gemini-helium"'), "HIGH는 글쓰기 Helium에만");
assert.ok(runner.includes('const deepHigh = deep && model === "gemini-helium"'), "편집 HIGH도 Helium에만");
assert.ok(runner.includes("attemptModel"), "모델 시도 함수 분리");

/* 2026-12-25 기획·작성 시간 초과 회귀 방지.
   예산을 모델 5개에 쪼개면 어느 모델도 끝낼 시간을 받지 못한다. */
import { modelAttemptMs } from "../functions/api/admin/_draft-state.js";
assert.ok(modelAttemptMs(60000, true, "writing") >= 39000, "작성 첫 모델은 39초 이상");
assert.equal(modelAttemptMs(17500, false, "writing"), 17500, "폴백은 남은 시간 전부");
assert.ok(!AGENT_TIME_BUDGETS.planning, "기획 단계 예산 제거");
/* 백그라운드 실행: 동기 응답 제한에 맞추려고 헬륨을 끊지 않는다. */
assert.equal(AGENT_TIME_BUDGETS.writing.initialMs, 240000, "작성 예산 240초");
assert.equal(AGENT_TIME_BUDGETS.editing.initialMs, 240000, "편집 예산 240초");
assert.equal(modelAttemptMs(240000, true, "writing"), 240000, "헬륨은 남은 시간 전부 사용");
assert.ok(!runner.includes("Promise.any"), "헤지 경주 제거");
const candidatesApi = readFileSync(new URL("../functions/api/admin/candidates.ts", import.meta.url), "utf8");
assert.ok(candidatesApi.includes("/enqueue"), "관리자 요청은 백그라운드 작업 등록만");
assert.ok(!candidatesApi.includes("await advanceDraftStage(stageEnv"), "관리자 요청에서 단계 직접 실행 금지");
const operations = readFileSync(new URL("../functions/api/admin/operations/index.ts", import.meta.url), "utf8");
assert.ok(operations.includes("advance_draft_background"), "백그라운드 실행 본체");
assert.ok(operations.includes("application/x-ndjson"), "스트리밍 heartbeat 응답");
const definitions = readFileSync(new URL("../functions/api/admin/agents/_definitions.ts", import.meta.url), "utf8");
assert.ok(definitions.includes("const CORE"), "프롬프트는 최소 공통 규칙만");
assert.ok(!definitions.includes("MASTER_EDITORIAL"), "규칙 전문 주입 제거");
assert.ok(runner.includes('const deep = def.name === "editing"'), "편집은 thinking HIGH (Helium)");
assert.ok(runner.includes("aiVisibleInput"), "내부 수리 컨텍스트는 AI 입력에서 제외");
assert.ok(!system.includes("research_dossier"), "Dossier 중복 입력 제거");
assert.ok(system.includes("slimResearch(state.research)"), "조사 결과 중복 제거");
assert.ok(!system.includes("_basics_checklist"), "시스템 프롬프트와 겹치는 체크리스트 입력 제거");

console.log("draft timeout tests passed");
