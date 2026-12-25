import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* Pages Functions TS를 번들링해 실제 핸들러를 그대로 실행한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-draft-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/candidates.ts", "--format", "esm", "--no-codeSplitting", "--file", join(out, "candidates.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_lib.ts", "--format", "esm", "--no-codeSplitting", "--file", join(out, "lib.mjs")], { stdio: "ignore" });
const { onRequestPost, onRequestGet, koreanDraftError } = await import(join(out, "candidates.mjs"));
const { createSession } = await import(join(out, "lib.mjs"));

/* 실제 D1 없이 엔드포인트의 상태 전이만 검증하는 가짜 DB.
   쿼리 문자열 패턴으로 응답하고 UPDATE 바인딩을 기록한다. */
const columns = ["id","title","url","summary","topic","category","status","priority","source_id","discovered_at","title_ko","summary_ko","analysis_angle","cross_source_count","cross_sources_json","draft_error","draft_started_at","draft_status","draft_stage","draft_heartbeat_at","draft_attempt_id","draft_state_json"];
let candidate = { id: 1, title: "Test Game Update", title_ko: "테스트 게임 업데이트", url: "https://example.com/news", summary: "요약", topic: null, category: "게임 소식", status: "reviewing", priority: 50, source_id: null, discovered_at: "2026-12-17 00:00:00", draft_status: null, draft_stage: null, draft_error: null, draft_started_at: null, draft_heartbeat_at: null, draft_attempt_id: null, draft_state_json: null };
const updates = [];
let article = null;
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("FROM article_candidates WHERE id")) return candidate;
        if (sql.includes("FROM articles WHERE candidate_id")) return article;
        if (sql.includes("COUNT(*)") && sql.includes("FROM claims")) return { count: 3 };
        if (sql.includes("COUNT(*)")) return { count: 1 };
        return null;
      },
      async all() {
        if (sql.includes("PRAGMA")) return { results: columns.map((name) => ({ name })) };
        if (sql.includes("draft_started_at IS NOT NULL")) return { results: (candidate.draft_started_at && !candidate.draft_error) || candidate.draft_status === "failed" ? [candidate] : [] };
        if (sql.includes("LEFT JOIN sources")) return { results: [{ ...candidate, source_name: "테스트", article_id: null }] };
        return { results: [] };
      },
      async run() {
        const args = this.args || [];
        updates.push({ sql, args });
        if (sql.includes("draft_status = 'generating'") && sql.includes("draft_started_at = CURRENT_TIMESTAMP")) { candidate = { ...candidate, draft_status: "generating", draft_stage: args[0], draft_error: null, draft_started_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_attempt_id: null, draft_state_json: args[1] }; }
        else if (sql.includes("draft_status = 'generating'") && sql.includes("draft_stage = ?")) { candidate = { ...candidate, draft_status: "generating", draft_stage: args[0], draft_error: null, draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_attempt_id: null, draft_state_json: args[1] }; }
        else if (sql.includes("draft_status = 'generating'") && sql.includes("draft_error = NULL")) { candidate = { ...candidate, draft_status: "generating", draft_error: null, draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_attempt_id: null, draft_state_json: args[0] }; }
        if (sql.includes("draft_attempt_id = ?") && sql.includes("draft_status = 'generating' AND")) { candidate = { ...candidate, draft_attempt_id: args[0] }; }
        if (sql.includes("draft_status = ?") && sql.includes("draft_stage = ?")) { candidate = { ...candidate, draft_status: args[0], draft_stage: args[1], draft_error: null, draft_attempt_id: null, draft_state_json: args[3] }; }
        if (sql.includes("draft_status = 'failed'") && sql.includes("draft_error = ?")) { const off = sql.includes("draft_stage = ?") ? 1 : 0; candidate = { ...candidate, draft_status: "failed", draft_stage: off ? args[0] : candidate.draft_stage, draft_error: args[off], draft_heartbeat_at: null, draft_attempt_id: null, draft_state_json: args[off + 1] ?? candidate.draft_state_json }; }
        if (sql.includes("draft_status = 'done'")) { candidate = { ...candidate, status: "drafted", draft_status: "done", draft_stage: "done", draft_error: null, draft_started_at: null, draft_heartbeat_at: null, draft_attempt_id: null }; }
        if (sql.includes("draft_status = NULL")) { candidate = { ...candidate, draft_status: null, draft_stage: null, draft_error: null, draft_started_at: null, draft_heartbeat_at: null, draft_attempt_id: null, draft_state_json: null }; }
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};
const env = { ADMIN_PASSWORD: "test-password", EDITORIAL_DB: db };
const { token, csrfToken } = await createSession(env, "admin@test", "admin");
const post = (body) => onRequestPost({ env, request: new Request("https://metaspecdaily.com/api/admin/candidates", { method: "POST", headers: { "content-type": "application/json", cookie: "metaspec_admin_session=" + token, "x-csrf-token": csrfToken, origin: "https://metaspecdaily.com" }, body: JSON.stringify(body) }) });
const get = () => onRequestGet({ env, request: new Request("https://metaspecdaily.com/api/admin/candidates?id=1", { headers: { cookie: "metaspec_admin_session=" + token } }) });

