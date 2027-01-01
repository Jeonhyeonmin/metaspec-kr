import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { aiUsageSummary, kstDayStartIso, quotaCooldownModels, recordAiUsage, recordVlmResult } from "../functions/api/admin/_ai-usage.js";

/* D1 prepare/bind/run/first/all 흉내. 실제 SQL 집계까지 검증한다. */
function wrapDb() {
  const raw = new DatabaseSync(":memory:");
  return {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...values) { params = values; return stmt; },
        async run() { raw.prepare(sql).run(...params); return { meta: { changes: 1 } }; },
        async first() { return raw.prepare(sql).get(...params) || null; },
        async all() { return { results: raw.prepare(sql).all(...params) }; },
      };
      return stmt;
    },
  };
}

const db = wrapDb();
await recordAiUsage(db, { stage: "writing", model: "gemini-helium", ok: true, httpStatus: 200, usage: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 } });
await recordAiUsage(db, { stage: "vlm_tagging", model: "gemini-helium", ok: false, httpStatus: 429, error: "RESOURCE_EXHAUSTED quota" });
await recordAiUsage(db, { stage: "candidate_translation", model: "gemini-3.5-flash-lite", ok: false, error: "fetch failed" });
/* 기록 실패가 본 작업을 막으면 안 된다. */
await recordAiUsage(null, { stage: "writing", ok: true });
await recordAiUsage({ prepare() { throw new Error("db down"); } }, { stage: "writing", ok: true });

const summary = await aiUsageSummary(db);
assert.equal(summary.today.calls, 3, "오늘 호출 수");
assert.equal(summary.today.succeeded, 1, "오늘 성공 수");
assert.equal(summary.today.failed, 2, "오늘 실패 수");
assert.equal(summary.today.quotaErrors, 1, "오늘 429 수");
assert.equal(summary.today.totalTokens, 150, "오늘 전체 토큰");
assert.equal(summary.last7Days.calls, 3, "최근 7일 호출 수");
assert.equal(summary.byModel.length, 2, "모델별 행 수");
assert.equal(summary.byStage.length, 3, "단계별 행 수");
assert.equal(summary.lastQuotaError.stage, "vlm_tagging", "마지막 429 단계");
assert.ok(summary.firstRecordedAt, "기록 시작 시점");
assert.equal(summary.pythonCollectorRecorded, false, "파이썬 기록 없음 표시");

/* 한국시간 자정 경계: UTC 15시는 KST 다음 날 0시다. */
assert.equal(kstDayStartIso(new Date("2026-12-31T15:30:00Z")), "2026-12-31T15:00:00.000Z");

/* 호출 경로가 전부 기록을 붙였는지 정적으로 확인한다. */
const runner = readFileSync(new URL("../functions/api/admin/agents/_runner.ts", import.meta.url), "utf8");
const i18n = readFileSync(new URL("../functions/api/admin/_candidate-i18n.ts", import.meta.url), "utf8");
const image = readFileSync(new URL("../functions/api/admin/_image-pipeline.js", import.meta.url), "utf8");
const ops = readFileSync(new URL("../functions/api/admin/operations/index.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/pages/admin/operations.astro", import.meta.url), "utf8");
const python = readFileSync(new URL("./fetch_and_parse.py", import.meta.url), "utf8");
assert.ok((runner.match(/recordAiUsage/g) || []).length >= 5, "작성·팩트체크 기록");
assert.ok(i18n.includes("candidate_translation"), "후보 번역 기록");
assert.ok(image.includes("vlm_tagging"), "VLM 기록");
assert.ok(ops.includes("aiUsageSummary") && ops.includes("record_ai_usage"), "운영 API 조회와 파이썬 입구");
assert.ok(page.includes("AI 사용량") && page.includes("남은 한도는 Google이 실제 값을 주지 않아"), "관리자 화면 섹션과 한계 표시");
assert.ok(python.includes("python_writing") && python.includes("python_vlm_tagging"), "파이썬 수집 기록");

await recordVlmResult(db, { topic: "Limbus Company", slug: "limbus-test", status: "success", model: "gemini-helium", selected: 8, downloaded: 8, passed: 6, dropped: 2, scenes: { combat: 3, environment: 3 } });
await recordVlmResult(db, { topic: "War Thunder", status: "fallback", selected: 8, downloaded: 8, passed: 8, scenes: { environment: 8 }, fallbackUsed: true, quota: true, error: "429 RESOURCE_EXHAUSTED" });
const summary2 = await aiUsageSummary(db);
assert.equal(summary2.vlmRecent.length, 2, "최근 VLM 기록 수");
assert.equal(summary2.vlmRecent[0].status, "fallback", "최근 VLM 폴백 표시");
assert.equal(summary2.vlmRecent[0].quota, true, "최근 VLM 429 표시");
assert.equal(summary2.vlmRecent[1].scenes.combat, 3, "장면 종류 분포");
assert.ok(page.includes("최근 이미지 태깅 (VLM)") && page.includes("pipelineVlmLog"), "관리자 화면 VLM 섹션");
assert.ok(python.includes("_record_vlm_result") && python.includes("vlm_log") && python.includes("vlmStatus"), "파이썬 VLM 기록과 기사 메타데이터");
assert.ok(ops.includes("record_vlm_result"), "서버 VLM 기록 입구");

const cooldown = await quotaCooldownModels(db);
assert.ok(cooldown.has("gemini-helium"), "최근 429 모델 쿨다운");
assert.ok(!cooldown.has("gemini-3.5-flash-lite"), "429 아닌 모델은 제외");
assert.ok(runner.includes("LIGHT_MODELS") && runner.includes("modelsForAgent"), "가벼운 작업 경량 모델 고정");
assert.ok(image.includes("gemini-3.5-flash-lite") && !image.includes('"gemini-helium", "gemini-3.8-flash"'), "VLM 경량 모델 고정");
assert.ok(python.includes("python_identify") && python.includes("python_fact_check") && python.includes("quota_cooldowns"), "자동 수집 단계별 기록과 쿨다운");

console.log("test_ai_usage 통과");
