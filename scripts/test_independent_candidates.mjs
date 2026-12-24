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
assert.ok(inserted.sql.includes("image_url"), "후보에 대표 이미지 저장");
assert.ok(inserted.args.some((a) => String(a).includes("/1245620/header.jpg")), "스팀 대표 이미지가 후보에 저장된다: " + JSON.stringify(inserted.args));
assert.equal(inserted.args[inserted.args.length - 1], "게임 리뷰", "저장된 카테고리도 리뷰");


/* 스팀 외 공개 데이터 단독 후보: 에픽 무료 배포·SEC 재무 공시·
   위키피디아 조회수·폴리마켓 예측시장. 전부 키 없는 공개 API를
   직접 조회해 수치 자체를 주제로 만든다. */
const publicFetch = async (url) => {
  const u = String(url);
  const json = (data) => ({ ok: true, status: 200, json: async () => data });
  if (u.includes("freeGamesPromotions")) return json({ data: { Catalog: { searchStore: { elements: [{
    title: "PlateUp!", productSlug: "plateup-a99631",
    keyImages: [{ type: "Thumbnail", url: "https://cdn.example.com/plateup-thumb.jpg" }, { type: "DieselStoreFrontWide", url: "https://cdn.example.com/plateup-wide.jpg" }],
    price: { totalPrice: { originalPrice: 26000 } },
    promotions: { promotionalOffers: [{ promotionalOffers: [{ startDate: "2026-12-18T16:00:00.000Z", endDate: "2026-12-19T16:00:00.000Z", discountSetting: { discountPercentage: 0 } }] }] },
  }] } } } });
  if (u.includes("companyconcept") && u.includes("RevenueFromContract")) return json({ units: { USD: [
    { start: "2025-04-01", end: "2025-06-30", val: 1671000000, accn: "0001628280-26-051829", fp: "Q1", form: "10-Q", filed: "2026-08-03", frame: "CY2025Q2" },
    { start: "2026-04-01", end: "2026-06-30", val: 1986000000, accn: "0001628280-26-051829", fp: "Q1", form: "10-Q", filed: "2026-08-03", frame: "CY2026Q2" },
    { start: "2026-04-01", end: "2026-09-30", val: 3900000000, accn: "x", fp: "Q2", form: "10-Q", filed: "2026-11-01" },
  ] } });
  if (u.includes("NetIncomeLoss")) return json({ units: { USD: [
    { end: "2026-06-30", val: 300000000, frame: "CY2026Q2" },
  ] } });
  if (u.includes("pageviews")) {
    const views = [...Array(7).fill(10000), ...Array(7).fill(20000)];
    return json({ items: views.map((v) => ({ views: v })) });
  }
  if (u.includes("en.wikipedia.org/api/rest_v1/page/summary/")) return json({ title: "Electronic Arts", thumbnail: { source: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/46/Electronic_Arts_Redwood_City_May_2011.jpg/330px-Electronic_Arts_Redwood_City_May_2011.jpg" } });
  if (u.includes("polymarket")) return json({ events: [{
    title: "GTA VI released before 2027?", slug: "gta-vi-2027", active: true, closed: false,
    image: "https://polymarket-upload.s3.us-east-2.amazonaws.com/gta-vi.jpg",
    volume: 500000, endDate: "2027-01-01T00:00:00Z",
    markets: [{ question: "GTA VI released before 2027?", outcomePrices: "[\"0.72\", \"0.28\"]" }],
  }] });
  return { ok: false, status: 404, json: async () => ({}) };
};
const epicEntries = await ops.fetchEpicFreeGameEntries({ id: 11, name: "에픽게임즈 무료 배포 데이터" }, publicFetch);
assert.equal(epicEntries.length, 1, "에픽 무료 배포 후보 1건");
assert.ok(epicEntries[0].item.title.includes("PlateUp!") && epicEntries[0].item.title.includes("무료 배포"), "에픽 제목: " + epicEntries[0].item.title);
assert.ok(epicEntries[0].ownData && epicEntries[0].official, "에픽 자체 데이터·공식 표시");
assert.equal(epicEntries[0].item.image?.url, "https://cdn.example.com/plateup-wide.jpg", "에픽 키 아트를 대표 이미지로 붙인다");
const edgarEntries = await ops.fetchEdgarFinancialEntries({ id: 12, name: "SEC EDGAR 재무 공시 데이터" }, publicFetch);
assert.ok(edgarEntries.length >= 1, "EDGAR 재무 후보 생성");
assert.ok(edgarEntries[0].item.title.includes("매출 19.9억 달러"), "분기 매출 환산: " + edgarEntries[0].item.title);
assert.ok(edgarEntries[0].item.title.includes("+18.9%"), "전년 동기 대비: " + edgarEntries[0].item.title);
assert.ok(edgarEntries[0].item.summary.includes("순이익 3.0억 달러"), "순이익 포함");
assert.equal(edgarEntries[0].category, "트렌드", "재무 수치는 트렌드");
assert.ok(edgarEntries[0].item.image?.url.includes("Electronic_Arts_Redwood_City"), "재무 후보에도 대표 이미지가 붙는다: " + JSON.stringify(edgarEntries[0].item.image));
const wikiEntries = await ops.fetchWikipediaPageviewEntries({ id: 13, name: "위키피디아 조회수 데이터" }, publicFetch);
assert.ok(wikiEntries.length >= 1, "조회수 급증 후보 생성");
assert.ok(wikiEntries[0].item.title.includes("100% 급증"), "조회수 증가율: " + wikiEntries[0].item.title);
const polyEntries = await ops.fetchPolymarketEntries({ id: 14, name: "폴리마켓 예측시장 데이터" }, publicFetch);
assert.equal(polyEntries.length, 1, "예측시장 후보는 중복 제거 후 1건");
assert.ok(polyEntries[0].item.summary.includes("확률 72%"), "예측시장 확률: " + polyEntries[0].item.summary);
assert.ok(polyEntries[0].item.image?.url.includes("gta-vi.jpg"), "예측시장 이벤트 이미지를 대표 이미지로 붙인다");
const rotationA = ops.publicDataSourcesForHour(new Date("2026-12-19T00:00:00Z")).map((d) => d.key);
const rotationB = ops.publicDataSourcesForHour(new Date("2026-12-19T01:00:00Z")).map((d) => d.key);
assert.equal(rotationA.length, 1, "수집마다 공개 데이터 한 곳 (하위 요청 한도)");
assert.ok(rotationA.some((k) => !rotationB.includes(k)), "시간대마다 출처가 번갈아 돈다");

assert.equal(ops.classifyCandidateOrigin({ candidate: { analysis_angle: "메타스펙 독자 데이터 후보: SEC 공시를 직접 조회했다." }, crossCount: 0 }).originType, "own_data", "공개 데이터 후보도 독자 데이터로 인식");
assert.equal(ops.classifyCandidateOrigin({ candidate: { summary: "메타스펙이 SEC EDGAR 재무 공시를 직접 조회한 독자 데이터 후보다." }, crossCount: 0 }).originType, "own_data", "직접 조회 요약도 독자 데이터로 인식");

console.log("test_independent_candidates ok:", result.selected.title, "| desired", result.desiredCategory);
