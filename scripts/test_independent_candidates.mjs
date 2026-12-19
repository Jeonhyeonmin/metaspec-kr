import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 주제 선정·기사 기원 회귀 테스트: 교차 출처 포화 감점, 공식·자체 실측
   가산, 카테고리 로테이션, 스팀 실측 리뷰 후보 생성을 검증한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-independent-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/operations/_ops.ts", "--format", "esm", "--file", join(out, "ops.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_candidate-i18n.ts", "--format", "esm", "--file", join(out, "i18n.mjs")], { stdio: "ignore" });
const ops = await import(join(out, "ops.mjs"));
const { effectivePriority } = await import(join(out, "i18n.mjs"));

assert.ok(ops.crossSaturationScore(1) > 0, "교차 1곳은 사실 확인 가치");
assert.ok(ops.crossSaturationScore(2) >= ops.crossSaturationScore(1), "교차 2곳까지 인정");
assert.ok(ops.crossSaturationScore(5) < 0, "교차 5곳은 포화 감점");
assert.ok(ops.isOfficialSource({ domain: "blog.playstation.com", name: "PlayStation Blog" }), "공식 블로그 판정");
assert.ok(!ops.isOfficialSource({ domain: "eurogamer.net", name: "Eurogamer" }), "웹진은 공식 아님");
/* 기원 정의: 독자·단독은 자체 집계뿐이다. 공식 발표와 보도 인용은 아니다. */
assert.deepEqual(ops.classifyCandidateOrigin({ ownData: true, crossCount: 0 }), { originType: "own_data", originLabel: "독자 데이터", isExclusiveOwnData: true });
assert.equal(ops.classifyCandidateOrigin({ ownData: true, crossCount: 2 }).originType, "cited_media", "매체 인용이 붙으면 독자 아님");
assert.equal(ops.classifyCandidateOrigin({ official: true, crossCount: 0 }).originType, "official", "공식 발표는 독자 아님");
assert.equal(ops.classifyCandidateOrigin({ official: false, crossCount: 0 }).originType, "single_media", "단일 매체 인용은 독자 아님");
assert.ok(ops.candidateAnalysisAngle({ official: true, sourceName: "Xbox Wire" }).startsWith("공식 발표 기반 분석(독자 기사 아님)"));
assert.ok(ops.candidateAnalysisAngle({ sourceName: "IGN" }).startsWith("단일 매체 인용(독자 기사 아님)"));
assert.equal(ops.desiredCategoryFromHistory([]), "게임 리뷰", "이력이 없으면 리뷰부터");
assert.equal(ops.desiredCategoryFromHistory(["게임 리뷰", "트렌드", "게임 소식"]), "게임 소식", "목표 비율상 소식 차례");
assert.equal(ops.classifyCandidateCategory("Example Game review: a verdict"), "게임 리뷰");
/* 카테고리 오분류 회귀: 요약에 review가 있어도 정책·행사 소식은 리뷰가 아니다. */
assert.equal(ops.classifyCandidateCategory(
  "Valve bans developers from holding replacement events for cancelled Steam Next Fest amid AI flood",
  "Valve says games under review must disclose AI-generated content, and the review process will check event pages.",
), "게임 소식", "Valve 행사 금지 정책은 게임 소식");
assert.equal(ops.classifyCandidateCategory(
  "Valve, AI 홍수 속에 취소된 Steam Next Fest의 대체 행사 개최를 개발자들에게 금지하다",
  "심사 중인 게임의 리뷰 절차와 행사 가이드라인을 다룬다.",
), "게임 소식", "한국어 제목도 행사 금지 정책은 게임 소식");
assert.equal(ops.resolveCandidateCategory({
  title: "Valve, AI 홍수 속에 취소된 Steam Next Fest의 대체 행사 개최를 개발자들에게 금지하다",
  summary: "리뷰 절차 언급", category: "게임 리뷰",
}), "게임 소식", "저장된 리뷰 오분류 교정");
assert.equal(ops.classifyCandidateCategory("Valve updates Steam review policy for developers"), "게임 소식", "리뷰 정책은 소식");
assert.equal(ops.classifyCandidateCategory("Example Game hands-on impressions"), "게임 리뷰", "명시적 체험기는 리뷰");
assert.equal(ops.classifyCandidateCategory("Example Game sells 2 million copies in first week"), "트렌드", "판매 수치는 트렌드");
assert.equal(ops.classifyCandidateCategory("Example Game review scores roundup"), "트렌드", "리뷰 점수 집계는 리뷰 형식이 아님");
assert.equal(ops.resolveCandidateCategory({
  title: "ELDEN RING 스팀 실측 리뷰, 긍정률 92%와 한국 가격으로 본 구매 판단",
  summary: "메타스펙이 스팀 한국 스토어와 유저 평가를 직접 집계한 리뷰 후보다.",
  category: "게임 리뷰",
}), "게임 리뷰", "자체 실측 리뷰는 유지");
assert.ok(ops.isFollowAlongListicle("The best Steam deals to grab right now"), "목록형 후행 기사 감점 대상");

const base = { reliability: 0.85, dataAngle: 1, summaryScore: 0.5, recency: 1, category: "게임 소식", desiredCategory: "게임 소식", followAlong: false };
const saturated = ops.scoreCandidate({ ...base, cross: 6, official: false, ownData: false });
const official = ops.scoreCandidate({ ...base, cross: 0, official: true, ownData: false });
assert.ok(official > saturated, "공식 단독 발표가 포화 주제를 이긴다: " + official + " > " + saturated);
assert.equal(effectivePriority({ priority: 80 }, 1), 80, "단일 출처를 깎지 않는다");
assert.ok(effectivePriority({ priority: 80 }, 5) < 80, "포화 후보 우선순위 감점");

