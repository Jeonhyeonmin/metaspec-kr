import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* 세션 만료 회귀: 밤에 로그인하고 아침에 수정 요청을 누르면
   401로 막혀 발행 차단 사유가 그대로 남았다. 슬라이딩 갱신과
   401 로그인 창, 데이터 기능 저장 실패 표면화를 검증한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-session-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/session.ts", "--format", "esm", "--file", join(out, "session.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_lib.ts", "--format", "esm", "--file", join(out, "lib.mjs")], { stdio: "ignore" });
const lib = await import(join(out, "lib.mjs"));
const sessionApi = await import(join(out, "session.mjs"));
const env = { ADMIN_PASSWORD: "test-password", ADMIN_EMAIL: "admin@example.com" };

const created = await lib.createSession(env, "admin@example.com", "admin");
const refreshed = await lib.refreshSession(env, created.session);
assert.equal(refreshed.session.jti, created.session.jti, "refresh keeps jti");
assert.equal(refreshed.csrfToken, created.csrfToken, "refresh keeps csrf token");
assert.ok(refreshed.session.exp >= created.session.exp, "refresh extends expiry");

/* 세션 조회(GET)가 새 쿠키를 내려줘 페이지 로드마다 만료가 밀린다. */
const req = new Request("https://metaspecdaily.com/api/admin/session", {
  headers: { cookie: lib.SESSION_COOKIE + "=" + created.token },
});
const res = await sessionApi.onRequestGet({ env, request: req });
assert.equal(res.status, 200, "session GET ok");
assert.ok((res.headers.get("set-cookie") || "").includes(lib.SESSION_COOKIE + "="), "session GET renews cookie");
const body = await res.json();
assert.equal(body.csrfToken, created.csrfToken, "renewed session keeps csrf");

/* 만료된 세션은 401이다. 화면이 이걸 받아 로그인 창을 띄운다. */
const expired = await lib.createSession(env, "admin@example.com", "admin");
const past = { ...expired.session, exp: Math.floor(Date.now() / 1000) - 10 };
const payload = Buffer.from(JSON.stringify(past)).toString("base64url");
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.ADMIN_PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))).toString("base64url");
const expiredReq = new Request("https://metaspecdaily.com/api/admin/session", {
  headers: { cookie: lib.SESSION_COOKIE + "=" + payload + "." + sig },
});
const expiredRes = await sessionApi.onRequestGet({ env, request: expiredReq });
assert.equal(expiredRes.status, 401, "expired session is 401");

/* 관리자 화면: 401이면 로그인 창, 열어 둔 화면은 주기 갱신. */
const layout = readFileSync("src/layouts/AdminLayout.astro", "utf8");
assert.ok(layout.includes("res.status === 401") && layout.includes("login-wrap"), "401 shows login");
assert.ok(layout.includes("세션이 만료됐습니다"), "expiry explained");
assert.ok(layout.includes("setInterval(refreshSession"), "periodic session refresh");

/* 데이터 기능: 독자 판단 질문이 있으면 투표·반응이 채워져
   data_poll 차단이 사라지고, 저장 실패는 조용히 삼켜지지 않는다. */
const { deriveDataFeatures, dataFeatureBlockers, saveArticleMetadata } =
  await import("../functions/api/admin/_data-features.js");
const draftBody = "## 독자 판단\n\n지금 사도 되는가?\n";
const derived = deriveDataFeatures({ draft: { body_markdown: draftBody } });
assert.ok(derived.poll && derived.reactions, "poll and reactions derived");
assert.ok(!dataFeatureBlockers(derived, { body_markdown: draftBody }).some((b) => b.code === "data_poll"),
  "no data_poll blocker after derive");
const failingDb = { prepare: () => ({ bind: () => ({ first: async () => { throw new Error("D1 down"); }, run: async () => { throw new Error("D1 down"); } }), all: async () => ({ results: [{ name: "metadata_json" }] }) }) };
await assert.rejects(() => saveArticleMetadata(failingDb, 1, derived), /D1 down/, "metadata save failure surfaces");

console.log("test_session ok");
