import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 수집이 "외부 서비스 오류"로 죽고 기록이 실행 중으로 굳던 문제 회귀 테스트.
   느린 피드 하나가 전체를 붙잡지 않고, 멈춘 기록은 자동 정리돼야 한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-collect-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/operations/_ops.ts", "--format", "esm", "--file", join(out, "ops.mjs")], { stdio: "ignore" });
const { collectCandidates, fetchWithRetry } = await import(join(out, "ops.mjs"));

/* 시간 제한: 응답이 없는 피드는 timeout으로 끊긴다. */
const hanging = (url, init) => new Promise((_, reject) => {
  const keepAlive = setInterval(() => {}, 50);
  init.signal.addEventListener("abort", () => { clearInterval(keepAlive); reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })); });
});
const t0 = Date.now();
await assert.rejects(() => fetchWithRetry("https://slow.example/feed", 1, hanging, 200), /timeout/i);
assert.ok(Date.now() - t0 < 2000, "느린 피드는 시간 제한으로 끊겨야 한다");

const sources = [
  { id: 1, name: "Slow", domain: "slow.example", feed_url: "https://slow.example/feed", reliability_score: 0.8, is_active: 1 },
  { id: 2, name: "Fast", domain: "fast.example", feed_url: "https://fast.example/feed", reliability_score: 0.8, is_active: 1 },
  { id: 3, name: "Fast2", domain: "fast2.example", feed_url: "https://fast2.example/feed", reliability_score: 0.8, is_active: 1 },
];
const sqlSeen = [];
const db = {
  prepare(sql) {
    sqlSeen.push(sql);
    return {
      bind(...args) { this.args = args; return this; },
      async first() { return sql.includes("COUNT(*)") ? { count: 0 } : null; },
      async all() {
        if (sql.includes("FROM sources")) return { results: sources };
        if (sql.includes("FROM article_candidates")) return { results: [] };
        return { results: [] };
      },
      async run() { return { meta: { changes: 1, last_row_id: 7 } }; },
    };
  },
};
const feed = (title, url) => `<?xml version="1.0"?><rss><channel><item><title>${title}</title><link>${url}</link><description>sales record million players revenue</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("slow.example")) return hanging(u, init);
  const text = u.includes("fast2")
    ? feed("PlayStation 5 sells 90 million units worldwide", "https://fast2.example/ps5-sales")
    : feed("Nintendo Switch 2 sells 10 million units in first year", "https://fast.example/switch2-sales");
  return { ok: true, status: 200, text: async () => text };
};
const started = Date.now();
const result = await collectCandidates(db, "test", true, { feedTimeoutMs: 300 });
assert.ok(Date.now() - started < 5000, "느린 피드가 있어도 수집이 끝나야 한다");
assert.equal(result.collected, 1, "정상 피드에서 후보 1건 수집: " + JSON.stringify(result));
assert.equal(result.failures, 1, "느린 피드만 실패로 기록");
assert.ok(sqlSeen.some((sql) => sql.includes("status = \"failed\"") && sql.includes("-3 minutes")), "멈춘 실행 기록 자동 정리 쿼리 실행");
console.log("test_collect_resilience ok:", result.selected.title, "| failures", result.failures, "|", Date.now() - started, "ms");

/* 전체 마감: 느린 자체 데이터 조회가 마감을 넘기면 건너뛴다. */
const { withCollectDeadline, COLLECT_DEADLINE_MS } = await import(join(out, "ops.mjs"));
assert.equal(COLLECT_DEADLINE_MS, 45000, "수집 전체 마감 45초");
await assert.rejects(() => withCollectDeadline(new Promise(() => {}), 100, "느린 조회"), /마감 초과/);
assert.equal(await withCollectDeadline(Promise.resolve(3), 1000, "빠른 조회"), 3);
/* 화면 자동 복구와 실행 중 중복 방지가 코드에 있어야 한다. */
import { readFileSync } from "node:fs";
const opsPage = readFileSync("src/pages/admin/operations.astro", "utf8");
assert.ok(opsPage.includes("autoRecovered"), "시간 초과 시 자동 복구");
const opsSrc = readFileSync("functions/api/admin/operations/_ops.ts", "utf8");
assert.ok(opsSrc.includes("수집이 이미 진행 중입니다"), "실행 중 중복 수집 방지");
assert.ok(opsSrc.includes("Promise.all(ownDataJobs.map"), "자체 데이터 병렬 조회");
console.log("test_collect_deadline ok");