let res = await post({ action: "create_draft", candidateId: 1 });
assert.equal(res.status, 202, "create starts");
assert.equal(candidate.draft_status, "generating");
res = await post({ action: "advance_draft", candidateId: 1 });
assert.equal(res.status, 202, "material stage proceeds even without enough images");
res = await post({ action: "advance_draft", candidateId: 1 });
const body = await res.json();
assert.ok(res.status >= 400, "research stage fails without AI key: " + res.status);
assert.match(body.detail, /AI 키|이미지 후보/, "failure reason is shown");
assert.equal(candidate.draft_status, "failed", "failure rolls back to failed, not generating");
assert.ok(candidate.draft_error, "draft_error recorded");
assert.ok(candidate.draft_state_json, "stage state preserved for resume");

/* stale 자동 복구: heartbeat가 오래된 generating은 GET에서 failed로
   굳지 않고 claim만 해제돼 자동 재개 가능 상태로 돌아온다.
   사람이 초기화·다시 만들기를 누를 필요가 없다. */
candidate = { ...candidate, draft_status: "generating", draft_stage: "material", draft_error: null, draft_started_at: "2026-12-17 00:00:00", draft_heartbeat_at: "2026-12-17 00:01:00", draft_attempt_id: "dead-claim", draft_state_json: JSON.stringify({ stage: "material", round: 0 }) };
res = await get();
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, "generating", "stale generating auto-recovers instead of failing");
assert.equal(candidate.draft_error, null);
assert.equal(candidate.draft_attempt_id, null, "dead claim released");
assert.equal(JSON.parse(candidate.draft_state_json).staleRecoveries, 1);
/* 멈춘 상태에서도 advance가 같은 요청에서 이어서 실행된다. */
candidate = { ...candidate, draft_heartbeat_at: "2026-12-17 00:01:00", draft_attempt_id: "dead-claim" };
res = await post({ action: "advance_draft", candidateId: 1 });
assert.equal(res.status, 202, "stale draft advances without manual reset");
assert.equal(candidate.draft_stage, "research");
assert.equal(JSON.parse(candidate.draft_state_json).staleRecoveries, 0, "stage progress resets recovery count");
/* 같은 단계에서 반복해서 멈추면 상한을 넘긴 뒤에만 failed가 된다. */
candidate = { ...candidate, draft_status: "generating", draft_error: null, draft_started_at: "2026-12-17 00:00:00", draft_heartbeat_at: "2026-12-17 00:01:00", draft_state_json: JSON.stringify({ stage: "research", staleRecoveries: 3 }) };
res = await get();
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, "failed", "repeated stale eventually fails");
assert.match(candidate.draft_error, /시간 초과/);

