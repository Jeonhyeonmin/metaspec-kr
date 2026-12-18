import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 같은 주제(스팀 겨울 할인)가 표현만 바꿔 연속 후보로 뽑히던 문제 회귀 테스트. */
const out = mkdtempSync(join(tmpdir(), "metaspec-topic-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/operations/_ops.ts", "--format", "esm", "--file", join(out, "ops.mjs")], { stdio: "ignore" });
const { isSameTopic, collectCandidates } = await import(join(out, "ops.mjs"));

assert.ok(isSameTopic("The Steam Winter Sale returns for 2026", "Steam Winter Sale 2026 is live - here's our picks for under £10"), "표현이 달라도 같은 겨울 할인 주제");
assert.ok(isSameTopic("Steam 겨울 할인 2026년 행사 개최", "Steam Winter Sale 2026 is live"), "한글 제목과도 같은 주제");
assert.ok(!isSameTopic("Steam Winter Sale 2026 is live", "Steam Deck update improves battery life"), "스팀만 겹치면 다른 주제");
assert.ok(!isSameTopic("Nintendo Switch 2 sells 10 million units", "PlayStation 5 price cut announced"), "다른 주제는 통과");

/* 이미 겨울 할인 후보가 있는데 피드에 겨울 할인 변형이 여러 매체로
   들어와도, 다음 수집은 다른 주제를 골라야 한다. */
const existing = [
  { id: 10, source_id: 1, title: "The Steam Winter Sale returns for 2026", title_ko: "Steam 겨울 할인 2026년 행사 개최", status: "published", canonical_url: "https://www.pcgamer.com/steam-winter-sale", content_hash: "h10" },
];
let inserted = null;
const sources = [
  { id: 1, name: "PC Gamer", domain: "pcgamer.com", feed_url: "https://www.pcgamer.com/rss/", reliability_score: 0.85, is_active: 1 },
  { id: 2, name: "Polygon", domain: "polygon.com", feed_url: "https://www.polygon.com/rss/index.xml", reliability_score: 0.8, is_active: 1 },
  { id: 3, name: "Eurogamer", domain: "eurogamer.net", feed_url: "https://www.eurogamer.net/feed", reliability_score: 0.85, is_active: 1 },
];
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("COUNT(*)") && sql.includes("ops_runs")) return { count: 0 };
        return null;
      },
      async all() {
        if (sql.includes("FROM sources WHERE is_active")) return { results: sources };
        if (sql.includes("FROM sources")) return { results: sources };
        if (sql.includes("FROM article_candidates")) return { results: existing };
        return { results: [] };
      },
      async run() {
        if (sql.includes("INSERT INTO article_candidates")) { inserted = this.args; return { meta: { changes: 1, last_row_id: 11 } }; }
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};
const feed = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([t, u, d]) => `<item><title>${t}</title><link>${u}</link><description>${d}</description><pubDate>${new Date().toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  const text = u.includes("pcgamer")
    ? feed([["Steam Winter Sale 2026 is live - here's our picks for under £10", "https://www.pcgamer.com/steam-winter-sale-picks", "Steam winter sale discount price deals for 2026 games."]])
    : u.includes("polygon")
      ? feed([["The best Steam Winter Sale deals to grab right now", "https://www.polygon.com/steam-winter-sale-deals", "Steam winter sale discount deals."]])
      : feed([["Nintendo Switch 2 sells 10 million units in first year", "https://www.eurogamer.net/switch-2-sales", "Nintendo confirms Switch 2 sold 10 million units, revenue record."]]);
  return { ok: true, status: 200, text: async () => text };
};
const result = await collectCandidates(db, "test", true);
assert.equal(result.collected, 1, "후보 1건 수집");
assert.ok(result.topicDuplicates >= 2, "겨울 할인 변형은 주제 중복으로 차단: " + JSON.stringify(result));
assert.ok(result.selected && /Nintendo Switch 2/.test(result.selected.title), "다른 주제가 뽑혀야 한다: " + JSON.stringify(result.selected));
assert.ok(inserted && /Nintendo/.test(inserted[1]), "저장된 후보도 다른 주제");
console.log("test_topic_dedupe ok:", result.selected.title, "| topicDuplicates", result.topicDuplicates);
