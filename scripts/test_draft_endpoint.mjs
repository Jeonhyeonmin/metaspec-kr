import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* Pages Functions TS를 번들링해 실제 핸들러를 그대로 실행한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-draft-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/candidates.ts", "--format", "esm", "--file", join(out, "candidates.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_lib.ts", "--format", "esm", "--file", join(out, "lib.mjs")], { stdio: "ignore" });
const { onRequestPost, onRequestGet } = await import(join(out, "candidates.mjs"));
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
        if (sql.includes("draft_started_at IS NOT NULL")) return { results: candidate.draft_started_at && !candidate.draft_error ? [candidate] : [] };
        if (sql.includes("LEFT JOIN sources")) return { results: [{ ...candidate, source_name: "테스트", article_id: null }] };
        return { results: [] };
      },
      async run() {
        const args = this.args || [];
        updates.push({ sql, args });
        if (sql.includes("draft_status = 'generating'")) { candidate = { ...candidate, draft_status: "generating", draft_stage: args[0], draft_error: null, draft_started_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_heartbeat_at: new Date().toISOString().slice(0,19).replace("T"," "), draft_attempt_id: null, draft_state_json: args[1] }; }
        if (sql.includes("draft_attempt_id = ?") && sql.includes("draft_status = 'generating' AND")) { candidate = { ...candidate, draft_attempt_id: args[0] }; }
        if (sql.includes("draft_status = ?") && sql.includes("draft_stage = ?")) { candidate = { ...candidate, draft_status: args[0], draft_stage: args[1], draft_error: null, draft_attempt_id: null, draft_state_json: args[3] }; }
        if (sql.includes("draft_status = 'failed'") && sql.includes("draft_error = ?")) { candidate = { ...candidate, draft_status: "failed", draft_error: args[0], draft_heartbeat_at: null, draft_attempt_id: null, draft_state_json: args[1] ?? candidate.draft_state_json }; }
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

/* stale: heartbeat가 오래된 generating은 GET에서 failed로 정리된다 */
candidate = { ...candidate, draft_status: "generating", draft_error: null, draft_started_at: "2026-12-17 00:00:00", draft_heartbeat_at: "2026-12-17 00:01:00" };
res = await get();
assert.equal(res.status, 200);
assert.equal(candidate.draft_status, "failed", "stale generating reaped on GET");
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
assert.match(draftSystem, /body_too_short/, "short prose triggers expansion");
assert.match(draftSystem, /stage === "editing" \|\| stage === "expand" \? 2200/, "editing receives source material");
const candidatesApi = readFileSync("functions/api/admin/candidates.ts", "utf8");
assert.match(candidatesApi, /isDraftComplete/, "completion requires prose and claims");
assert.match(candidatesApi, /MIN_FACT_CHECK_CLAIMS/, "completion requires claims");
const runner = readFileSync("functions/api/admin/agents/_runner.ts", "utf8");
assert.doesNotMatch(runner, /UPDATE article_candidates SET status = "drafted"/, "writing alone does not mark candidate drafted");

/* 모델 회귀: 초안은 무료 최상위 Hydrogen 먼저, 번역·SNS는 경량 유지. */
assert.match(runner, /DRAFT_MODELS = \["gemini-4-hydrogen", "gemini-3.8-flash"/, "draft starts with hydrogen");
assert.match(runner, /env\.GEMINI_DRAFT_MODEL/, "draft model is configurable separately");
assert.match(runner, /thinkingLevel: deep \? "HIGH" : "MEDIUM"/, "gemini 4 uses thinking level");
assert.doesNotMatch(runner, /generationConfig: \{ temperature/, "no temperature sent to gemini 4");
const wrangler = readFileSync("wrangler.toml", "utf8");
assert.match(wrangler, /GEMINI_DRAFT_MODEL = "gemini-4-hydrogen"/);
assert.match(wrangler, /GEMINI_MODEL = "gemini-3.5-flash-lite"/, "light tasks keep lite model");
console.log("draft model tests ok");

/* GTA 6 회귀: 상류 오류 원문이 generic 문구로 사라지지 않고,
   사고 파트·400 설정 비호환·첫 모델 시간 독점을 견딘다. */
assert.match(runner, /includeThoughts: false/, "thought summaries off");
assert.match(runner, /filter\(\(part: any\) => !part\.thought\)/, "thought parts excluded from JSON");
assert.match(runner, /parseAiJson/, "json extraction tolerates fences/prose");
assert.match(runner, /response\.status === 400 && variant === 0/, "400 retries with simplified config");
assert.match(runner, /models\.length - modelIndex - 1/, "fallback time reserved");
assert.doesNotMatch(runner, /variant \? "\n/, "no literal newline inside string literal (syntax error broke deployment)");
assert.match(runner, /remaining \* 0\.38/, "fallback reserve is proportional, not 10s per model");
assert.match(runner, /HTTP \$\{response\.status\}/, "upstream status preserved");
assert.match(candidatesApi, /원인: /, "admin error shows cause, not generic only");
assert.match(draftSystem, /!state\.material/, "missing material recovers to material stage");
console.log("draft error recovery tests ok");