res = await post({ action: "reset_draft", candidateId: 1 });
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, null);
assert.equal(candidate.draft_state_json, null);
/* 회귀: 초안 저장 후 응답이 502로 끊겨 draft_status가 generating/failed로
   남아도, 후보가 drafted이고 기사가 완성돼 있으면 실패로 표시하지 않고
   완료로 복구해 기사 id를 돌려준다. */
article = { id: 14, category: "게임 소식", tags_json: "[]", status: "in_review", body_markdown: "본문 문장이다. ".repeat(220) };
candidate = { ...candidate, status: "drafted", draft_status: "generating", draft_stage: "editing", draft_error: null, draft_started_at: "2026-12-17 00:00:00", draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," ") };
res = await post({ action: "advance_draft", candidateId: 1 });
assert.equal(res.status, 200, "saved draft recovers instead of 502");
assert.equal((await res.json()).articleId, 14);
assert.equal(candidate.draft_status, "done");
candidate = { ...candidate, draft_status: "failed", draft_error: "요청 실패 502" };
res = await post({ action: "create_draft", candidateId: 1 });
assert.equal(res.status, 200, "failed display state also recovers");
assert.equal((await res.json()).articleId, 14);
assert.equal(candidate.draft_error, null);

/* 화면도 5xx 뒤에는 저장 상태를 재확인하고서야 실패를 띄운다. */
const candidatesPage = readFileSync("src/pages/admin/candidates.astro", "utf8");
assert.match(candidatesPage, /recoverCompletedDraft/);
assert.match(candidatesPage, /err\.status >= 500/);
assert.match(candidatesPage, /c\.status === "drafted"/);
console.log("draft endpoint tests ok");


/* 분량·주장 회귀: 작성만 끝난 초안은 완료가 아니고, 분량 미달은
   별도 보강 단계로 이어지며, 편집 단계는 원문 재료를 받는다. */
