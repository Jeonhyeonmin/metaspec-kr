import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ensureStageStart, stageAgeExceeded } from "../functions/api/admin/_draft-state.js";

/* 회귀 방지(2026-12-25 초안 10분 멈춤): 한 advance 요청에서 AI를
   여러 번 부르면 단계 예산이 쌓여 화면 제한(105초)과 claim
   만료(150초)를 넘기고, 저장되지 못한 단계가 처음부터 반복된다.
   단계 블록마다 runAgent 호출은 최대 1곳이어야 한다. */
const system = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
const stageBlocks = system.split(/if \(stage === "/).slice(1);
assert.ok(stageBlocks.length >= 6, "단계 블록을 찾지 못함");
for (const block of stageBlocks) {
  const stage = block.slice(0, block.indexOf('"'));
  const calls = (block.match(/runAgent\(env/g) || []).length;
  /* 조사 단계는 첫 조사와 재시도가 researchRetryPending 분기로
     갈려 한 advance에서는 한쪽만 실행된다. */
  const exclusiveRetry = stage === "research" && block.includes("if (state.researchRetryPending)");
  assert.ok(calls <= 1 || exclusiveRetry, stage + " 단계가 한 advance에서 AI를 " + calls + "번 부름");
}
assert.ok(!/for \(let (round|attempt) = 0;[^)]*\) \{[^}]*runAgent/.test(system), "보강 반복문이 한 요청에서 AI를 반복 호출함");
assert.ok(system.includes('state.expandReturn = "fact_check"'), "작성 뒤 보강은 별도 단계로 넘겨야 함");
assert.ok(system.includes("state.researchRetryPending = true"), "조사 재시도는 다음 advance로 넘겨야 함");
assert.ok(system.includes("state.writingExpandRounds < 3"), "작성 보강 라운드 상한 유지");

/* 같은 단계에 머무는 동안 단계 시작 시각을 초기화하면 10분
   상한이 연장돼 맴도는 단계를 못 끊는다. */
const candidates = readFileSync(new URL("../functions/api/admin/candidates.ts", import.meta.url), "utf8");
assert.ok(candidates.includes("if (next.stage !== stageBefore) stampStageStart(next)"), "같은 단계에서는 시작 시각 유지");
const autoRecovery = candidates.slice(candidates.indexOf("isAutoRecoverableDraft(row, state)"), candidates.indexOf("const stampBefore"));
assert.ok(!autoRecovery.includes("stampStageStart(state)"), "자동 복구가 단계 나이를 초기화하면 안 됨");

const state = { stage: "expand", stageStartedStage: "expand", stageStartedAt: 1000 };
ensureStageStart(state, 5000);
assert.equal(state.stageStartedAt, 1000, "같은 단계 ensureStageStart는 시각 유지");
assert.equal(stageAgeExceeded(state, 1000 + 600001), true, "10분 초과 판정");
assert.equal(stageAgeExceeded(state, 1000 + 599999), false, "10분 미만은 진행 허용");

console.log("draft single AI advance tests passed");
