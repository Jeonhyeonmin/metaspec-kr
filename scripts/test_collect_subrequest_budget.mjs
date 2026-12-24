import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 수집 한 실행이 Cloudflare 하위 요청 한도(무료 50건)를 넘지 않는지
   검증한다. 피드 21곳 + 스팀 실측 + 공개 데이터가 겹쳐도 외부 조회는
   예산(30건) 안에 있어야 하고, 한글 번역은 수집과 같은 실행에서
   하지 않아야 한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-budget-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/operations/_ops.ts", "--format", "esm", "--file", join(out, "ops.mjs")], { stdio: "ignore" });
const { collectCandidates, COLLECT_FETCH_BUDGET } = await import(join(out, "ops.mjs"));

const sources = Array.from({ length: 21 }, (_, i) => ({
  id: i + 1, name: "Feed" + i, domain: "feed" + i + ".example",
  feed_url: "https://feed" + i + ".example/feed", reliability_score: 0.8, is_active: 1,
}));
const db = {
  prepare(sql) {
    return {
      bind() { return this; },
      async first() { return sql.includes("COUNT(*)") ? { count: 0 } : null; },
      async all() {
        if (sql.includes("FROM sources")) return { results: sources };
        return { results: [] };
      },
      async run() { return { meta: { changes: 1, last_row_id: 7 } }; },
    };
  },
  async batch(statements) { return statements.map(() => ({ meta: { changes: 1 } })); },
};
let fetchCount = 0;
const feed = (i) => `<?xml version="1.0"?><rss><channel><item><title>Game ${i} sells ${i + 2} million copies, concurrent players record</title><link>https://feed${i}.example/a${i}</link><description>sales record million players revenue chart</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
globalThis.fetch = async (url) => {
  fetchCount += 1;
  const u = String(url);
  if (u.includes("featuredcategories")) {
    return { ok: true, status: 200, json: async () => ({ top_sellers: { items: Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, name: "Steam Game " + i, final_price: 2000000, discount_percent: 50 })) }, new_releases: { items: [] }, specials: { items: [] } }) };
  }
  if (u.includes("appreviews")) return { ok: true, status: 200, json: async () => ({ query_summary: { total_reviews: 5000, total_positive: 4500 } }) };
  if (u.includes("GetNumberOfCurrentPlayers")) return { ok: true, status: 200, json: async () => ({ response: { player_count: 20000 } }) };
  const m = u.match(/feed(\d+)\.example/);
  if (m) return { ok: true, status: 200, text: async () => feed(Number(m[1])) };
  return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
};
const result = await collectCandidates(db, "test", true, { feedTimeoutMs: 1000 });
assert.equal(result.collected, 1, "후보 1건 수집: " + JSON.stringify(result.selected));
assert.ok(fetchCount <= COLLECT_FETCH_BUDGET, `외부 조회 ${fetchCount}건이 예산 ${COLLECT_FETCH_BUDGET}건을 넘음`);
assert.equal(result.externalFetches, fetchCount, "실행 기록에 외부 조회 수 표시");

/* 한글 번역은 수집 실행에서 분리돼 별도 실행으로 자동 복구돼야 한다. */
const index = readFileSync("functions/api/admin/operations/index.ts", "utf8");
assert.ok(index.includes('action === "translate_pending"'), "번역 전용 실행 존재");
assert.ok(!index.includes("result.translation = await translateCandidates"), "수집 실행 안에서 번역하지 않음");
const i18n = readFileSync("functions/api/admin/_candidate-i18n.ts", "utf8");
assert.ok(i18n.includes("외부 요청 한도를 넘어"), "한도 초과 오류를 쉬운 한국어로 표시");
assert.ok(!i18n.includes("Gemini 호출 예외"), "영문 원문 오류를 그대로 보여주지 않음");
console.log("test_collect_subrequest_budget ok: external fetches", fetchCount, "/", COLLECT_FETCH_BUDGET);