const draftSystem = readFileSync("functions/api/admin/_draft-system.ts", "utf8");
assert.match(draftSystem, /stage === "expand"/, "expand stage exists");
assert.match(draftSystem, /gate\?\.outcome !== "publish_candidate"/, "gate failure triggers expansion");
assert.match(draftSystem, /buildSourceMaterial\(material\.materials/, "editing receives source material");
const candidatesApi = readFileSync("functions/api/admin/candidates.ts", "utf8");
assert.match(candidatesApi, /isDraftComplete/, "completion requires prose and claims");
assert.match(candidatesApi, /MIN_FACT_CHECK_CLAIMS/, "completion requires claims");
const runner = readFileSync("functions/api/admin/agents/_runner.ts", "utf8");
assert.doesNotMatch(runner, /UPDATE article_candidates SET status = "drafted"/, "writing alone does not mark candidate drafted");

/* 모델 회귀: 초안은 무료 후속 Helium 먼저, 번역·SNS는 경량 유지. */
assert.match(runner, /DRAFT_MODELS = \["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"\]/, "draft fallback chain matches docs and collector models");
assert.match(runner, /env\.GEMINI_DRAFT_MODEL/, "draft model is configurable separately");
assert.match(runner, /writing \|\| deepHigh \? "HIGH" : "LOW"/, "writing and editing on Helium use thinking HIGH");
assert.match(runner, /def\.name === "writing" && model === "gemini-helium"/, "thinking HIGH is scoped to writing on Helium");
assert.match(runner, /const deepHigh = deep && model === "gemini-helium"/, "editing HIGH is scoped to Helium");
assert.match(runner, /gemini-\(helium\|4\|3\\.\[6-9\]\)/, "Helium receives thinkingConfig, not temperature");
assert.doesNotMatch(runner, /generationConfig: \{ temperature/, "no temperature sent to gemini 4");
const wrangler = readFileSync("wrangler.toml", "utf8");
assert.match(wrangler, /GEMINI_DRAFT_MODEL = "gemini-helium"/);
assert.match(wrangler, /GEMINI_MODEL = "gemini-3.5-flash-lite"/, "light tasks keep lite model");
console.log("draft model tests ok");

/* GTA 6 회귀: 상류 오류 원문이 generic 문구로 사라지지 않고,
   사고 파트·400 설정 비호환·첫 모델 시간 독점을 견딘다. */
assert.match(runner, /includeThoughts: false/, "thought summaries off");
assert.match(runner, /filter\(\(part: any\) => !part\.thought\)/, "thought parts excluded from JSON");
assert.match(runner, /parseAiJson/, "json extraction tolerates fences/prose");
assert.match(runner, /response\.status === 400 && variant === 0/, "400 retries with simplified config");
assert.match(runner, /modelAttemptMs\(remaining, modelIndex === 0/, "first model gets most of budget, fallback gets remainder");
assert.doesNotMatch(runner, /variant \? "\n/, "no literal newline inside string literal (syntax error broke deployment)");
assert.doesNotMatch(runner, /remaining \* 0\.38/, "old per-model reserve slicing removed");
assert.match(runner, /HTTP \$\{response\.status\}/, "upstream status preserved");
assert.match(candidatesApi, /원인: /, "admin error shows cause, not generic only");
assert.match(draftSystem, /!state\.material/, "missing material recovers to material stage");
console.log("draft error recovery tests ok");

/* 자동 재시도 회귀: 일시 오류는 사람이 다시 누르지 않아도 같은
   단계를 자동으로 다시 실행하고, 재시도해도 결과가 같은 오류만
   즉시 실패로 남는다. */
const { isRetryableDraftError, draftRetryDelayMs, DRAFT_STAGE_MAX_RETRIES } = await import("../functions/api/admin/_draft-state.js");
assert.equal(DRAFT_STAGE_MAX_RETRIES, 3);
assert.ok(isRetryableDraftError(Object.assign(new Error("AI 사용량 한도"), { code: "ai_quota", status: 429 })), "quota retries");
assert.ok(isRetryableDraftError(Object.assign(new Error("AI 응답 시간이 초과됐습니다"), { code: "ai_unavailable", status: 502 })), "timeout retries");
assert.ok(isRetryableDraftError(Object.assign(new Error("AI 출력 형식이 올바르지 않습니다"), { code: "ai_bad_output", status: 502 })), "bad json retries");
assert.ok(isRetryableDraftError(new Error("fetch failed")), "network retries");
assert.ok(!isRetryableDraftError(Object.assign(new Error("GEMINI_API_KEY 환경변수가 설정되지 않았습니다"), { code: "ai_not_configured", status: 503 })), "missing key is terminal");
assert.ok(!isRetryableDraftError(Object.assign(new Error("기사 작성 보류: 재료 부족"), { code: "editorial_hold", status: 422 })), "editorial hold is terminal");
assert.ok(!isRetryableDraftError(Object.assign(new Error("사실 검증 주장을 저장하지 못했습니다"), { code: "fact_check_no_claims", status: 422 })), "no claims is terminal");
assert.ok(draftRetryDelayMs(Object.assign(new Error("quota"), { code: "ai_quota" }), 1) > draftRetryDelayMs(new Error("timeout"), 1), "quota waits longer");
/* 503 과부하 회귀: Flash-Lite high demand로 끝난 실패가 짧은 대기로
   재시도를 소진하지 않게 한도 초과와 같은 긴 대기를 쓴다. */
const overloaded = Object.assign(new Error("AI 모델 과부하로 실패했습니다. [gemini-3.5-flash-lite HTTP 503: This model is currently experiencing high demand]"), { code: "ai_overloaded", status: 503 });
assert.ok(isRetryableDraftError(overloaded), "overloaded retries");
assert.deepEqual([1, 2, 3].map((attempt) => draftRetryDelayMs(overloaded, attempt)), [5000, 10000, 20000], "overloaded waits like quota");
/* 연결 실패 회귀: fetch failed는 모델을 바꿔도 같은 주소라 짧은
   대기로 재시도를 소진하면 안 된다. */
const connFailed = Object.assign(new Error("AI 서비스 연결에 실패했습니다. [gemini-4-hydrogen: TypeError fetch failed]"), { code: "ai_unavailable", status: 502 });
assert.deepEqual([1, 2, 3].map((attempt) => draftRetryDelayMs(connFailed, attempt)), [5000, 10000, 20000], "connection failure waits like quota");
assert.match(runner, /ai_overloaded/, "runner classifies 503 as overloaded, not generic");
assert.match(candidatesApi, /AI 모델 과부하로 초안 생성에 실패/, "admin error names overload");
assert.match(candidatesApi, /retrying: true/, "server returns retrying instead of failing transient errors");
assert.match(candidatesApi, /isRetryableDraftError\(error\) && retriesUsed < DRAFT_STAGE_MAX_RETRIES/, "retry is bounded per stage");
assert.match(candidatesApi, /GEMINI_DRAFT_RETRY_ATTEMPT/, "retry passes attempt for model rotation");
assert.match(candidatesApi, /staleRecoveries/, "stale recovery is counted and bounded");
assert.match(runner, /GEMINI_DRAFT_RETRY_ATTEMPT/, "runner rotates model order on retry instead of dropping hydrogen");
assert.match(draftSystem, /state\.articleId && state\.draft\?\.body_markdown/, "writing retry does not duplicate article");
assert.match(candidatesPage, /driveDraft\(resumable\.id, false\)/, "page auto-resumes stuck drafts on load");
assert.match(candidatesPage, /d\.retrying/, "page waits and continues on retrying response");
assert.match(candidatesPage, /자동 재시도 중/, "page shows auto-retry state");
console.log("draft auto-retry tests ok");

/* 자동 재시도 엔드포인트 실동작: 모든 모델이 503 과부하를 주면
   advance는 failed가 아니라 retrying 202를 돌려주고, 폴백 체인
   전체를 거치며, 재시도마다 모델 순서가 회전하고 대기는
   15초·30초·60초로 길어진다. 3회 소진 뒤에만 failed로 남는다. */
article = null;
candidate = { ...candidate, status: "reviewing", draft_status: null, draft_stage: null, draft_error: null, draft_started_at: null, draft_heartbeat_at: null, draft_attempt_id: null, draft_state_json: null };
const realFetch = globalThis.fetch;
const geminiModels = [];
globalThis.fetch = async (url, opts) => {
  if (String(url).includes("generativelanguage.googleapis.com")) {
    geminiModels.push(decodeURIComponent(String(url).split("/models/")[1].split(":")[0]));
    return new Response(JSON.stringify({ error: { message: "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later." } }), { status: 503, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, opts);
};
env.GEMINI_API_KEY = "test-key";
try {
  res = await post({ action: "create_draft", candidateId: 1 });
  assert.equal(res.status, 202);
  res = await post({ action: "advance_draft", candidateId: 1 });
  assert.equal(res.status, 202, "material stage proceeds");
  assert.equal(candidate.draft_stage, "research");
  const chain = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  const rotated = (n) => [...chain.slice(n), ...chain.slice(0, n)];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = geminiModels.length;
    res = await post({ action: "advance_draft", candidateId: 1 });
    const retryBody = await res.json();
    assert.equal(res.status, 202, "overloaded failure returns retrying, not failed (attempt " + attempt + ")");
    assert.equal(retryBody.retrying, true);
    assert.equal(retryBody.attempt, attempt);
    assert.equal(retryBody.retryAfterMs, [5000, 10000, 20000][attempt - 1], "overload retry waits long enough to recover");
    assert.equal(candidate.draft_status, "generating", "candidate stays generating during auto-retry");
    assert.equal(candidate.draft_error, null);
    assert.deepEqual(geminiModels.slice(before), rotated(attempt - 1), "full fallback chain tried, order rotates on retry (attempt " + attempt + ")");
  }
  const beforeFinal = geminiModels.length;
  res = await post({ action: "advance_draft", candidateId: 1 });
  assert.ok(res.status >= 400, "retries exhausted eventually fails");
  assert.deepEqual(geminiModels.slice(beforeFinal), rotated(3), "final retry also rotates instead of dropping hydrogen");
  assert.equal(candidate.draft_status, "failed");
  assert.match(candidate.draft_error, /AI 모델 과부하/);
  assert.match(candidate.draft_error, /자동 재시도 3회/);
} finally {
  globalThis.fetch = realFetch;
  delete env.GEMINI_API_KEY;
}
console.log("draft auto-retry endpoint tests ok");

/* 연결 실패 원인 표시: fetch failed가 뭉뚱그린 문구로 사라지지 않고
   모델·원인 체인이 관리자 문구에 남는다. */
const connMsg = koreanDraftError(Object.assign(new Error("AI 서비스 연결에 실패했습니다. [gemini-4-hydrogen: TypeError fetch failed] (모델별 실패: gemini-4-hydrogen: TypeError fetch failed / gemini-3.8-flash: TypeError fetch failed)"), { code: "ai_unavailable", status: 502 }));
assert.match(connMsg, /gemini-4-hydrogen/, "connection error names the model");
assert.match(connMsg, /fetch failed/, "connection error keeps raw cause");
assert.match(runner, /causeChain/, "runner captures fetch cause chain");
assert.match(runner, /모델별 실패/, "runner aggregates per-model failures");
assert.match(candidatesPage, /data-draft-error/, "stale failure text is cleared when generation resumes");

/* failed 자동 복구: 재시도를 소진한 일시 오류도 쿨다운 뒤 GET만으로
   generating으로 돌아와 드라이버가 이어받는다. 사람이 다시 누르거나
   초기화하지 않아도 된다. */
candidate = { ...candidate, draft_status: "failed", draft_stage: "research", draft_error: "AI 서비스 연결에 실패해 초안 생성에 실패했습니다. 원인: [gemini-4-hydrogen: TypeError fetch failed] (자동 재시도 3회 후에도 실패했습니다.)", draft_state_json: JSON.stringify({ stage: "research", retryStage: "research", retryCount: 3 }), updated_at: "2026-12-17 00:00:00" };
res = await get();
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, "generating", "failed transient draft auto-recovers on list load");
assert.equal(candidate.draft_error, null);
assert.equal(JSON.parse(candidate.draft_state_json).autoRecoveries, 1);
assert.equal(JSON.parse(candidate.draft_state_json).retryCount, 0, "recovery round gets fresh stage retries");
/* 쿨다운 전에는 되살리지 않는다(즉시 재실패 루프 방지). */
candidate = { ...candidate, draft_status: "failed", draft_error: "AI 서비스 연결에 실패했습니다. 원인: fetch failed", draft_state_json: JSON.stringify({ stage: "research", autoRecoveries: 1 }), updated_at: new Date().toISOString().slice(0,19).replace("T"," ") };
res = await get();
assert.equal(candidate.draft_status, "failed", "cooldown prevents immediate recovery loop");
/* 자동 복구 상한을 넘기면 failed로 남는다(무한 재시도 금지). */
candidate = { ...candidate, draft_status: "failed", draft_state_json: JSON.stringify({ stage: "research", autoRecoveries: 2 }), updated_at: "2026-12-17 00:00:00" };
res = await get();
assert.equal(candidate.draft_status, "failed", "auto recovery is bounded");
console.log("draft auto-recovery tests ok");

/* 단계 나이 상한 회귀: 실패·복구가 맴돌아 같은 단계가 10분을 넘기면
   heartbeat가 살아 있어도 실패로 확정되고 단계명·마지막 원인이 남는다.
   자동 복구로 되살아나지 않으며, 사람이 다시 누르면 그 단계부터
   새 나이로 재개된다. */
const { DRAFT_STAGE_AGE_LIMIT_MS, ensureStageStart, stageAgeExceeded, stageAgeError, stampStageStart, isAutoRecoverableDraft } = await import("../functions/api/admin/_draft-state.js");
assert.equal(DRAFT_STAGE_AGE_LIMIT_MS, 600000);
const ageState = { stage: "planning", lastRetryError: "AI 응답 시간이 초과됐습니다. 원인: timeout" };
stampStageStart(ageState, 1000000);
assert.equal(ageState.stageStartedStage, "planning");
assert.ok(!stageAgeExceeded(ageState, 1000000 + 600000), "exactly at limit is not exceeded");
assert.ok(stageAgeExceeded(ageState, 1000000 + 600001), "over limit fails");
ensureStageStart(ageState, 2000000);
assert.equal(ageState.stageStartedAt, 1000000, "retry does not extend stage age");
ageState.stage = "writing";
ensureStageStart(ageState, 2000000);
assert.equal(ageState.stageStartedAt, 2000000, "new stage gets fresh age");
assert.match(stageAgeError({ stage: "planning", lastRetryError: "원인X" }), /기획 단계가 10분을 넘겨.*마지막 원인: 원인X/);
assert.ok(!isAutoRecoverableDraft({ draft_status: "failed", draft_error: "시간 초과", updated_at: "2026-12-17 00:00:00" }, { stage: "planning", stageTimedOut: true }), "age timeout is not auto-recovered");
assert.match(candidatesPage, /DRAFT_DRIVER_LIMIT_MS = 20 \* 60 \* 1000/, "driver has overall time limit");
assert.match(candidatesPage, /const claimBlocked/, "claim block is distinguished from progress");
assert.match(candidatesPage, /if \(!claimBlocked\) transientWaits = 0;/, "claim block does not reset transient waits");
assert.doesNotMatch(candidatesPage, /^\s+transientWaits = 0;$/m, "no unconditional transient reset");

article = null;
candidate = { ...candidate, status: "reviewing", draft_status: "generating", draft_stage: "planning", draft_error: null,
  draft_started_at: "2026-12-17 00:00:00", draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_attempt_id: null,
  draft_state_json: JSON.stringify({ stage: "planning", stageStartedStage: "planning", stageStartedAt: Date.now() - 11 * 60 * 1000, lastRetryError: "AI 응답 시간이 초과됐습니다. 원인: timeout" }) };
res = await get();
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, "failed", "stage over age limit fails even with fresh heartbeat");
assert.match(candidate.draft_error, /기획 단계가 10분을 넘겨/, "failure names the stage");
assert.match(candidate.draft_error, /마지막 원인: AI 응답 시간이 초과/, "failure keeps last cause");
assert.equal(JSON.parse(candidate.draft_state_json).stageTimedOut, true);
/* 자동 복구로 되살아나지 않는다. */
candidate = { ...candidate, updated_at: "2026-12-17 00:00:00" };
res = await get();
assert.equal(candidate.draft_status, "failed", "age timeout stays failed until human resumes");
/* 사람이 다시 누르면 같은 단계부터 새 나이로 재개된다. */
res = await post({ action: "create_draft", candidateId: 1 });
assert.equal(res.status, 202);
assert.equal(candidate.draft_status, "generating");
assert.equal(candidate.draft_stage, "planning", "human resume keeps the stage");
const resumedState = JSON.parse(candidate.draft_state_json);
assert.equal(resumedState.stageTimedOut, false);
assert.ok(Date.now() - resumedState.stageStartedAt < 60000, "human resume restarts stage age");
console.log("draft stage age limit tests ok");
