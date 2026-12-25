/* 조사 단계 웹 검색 취합 회귀 테스트.
   후보 기사 하나만 읽어 본문이 1,495자에서 멈추던 구조를 막는다. */
import assert from "node:assert/strict";
import { buildSearchQueries, classifySourceKind, deriveSearchTopic, gatherWebMaterial, isRelevantResult, parseSearchRss, topicTokensOf } from "../functions/api/admin/_web-research.js";
import { assessResearchDossier, buildResearchDossier } from "../functions/api/admin/agents/_editorial-contract.js";

const candidate = { title: "Invincible VS developer isn't worried about tag fighters", title_ko: "Invincible VS 개발진 인터뷰", topic: "Invincible VS" };

// 분류: 커뮤니티는 반응 재료, 공식 도메인과 주제 슬러그 호스트는 공식
assert.equal(classifySourceKind("https://www.reddit.com/r/Games/comments/x", "Invincible VS"), "community");
assert.equal(classifySourceKind("https://steamcommunity.com/app/1/discussions", "Invincible VS"), "community");
assert.equal(classifySourceKind("https://store.steampowered.com/app/2353060", "Invincible VS"), "official");
assert.equal(classifySourceKind("https://invinciblevs.com/", "Invincible VS"), "official");
assert.equal(classifySourceKind("https://en.wikipedia.org/wiki/Invincible_VS", "Invincible VS"), "reference");
assert.equal(classifySourceKind("https://www.gamesradar.com/invincible-vs", "Invincible VS"), "news");

// 쿼리는 공식·커뮤니티·한국어를 나눠 던진다
const queries = buildSearchQueries(candidate);
assert.ok(queries.some((q) => q.includes("site:reddit.com")), "커뮤니티 쿼리 없음");
assert.ok(queries.some((q) => q.includes("official")), "공식 쿼리 없음");
assert.ok(queries.length >= 5);

// 관련성: 드라마 Invincible 결과는 거르고 게임 결과만 남긴다
const tokens = topicTokensOf(candidate);
assert.equal(isRelevantResult({ title: "Invincible (TV series) - Wikipedia", snippet: "Mark Grayson" }, tokens), false);
assert.equal(isRelevantResult({ title: "Invincible VS - Wikipedia", snippet: "fighting game" }, tokens), true);

// RSS 파싱
const rss = `<rss><channel><item><title>Invincible VS &amp; roster</title><link>https://example.com/a</link><description>tag fighter</description></item></channel></rss>`;
assert.deepEqual(parseSearchRss(rss), [{ title: "Invincible VS & roster", url: "https://example.com/a", snippet: "tag fighter" }]);

// 취합: 검색 결과 본문을 추출하고 종류를 붙인다
const longText = "Invincible VS is a tag fighting game. ".repeat(60);
const fetchImpl = async (url) => {
  if (String(url).includes("bing.com")) {
    return { ok: true, text: async () => `<rss><channel>
      <item><title>Invincible VS official</title><link>https://invinciblevs.com/</link><description>official site</description></item>
      <item><title>Invincible VS hands-on</title><link>https://www.gamesradar.com/invincible-vs</link><description>preview</description></item>
      <item><title>Invincible VS thoughts</title><link>https://www.reddit.com/r/Games/comments/abc</link><description>community reaction</description></item>
      <item><title>Invincible TV</title><link>https://en.wikipedia.org/wiki/Invincible_(TV_series)</link><description>drama</description></item>
    </channel></rss>` };
  }
  return { ok: true, text: async () => `<html><body><article><p>${longText}</p></article></body></html>` };
};
const materials = await gatherWebMaterial(candidate, { fetchImpl, excludeUrls: ["https://www.gamesradar.com/invincible-vs"] });
assert.ok(materials.some((m) => m.kind === "official"), "공식 재료 없음");
assert.ok(materials.some((m) => m.kind === "community"), "커뮤니티 재료 없음");
assert.ok(!materials.some((m) => m.url.includes("gamesradar")), "제외 URL이 다시 들어옴");
assert.ok(!materials.some((m) => m.url.includes("TV_series")), "무관 결과가 들어옴");
assert.ok(materials.every((m) => m.excerpt.length >= 80));

// Dossier: 커뮤니티 연결 주장은 사실에서 빠지고 반응으로 분리된다
const dossier = buildResearchDossier({
  candidate,
  material: { materials: [
    { url: "https://invinciblevs.com/", host: "invinciblevs.com", kind: "official", excerpt: "x".repeat(3000) },
    { url: "https://www.reddit.com/r/Games/comments/abc", host: "reddit.com", kind: "community", excerpt: "y".repeat(3000) },
  ] },
  research: { verified_facts: [
    { fact: "공식 사실", source_url: "https://invinciblevs.com/" },
    { fact: "커뮤니티 주장", source_url: "https://www.reddit.com/r/Games/comments/abc" },
  ], community_reactions: ["기대 반응"] },
});
assert.deepEqual(dossier.verified_facts.map((f) => f.fact), ["공식 사실"]);
assert.ok(dossier.community_reactions.includes("커뮤니티 주장"));
assert.ok(dossier.community_reactions.includes("기대 반응"));

// 평가: 커뮤니티 글자 수는 재료 총량에 세지 않는다
const assessment = assessResearchDossier(dossier);
assert.equal(assessment.extracted_chars, 3000);
assert.equal(assessment.sufficient, false);

console.log("test_web_research: ok");

