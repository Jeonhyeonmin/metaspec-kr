/* 회귀 방지(2026-12-25): 작성 단계가 오래 걸리는데 화면에는
   "생성 중 (작성)"만 보여 AI 대기인지 확정 차단인지 알 수 없었다.
   원인은 게이트가 아니라 작성 예산을 헬륨 29초+폴백 16초로 쪼개
   둘 다 시간 초과하고 재시도·자동 복구가 반복된 것이다. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_TIME_BUDGETS, modelAttemptMs, isAutoRecoverableDraft } from "../functions/api/admin/_draft-state.js";

assert.equal(AGENT_TIME_BUDGETS.writing.initialMs, 80000);
assert.equal(modelAttemptMs(80000, true, "writing"), 80000, "헬륨이 전부");
assert.equal(modelAttemptMs(70000, false, "writing"), 70000, "빨리 실패하면 폴백이 남은 전부");
// 시간 초과 실패는 자동 복구로 되살아나지 않는다
assert.equal(isAutoRecoverableDraft(
  { draft_status: "failed", draft_error: "AI 응답 시간이 초과됐습니다", updated_at: new Date(Date.now() - 120000).toISOString() },
  { autoRecoveries: 0 }), false);

const runner = readFileSync(new URL("../functions/api/admin/agents/_runner.ts", import.meta.url), "utf8");
assert.ok(!runner.includes("models.slice(rotate)"), "재시도 모델 회전 제거 (헬륨 항상 첫 모델)");

const candidates = readFileSync(new URL("../functions/api/admin/candidates.ts", import.meta.url), "utf8");
assert.ok(candidates.includes("draftProgress"), "진행 요약 payload");
assert.ok(candidates.includes("c.draft_progress = draftProgress"), "목록에 진행 표시");
assert.ok(candidates.includes("retryCap"), "시간 초과 재시도 1회 상한");

const page = readFileSync(new URL("../src/pages/admin/candidates.astro", import.meta.url), "utf8");
assert.ok(page.includes("draftProgressText"), "화면 진행 문구");
assert.ok(page.includes("초 경과"), "경과 시간 표시");
assert.ok(page.includes("품질 게이트는 아직 실행되지 않았습니다"), "AI 대기 vs 확정 차단 구분");
assert.ok(page.includes("마지막 사유"), "재시도 사유 표시");
console.log("test_draft_progress ok");