/* 스팀 실측 후보: 리뷰 집계가 있는 게임만 리뷰·트렌드 후보가 된다. */
const featured = {
  top_sellers: { items: [{ id: 1245620, name: "ELDEN RING", discount_percent: 35, final_price: 4212000, original_price: 6480000 }] },
  new_releases: { items: [{ id: 999, name: "No Reviews Game", discount_percent: 0, final_price: 1000000 }] },
  specials: { items: [] },
};
const fetchFn = async (url) => {
  const u = String(url);
  if (u.includes("featuredcategories")) return { ok: true, status: 200, json: async () => featured };
  if (u.includes("appreviews/1245620")) return { ok: true, status: 200, json: async () => ({ query_summary: { total_reviews: 100000, total_positive: 92000 } }) };
  if (u.includes("appreviews/")) return { ok: true, status: 200, json: async () => ({ query_summary: { total_reviews: 10, total_positive: 9 } }) };
  if (u.includes("GetNumberOfCurrentPlayers")) return { ok: true, status: 200, json: async () => ({ response: { player_count: 54321 } }) };
  return { ok: false, status: 404, json: async () => ({}) };
};
const entries = await ops.fetchSteamOwnDataEntries({ id: 7, name: "스팀 실측 데이터", domain: "store.steampowered.com", reliability_score: 0.95 }, fetchFn);
assert.equal(entries.length, 2, "리뷰+트렌드 후보 2건: " + JSON.stringify(entries.map((e) => e.category)));
assert.equal(entries[0].category, "게임 리뷰");
assert.ok(entries[0].item.title.includes("긍정률 92%"), "실측 긍정률이 제목에 들어간다");
assert.ok(entries[0].item.summary.includes("42,120원"), "한국 스토어 가격 환산");
assert.ok(entries[0].ownData && entries[0].official, "자체 실측·공식 표시");
assert.ok(entries[0].analysisAngle.startsWith("메타스펙 독자 데이터(자체 실측 리뷰)"), "자체 집계만 독자 데이터 표기");

/* 수집 통합: 포화된 웹진 주제보다 스팀 실측 리뷰가 뽑힌다. */
let inserted = null;
const sources = [
  { id: 1, name: "Eurogamer", domain: "eurogamer.net", feed_url: "https://www.eurogamer.net/feed", canonical_url: "https://www.eurogamer.net/feed", reliability_score: 0.85, is_active: 1 },
  { id: 2, name: "IGN", domain: "ign.com", feed_url: "https://feeds.ign.com/ign/all", canonical_url: "https://feeds.ign.com/ign/all", reliability_score: 0.8, is_active: 1 },
  { id: 3, name: "Polygon", domain: "polygon.com", feed_url: "https://www.polygon.com/rss/index.xml", canonical_url: "https://www.polygon.com/rss/index.xml", reliability_score: 0.8, is_active: 1 },
  { id: 4, name: "PC Gamer", domain: "pcgamer.com", feed_url: "https://www.pcgamer.com/rss/", canonical_url: "https://www.pcgamer.com/rss/", reliability_score: 0.85, is_active: 1 },
];
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("COUNT(*)") && sql.includes("ops_runs")) return { count: 0 };
        if (sql.includes("FROM sources WHERE canonical_url")) return null;
        return null;
      },
      async all() {
        if (sql.includes("FROM sources WHERE is_active")) return { results: sources };
        if (sql.includes("FROM sources")) return { results: sources };
        if (sql.includes("FROM article_candidates")) return { results: [] };
        if (sql.includes("FROM articles")) return { results: [{ category: "게임 소식" }, { category: "게임 소식" }, { category: "트렌드" }] };
        return { results: [] };
      },
      async run() {
        if (sql.includes("INSERT INTO article_candidates")) { inserted = { sql, args: this.args }; return { meta: { changes: 1, last_row_id: 99 } }; }
        if (sql.includes("INSERT INTO sources")) return { meta: { changes: 1, last_row_id: 7 } };
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};
const story = (host) => `<?xml version="1.0"?><rss><channel><item><title>Example Game sells 2 million copies in first week</title><link>https://${host}/example-game-sales</link><description>Example Game sold 2 million copies, publisher confirms release update and price.</description><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("featuredcategories") || u.includes("appreviews") || u.includes("GetNumberOfCurrentPlayers")) return fetchFn(u);
  const host = u.includes("eurogamer") ? "www.eurogamer.net" : u.includes("ign") ? "www.ign.com" : u.includes("polygon") ? "www.polygon.com" : u.includes("pcgamer") ? "www.pcgamer.com" : null;
  const text = host ? story(host) : `<?xml version="1.0"?><rss><channel></channel></rss>`;
  return { ok: true, status: 200, text: async () => text };
};
const result = await ops.collectCandidates(db, "test", true);
assert.equal(result.desiredCategory, "게임 리뷰", "리뷰가 밀려 로테이션 목표가 리뷰");
assert.equal(result.selected.category, "게임 리뷰", "실측 리뷰 후보 선정: " + JSON.stringify(result.selected));
assert.ok(result.selected.ownData, "자체 실측 후보 표시");
assert.equal(result.selected.originType, "own_data", "자체 집계 후보만 독자 데이터");
assert.equal(result.selected.independentAnalysis, true, "자체 집계 후보만 독자 표시");
assert.equal(result.selected.crossSources, 0, "독자 후보에 다른 매체 인용을 붙이지 않는다");
assert.ok(inserted.sql.includes("category"), "후보에 카테고리 저장");
assert.equal(inserted.args[inserted.args.length - 1], "게임 리뷰", "저장된 카테고리도 리뷰");

console.log("test_independent_candidates ok:", result.selected.title, "| desired", result.desiredCategory);