// 회귀: topic 없는 수집 후보는 제목 문장 전체가 검색어가 돼 0건이었다
const noTopic = { title: "Invincible VS developer isn't worried about all the great tag fighters coming out", title_ko: "Invincible VS 개발진은 치열한 태그팀 격투게임 경쟁 속에서도 여유를 보이고 있다", topic: null };
assert.equal(deriveSearchTopic(noTopic), "Invincible VS");
assert.deepEqual(topicTokensOf(noTopic), ["invincible", "vs"]);
assert.ok(buildSearchQueries(noTopic).every((q) => q.length < 60), "긴 제목 쿼리가 남음");
const noTopicMats = await gatherWebMaterial(noTopic, { fetchImpl, excludeUrls: [] });
assert.ok(noTopicMats.length >= 2, "topic 없는 후보 검색 재료 없음");

// 회귀: source_url 표기가 달라도 사실이 연결된다
const dossier2 = buildResearchDossier({
  candidate,
  material: { materials: [{ url: "https://www.gamesradar.com/invincible-vs/", host: "gamesradar.com", kind: "news", excerpt: "x".repeat(7000) }] },
  research: { verified_facts: [{ fact: "사실", source_url: "http://gamesradar.com/invincible-vs?utm=1" }] },
});
assert.equal(dossier2.verified_facts[0].source_id, "src-1");
console.log("test_web_research regression: ok");

// 회귀: 자료 부족 보류 뒤 다시 만들기가 옛 재료를 재사용하면 안 된다
import { readFileSync } from "node:fs";
const draftSystem = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
const candidatesApi = readFileSync(new URL("../functions/api/admin/candidates.ts", import.meta.url), "utf8");
assert.ok(/state\.stage = "material";[\s\S]{0,600}delete state\.material/.test(draftSystem), "보류 시 재료 단계 복귀 없음");
assert.ok(candidatesApi.includes("!state.material.searchedCount"), "옛 재료 상태 재개 차단 없음");
console.log("test_web_research stale-material regression: ok");

// 회귀: 라이브에서 Bing이 막혀도 위키피디아·스팀 공식 재료로 채운다
const blockedFetch = async (url) => {
  const u = String(url);
  if (u.includes("bing.com")) return { ok: false, status: 403, text: async () => "blocked" };
  if (u.includes("wikipedia.org/w/api.php")) return { ok: true, status: 200, text: async () => JSON.stringify({ query: { search: [{ title: "Invincible VS", snippet: "Invincible VS fighting game" }] } }) };
  if (u.includes("storesearch")) return { ok: true, status: 200, text: async () => JSON.stringify({ items: [{ id: 2353060, name: "Invincible VS" }] }) };
  if (u.includes("appdetails")) return { ok: true, status: 200, text: async () => JSON.stringify({ 2353060: { data: { name: "Invincible VS", detailed_description: "<p>" + "공식 설명 문장입니다. ".repeat(80) + "</p>" } } }) };
  return { ok: true, status: 200, url: u, text: async () => `<html><body><article><p>${"Invincible VS is a tag fighting game. ".repeat(60)}</p></article></body></html>` };
};
const fallbackMats = await gatherWebMaterial(candidate, { fetchImpl: blockedFetch, excludeUrls: [] });
assert.ok(fallbackMats.length >= 2, "Bing 차단 시 대체 재료 없음");
assert.ok(fallbackMats.some((m) => m.kind === "official" && m.host.includes("steampowered")), "스팀 공식 재료 없음");
assert.ok(fallbackMats.some((m) => m.kind === "reference"), "위키피디아 재료 없음");
assert.ok(fallbackMats.reduce((a, m) => a + m.excerpt.length, 0) > 3500, "대체 재료 총량이 3,500자 이하");
assert.ok(fallbackMats.diagnostics.some((d) => d.engine === "bing-rss" && !d.ok), "검색 진단 없음");
console.log("test_web_research bing-blocked fallback: ok");

// 회귀: 역할 단어가 검색 이름에 붙으면 스팀·위키 대조가 깨진다
const ff = { title: "Final Fantasy Resonance Producer Explains Why It Avoids 3D Action", title_ko: "Final Fantasy Resonance 프로듀서, 3D 액션 트렌드를 피한 이유를 설명하다", topic: null };
assert.equal(deriveSearchTopic(ff), "Final Fantasy Resonance");
assert.deepEqual(topicTokensOf(ff), ["final", "fantasy", "resonance"]);

// 회귀: 재료 충분 + 연결 사실 2건이면 보류하지 않는다(널널하게)
const ffDossier = buildResearchDossier({
  candidate: ff,
  material: { materials: [
    { url: "https://store.steampowered.com/app/1/", host: "store.steampowered.com", kind: "official", excerpt: "x".repeat(5000) },
    { url: "https://www.gamesradar.com/ff/", host: "gamesradar.com", kind: "news", excerpt: "y".repeat(4381) },
  ] },
  research: { verified_facts: [
    { fact: "턴제 전투를 채택했다", source_url: "https://www.gamesradar.com/ff/" },
    { fact: "접근성을 높이기 위해서다", source_url: "https://store.steampowered.com/app/1/" },
    { fact: "연결 안 된 배경 사실", source_url: "https://example.com/other" },
  ] },
});
const ffAssess = assessResearchDossier(ffDossier);
assert.equal(ffAssess.linked_fact_count, 2);
assert.equal(ffAssess.sufficient, true, ffAssess.reasons.join(" "));
assert.ok(ffDossier.contextual_information.includes("연결 안 된 배경 사실"), "연결 안 된 사실은 배경·맥락으로 보존");
console.log("test_web_research linked-relax: ok");
