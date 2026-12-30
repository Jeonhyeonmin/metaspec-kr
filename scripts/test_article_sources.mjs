/* 직접 추가 후보(source_id 없음)의 출처 등록과 스팀 실측 회귀 검사.
   아크 레이더스 id=43: 본문 출처 링크는 있는데 article_sources가
   비어 사실 6/15, 품질 74/100으로 막혔다. */
import assert from "node:assert/strict";
import { bodySourceLinks, fetchSteamDataByAppId, registerArticleSources, sourceNameFor, steamAppIdsFromUrls } from "../functions/api/admin/_article-sources.js";
import { qualityScore100 } from "../functions/api/admin/agents/_editorial-contract.js";

/* D1 최소 흉내: sources/article_sources 두 테이블만. */
function fakeDb() {
  const sources = [];
  const articleSources = [];
  let nextId = 1;
  return {
    sources, articleSources,
    prepare(sql) {
      return {
        binds: [],
        bind(...args) { this.binds = args; return this; },
        async first() {
          if (sql.includes("FROM sources")) {
            const [origin, host] = this.binds;
            return sources.find((s) => s.canonical_url === origin || s.domain === host) || null;
          }
          return null;
        },
        async run() {
          if (sql.startsWith("INSERT OR IGNORE INTO sources")) {
            const [name, , origin, canonical, domain] = this.binds;
            if (sources.some((s) => s.canonical_url === canonical)) return { meta: { changes: 0, last_row_id: 0 } };
            const row = { id: nextId++, name, canonical_url: canonical, domain: domain || null, reliability_score: null };
            sources.push(row);
            return { meta: { changes: 1, last_row_id: row.id } };
          }
          if (sql.startsWith("INSERT OR IGNORE INTO article_sources")) {
            const [articleId, sourceId, url, canonical, title] = this.binds;
            assert.ok(sourceId, "source_id 없이 등록하면 NOT NULL로 조용히 무시된다");
            if (articleSources.some((s) => s.article_id === articleId && s.canonical_url === canonical)) return { meta: { changes: 0 } };
            articleSources.push({ article_id: articleId, source_id: sourceId, source_url: url, canonical_url: canonical, citation_title: title });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
    },
  };
}

const db = fakeDb();
const items = [
  { url: "https://prod.chosunbiz.com/it-science/ict/2026/12/23/ABC/", title: "아크 레이더스 보도", source_name: null },
  { url: "https://www.pinpointnews.co.kr/news/articleView.html?idxno=516157", title: "아크 레이더스 관련 보도", source_name: "핀포인트뉴스" },
  { url: "https://steamcharts.com/app/1808500", title: "ARC Raiders Steam Charts", source_name: "SteamCharts" },
];
assert.equal(await registerArticleSources(db, 43, items, "제목"), 3);
assert.equal(db.articleSources.length, 3);
assert.equal(db.sources.length, 3);
assert.equal(db.sources[0].name, "조선비즈");
assert.equal(db.sources[0].reliability_score, null, "없는 신뢰도를 만들지 않는다");
/* 다시 등록해도 중복이 생기지 않는다. */
assert.equal(await registerArticleSources(db, 43, items, "제목"), 0);
assert.equal(db.articleSources.length, 3);
assert.equal(sourceNameFor("https://example.com/a"), "example.com");

/* 스팀 앱 ID는 재료 출처 URL에서 뽑고, 비교 대상 앱과 구분해 순서 유지. */
assert.deepEqual(
  steamAppIdsFromUrls(["https://steamcharts.com/app/1808500", "https://steamcharts.com/app/553850", "https://store.steampowered.com/app/1808500/ARC_Raiders/"]),
  [1808500, 553850],
);
/* 공식 뉴스 URL(/news/app/{id}/view/...)에서도 appId를 뽑는다.
   후보 365 War Thunder 이벤트 뉴스는 제목이 게임명이 아니라
   이름 검색이 실패했고, appId를 놓쳐 이미지 후보가 0장이었다. */
assert.deepEqual(
  steamAppIdsFromUrls(["https://store.steampowered.com/news/app/236390/view/767464395378789522"]),
  [236390],
);

/* 앱 ID 실측: 가격·긍정률·리뷰 수가 함께 채워져야 data_steam이 풀린다. */
const fetchMock = async (url) => ({
  json: async () => url.includes("appdetails")
    ? { 1808500: { data: { name: "ARC Raiders", developers: ["Embark Studios"], publishers: ["Embark Studios"], price_overview: { final: 3045000 }, release_date: { date: "2025년 10월 30일" }, supported_languages: "한국어", header_image: "https://example.com/header.jpg", screenshots: [] } } }
    : { query_summary: { total_reviews: 1000, total_positive: 870 } },
});
const steam = await fetchSteamDataByAppId(1808500, fetchMock);
assert.equal(steam.data.priceKrw, 30450);
assert.equal(steam.data.steamPositiveRate, 87);
assert.equal(steam.data.steamReviewRadar.totalReviews, 1000);

/* 출처가 등록되면 근거 점수가 오른다(id=43: evidence 10 → 16 이상). */
const claims = [{ verification_status: "supported" }, { verification_status: "supported" }, { verification_status: "supported" }];
const body = "판매량 1,700만 장, 동접 31,687명, 감소율 86.9%다. 비교하면 반등 유지율은 21.8%다.\n\n".repeat(4);
const noSources = qualityScore100({ factScore: 6, logicScore: 10, editingScore: 10, sources: [], claims, body, category: "트렌드" });
const withSources = qualityScore100({ factScore: 12, logicScore: 10, editingScore: 10, sources: db.sources, claims, body, category: "트렌드", title: "아크 레이더스 동접 분석 기사", summary: "판매량과 동접 변화를 수치로 비교한 분석 요약 문장이다. 독자 판단 근거를 담았다.", tags: ["아크 레이더스", "스팀", "동접"] });
assert.ok(withSources.breakdown.information_depth > noSources.breakdown.information_depth);
assert.ok(withSources.breakdown.factual_accuracy > noSources.breakdown.factual_accuracy);
assert.ok(withSources.overall_score >= 80, `출처 등록 후 80점 이상이어야 한다: ${withSources.overall_score}`);

/* 후보 연결이 끊긴 초안도 본문 출처 링크에서 구조화 출처를 복원한다.
   이미지·내부 링크는 출처가 아니다. */
const bodyLinks = bodySourceLinks([
  "본문이다. [조선비즈](https://prod.chosunbiz.com/it-science/ict/2026/12/23/ABC/) 보도와",
  "[SteamCharts](https://steamcharts.com/app/1808500) 수치를 썼다.",
  "![대표 이미지](https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1808500/header.jpg)",
  "[내부 링크](https://metaspecdaily.com/games/arc-raiders/)",
  "*이미지 출처: Steam 공식 스토어*",
].join("\n"));
assert.deepEqual(bodyLinks.map((l) => l.url), [
  "https://prod.chosunbiz.com/it-science/ict/2026/12/23/ABC/",
  "https://steamcharts.com/app/1808500",
]);
assert.equal(bodyLinks[0].title, "조선비즈");
assert.deepEqual(steamAppIdsFromUrls(bodyLinks.map((l) => l.url)), [1808500]);

console.log("test_article_sources: ok", withSources);
