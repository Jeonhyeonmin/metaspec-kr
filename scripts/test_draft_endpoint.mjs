import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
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
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("FROM article_candidates WHERE id")) return candidate;
        if (sql.includes("FROM articles WHERE candidate_id")) return null;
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
console.log("draft endpoint tests ok");

