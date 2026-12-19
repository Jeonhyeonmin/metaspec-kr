import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 수집 출처 시딩·교차 출처 보존·기사 기원 표기를 실제 코드로 검증한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-sources-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/operations/_ops.ts", "--format", "esm", "--file", join(out, "ops.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_candidate-i18n.ts", "--format", "esm", "--file", join(out, "i18n.mjs")], { stdio: "ignore" });
const { DEFAULT_FEED_SOURCES, ensureDefaultSources, collectCandidates } = await import(join(out, "ops.mjs"));
const { mergedCrossSources, normalizeCandidateAnalysisAngle } = await import(join(out, "i18n.mjs"));

assert.ok(DEFAULT_FEED_SOURCES.length >= 18, "기본 출처가 여러 매체로 넓어져야 한다");
const domains = new Set(DEFAULT_FEED_SOURCES.map((s) => s.domain));
assert.ok(domains.size === DEFAULT_FEED_SOURCES.length, "출처 도메인 중복 없음");
for (const expected of ["eurogamer.net", "ign.com", "polygon.com", "gamespot.com", "pcgamer.com", "gematsu.com", "blog.playstation.com", "news.xbox.com", "inven.co.kr", "thisisgame.com"]) {
  assert.ok(domains.has(expected), expected + " 출처 포함");
}

/* 가짜 DB: sources/article_candidates/ops_runs만 흉내 낸다. */
let sources = [{ id: 1, name: "Eurogamer", domain: "eurogamer.net", feed_url: "https://www.eurogamer.net/feed", canonical_url: "https://www.eurogamer.net/feed", reliability_score: 0.85, is_active: 1 }];
let nextSourceId = 2;
let insertedCandidate = null;
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("COUNT(*)") && sql.includes("ops_runs")) return { count: 0 };
        if (sql.includes("FROM ops_runs WHERE idempotency_key")) return null;
        return null;
      },
      async all() {
        if (sql.includes("FROM sources WHERE is_active")) return { results: sources.filter((s) => s.is_active && s.feed_url) };
        if (sql.includes("FROM sources")) return { results: sources };
        if (sql.includes("FROM article_candidates")) return { results: [] };
        return { results: [] };
      },
      async run() {
        const args = this.args || [];
        if (sql.includes("INSERT OR IGNORE INTO sources")) {
          sources.push({ id: nextSourceId++, name: args[0], domain: args[4], feed_url: args[5], canonical_url: args[3], reliability_score: args[8], is_active: 1 });
          return { meta: { changes: 1, last_row_id: nextSourceId - 1 } };
        }
        if (sql.includes("INSERT INTO article_candidates")) {
          insertedCandidate = { sql, args };
          return { meta: { changes: 1, last_row_id: 42 } };
        }
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};

const added = await ensureDefaultSources(db);
assert.equal(added, DEFAULT_FEED_SOURCES.length - 1, "기존 Eurogamer를 빼고 나머지만 추가");
assert.equal(await ensureDefaultSources(db), 0, "두 번째 시딩은 중복 추가 없음");

/* 같은 이슈를 세 매체가 다룬 피드로 수집하면 교차 출처가 후보에 남는다. */
const story = (host, path) => `<?xml version="1.0"?><rss><channel><item><title>Example Game sells 2 million copies in first week</title><link>https://${host}/${path}</link><description>Example Game sold 2 million copies, publisher confirms 2026 release update.</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
const empty = `<?xml version="1.0"?><rss><channel></channel></rss>`;
globalThis.fetch = async (url) => {
  const text = String(url).includes("eurogamer") ? story("www.eurogamer.net", "example-game-sales")
    : String(url).includes("ign.com") ? story("www.ign.com", "articles/example-game-sales")
    : String(url).includes("polygon") ? story("www.polygon.com", "example-game-sales")
    : empty;
  return { ok: true, status: 200, text: async () => text };
};
const result = await collectCandidates(db, "test", true);
assert.equal(result.collected, 1, "후보 1건 수집");
assert.equal(result.selected.independentAnalysis, false, "교차 출처 인용 후보는 독자 기사가 아니다");
assert.equal(result.selected.originType, "cited_media", "교차 출처 후보 기원은 보도 인용 분석");
assert.equal(result.selected.originLabel, "보도 인용 분석");
assert.ok(result.selected.crossSources >= 2, "교차 출처 2곳 이상 보존: " + JSON.stringify(result.selected));
assert.ok(insertedCandidate.sql.includes("cross_sources_json"), "교차 출처를 후보 행에 저장");
const crossJson = JSON.parse(insertedCandidate.args[10]);
assert.ok(crossJson.length >= 2 && crossJson.every((c) => c.url && c.source_name), "교차 출처 링크·매체명 저장");
assert.ok(String(insertedCandidate.args[11]).startsWith("보도 인용 분석(독자 기사 아님)"), "인용 기원 각도 저장: " + insertedCandidate.args[11]);
assert.ok(!String(insertedCandidate.args[11]).includes("메타스펙 독립 분석"), "옛 독립 분석 표기 없음");
/* 이미 저장된 옛 표기도 읽을 때 실제 기원으로 바뀐다. */
assert.ok(normalizeCandidateAnalysisAngle({ analysis_angle: "메타스펙 독립 분석: 같은 이슈를 다룬 출처 3곳의 보도 차이를 대조한다. 단일 매체 번역이 아니라 메타스펙이 직접 분석한 뉴스로 쓴다." }, 2).startsWith("보도 인용 분석(독자 기사 아님)"), "옛 교차 표기 교정");
assert.ok(normalizeCandidateAnalysisAngle({ analysis_angle: "메타스펙 독립 분석: 공식 1차 발표를 기준으로 검증한다. 다른 웹진 보도를 따라가지 않는다." }, 0).startsWith("공식 발표 기반 분석(독자 기사 아님)"), "옛 공식 표기 교정");
assert.equal(normalizeCandidateAnalysisAngle({ analysis_angle: "메타스펙 자체 실측 리뷰: 스팀 평가를 집계한다." }), "메타스펙 독자 데이터(자체 실측 리뷰): 스팀 평가를 집계한다.", "자체 실측만 독자 데이터");

/* 초안 단계가 저장된 교차 출처를 그대로 받는지 확인한다. */
const merged = mergedCrossSources({ id: 42, title: "Example Game sells 2 million copies in first week", cross_sources_json: JSON.stringify(crossJson) }, []);
assert.equal(merged.length, crossJson.length, "저장된 교차 출처가 초안 재료로 전달");

console.log("test_sources ok:", DEFAULT_FEED_SOURCES.length, "sources, cross", crossJson.map((c) => c.source_name).join(", "));
