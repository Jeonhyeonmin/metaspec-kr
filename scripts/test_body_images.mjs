/* 본문 이미지 검색·삽입 회귀 테스트.
   - Bing 이미지 결과 파싱과 주제 전체 구 관련성 필터
   - 장수 채우기 없음: 본문 내용과 직접 맞는 이미지만 삽입
   - 맞는 이미지가 없으면 넣지 않음 */
import assert from "node:assert";
import { parseBingImageResults, relevantImageResults, searchBodyImages, searchBodyImagesWithDiagnostics, altFromPageUrl } from "../functions/api/admin/_body-images.js";
import { deriveSearchTopic } from "../functions/api/admin/_web-research.js";
import { repairDraftBasics, targetBodyImageCount } from "../functions/api/admin/_draft-repair.js";

const html = `<a class="iusc" m="{&quot;purl&quot;:&quot;https://www.square-enix.com/final-fantasy-resonance-update/&quot;,&quot;murl&quot;:&quot;https://www.square-enix.com/images/ffr.jpg&quot;}"></a>
<a class="iusc" m="{&quot;purl&quot;:&quot;https://shocks.example.com/resonance-coilovers/&quot;,&quot;murl&quot;:&quot;https://shocks.example.com/shock.jpg&quot;}"></a>`;
const parsed = parseBingImageResults(html);
assert.equal(parsed.length, 2);
assert.equal(parsed[0].url, "https://www.square-enix.com/images/ffr.jpg");
const relevant = relevantImageResults(parsed, ["final", "fantasy", "resonance"]);
assert.equal(relevant.length, 1, "주제 토큰이 출처 페이지에 없는 결과는 걸러진다");
assert.match(altFromPageUrl("https://www.square-enix.com/final-fantasy-resonance-update/", "Final Fantasy Resonance"), /Final Fantasy Resonance/);

assert.equal(targetBodyImageCount(1000), 6, "목표 장수가 아니라 상한이다");
assert.equal(targetBodyImageCount(9000), 6);

/* 네트워크 없이 검색 경로 검증: 따옴표 쿼리와 관련성 필터 */
const seenUrls = [];
const fakeFetch = async (url) => {
  seenUrls.push(url);
  if (String(url).includes("commons.wikimedia.org")) return { ok: true, json: async () => ({ query: { pages: {} } }) };
  return { ok: true, text: async () => html };
};
const found = await searchBodyImages({ title: "Final Fantasy Resonance producer interview" }, fakeFetch);
assert.ok(seenUrls.some((u) => decodeURIComponent(u).includes('site:square-enix.com') && decodeURIComponent(u).includes('Final Fantasy Resonance')), "공식 도메인 허용 목록으로만 검색한다");
assert.ok(!seenUrls.some((u) => String(u).includes("commons.wikimedia.org")), "위키미디어 임의 검색은 제거됐다");
assert.equal(found.length, 1);
assert.ok(found[0].source, "출처명이 있다");

/* 본문 삽입: 장수를 채우지 않는다. alt 내용 단어가 본문 문단에
   실제로 있는 후보만 그 문단 뒤에 들어간다. */
const para = "Final Fantasy Resonance의 턴제 전투와 프로듀서 인터뷰를 다룬 충분히 긴 본문 문장이다. ".repeat(3);
const body = Array.from({ length: 12 }, (_, i) => para + i).join("\n\n");
const candidates = [
  { url: "https://www.square-enix.com/images/ffr-battle.jpg", alt: "Final Fantasy Resonance 턴제 전투 화면", source: "매체0", page_url: "https://www.square-enix.com/final-fantasy-resonance-battle/" },
  { url: "https://www.square-enix.com/images/ffr.jpg", alt: "Final Fantasy Resonance 장면 설명", source: "매체1", page_url: "https://www.square-enix.com/final-fantasy-resonance/" },
  { url: "https://cdn2.example.com/shock.jpg", alt: "Resonance 쇼크업소버 제품 사진", source: "매체2", page_url: "https://example.com/resonance-shock/" },
];
const out = repairDraftBasics(
  { title: "Final Fantasy Resonance 프로듀서 인터뷰", summary: "요약 문장이다. ".repeat(5), body_markdown: body, category: "트렌드", tags: [] },
  { imageCandidates: candidates, sourceUrls: [], sourceNames: {}, metrics: [] },
);
const inserted = [...out.body_markdown.matchAll(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g)];
assert.equal(inserted.length, 1, `본문과 직접 맞는 1장만 들어간다: ${inserted.length}장`);
assert.ok(out.body_markdown.includes("ffr-battle.jpg"));
assert.ok(!out.body_markdown.includes("shock.jpg"), "토큰만 겹치는 이미지는 넣지 않는다");
assert.equal([...out.body_markdown.matchAll(/이미지 출처:/g)].length, inserted.length, "이미지마다 출처 표기");

/* 맞는 후보가 없으면 비워 둔다 */
const none = repairDraftBasics(
  { title: "Final Fantasy Resonance 프로듀서 인터뷰", summary: "요약 문장이다. ".repeat(5), body_markdown: body, category: "트렌드", tags: [] },
  { imageCandidates: [candidates[2]], sourceUrls: [], sourceNames: {}, metrics: [] },
);
assert.equal([...none.body_markdown.matchAll(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g)].length, 0);

console.log("test_body_images ok");

/* id=55 회귀: 한국어 topic이어도 원제목 영어 고유명사로 검색하고,
   토큰 넷 중 핵심 두 개만 겹치는 장면 결과도 관련 후보로 남는다.
   전체 구 일치만 요구하면 후보 0건이 됐다. */
assert.equal(
  deriveSearchTopic({ title: "HBO Harry Potter series retells the story", title_ko: "HBO 해리 포터 시리즈 서사", topic: "해리 포터 HBO 시리즈" }),
  "HBO Harry Potter",
);
const hpHtml = `<a m="{&quot;purl&quot;:&quot;https://www.playstation.com/harry-potter-hbo-series-release/&quot;,&quot;murl&quot;:&quot;https://image.api.playstation.com/hp-cast.jpg&quot;,&quot;t&quot;:&quot;Harry Potter HBO Series Release Window&quot;}"></a>
<a m="{&quot;purl&quot;:&quot;https://shocks.example.com/resonance-coilovers/&quot;,&quot;murl&quot;:&quot;https://shocks.example.com/shock.jpg&quot;,&quot;t&quot;:&quot;Resonance Coilovers&quot;}"></a>`;
const hpFetch = async (url) => String(url).includes("commons.wikimedia.org")
  ? { ok: true, json: async () => ({ query: { pages: { 1: { index: 1, title: "File:Harry Potter cast at premiere.jpg", imageinfo: [{ thumburl: "https://upload.wikimedia.org/hp-cast.jpg", width: 1280, descriptionurl: "https://commons.wikimedia.org/wiki/File:Harry_Potter_cast" }] } } } }) }
  : { ok: true, text: async () => hpHtml };
const hp = await searchBodyImagesWithDiagnostics(
  { title: "HBO Harry Potter series retells the story", title_ko: "HBO 해리 포터 시리즈 서사", topic: "해리 포터 HBO 시리즈" },
  hpFetch,
);
assert.equal(hp.diagnostics.topic, "HBO Harry Potter");
assert.ok(hp.images.length >= 1, `공식 허용 목록 후보가 남는다: ${hp.images.length}건`);
assert.ok(!hp.images.some((i) => i.source === "Wikimedia Commons"), "위키미디어 임의 검색 제거");
assert.ok(!hp.images.some((i) => i.url.includes("shock")), "토큰 하나만 겹치는 결과 제외");

/* 후보가 전부 탈락하면 사유가 진단에 남는다 */
const noneFetch = async (url) => String(url).includes("commons.wikimedia.org")
  ? { ok: true, json: async () => ({ query: { pages: {} } }) }
  : { ok: true, text: async () => hpHtml };
const noneDiag = await searchBodyImagesWithDiagnostics({ title: "Zebra Quantum Bakery opening" }, noneFetch);
assert.equal(noneDiag.images.length, 0);
assert.match(noneDiag.diagnostics.reason, /탈락|0건/, "탈락 사유가 진단에 남는다");

/* id=55 재발: 요약의 부제 구간(Philosopher's Stone Episodes)이
   제목 작품명(HBO Harry Potter)을 밀어내 핵심 토큰이
   philosopher/stone/episodes가 되면 후보가 전부 탈락한다.
   작품명·브랜드가 핵심 토큰이어야 한다. */
import { topicTokensOf } from "../functions/api/admin/_web-research.js";
const hpSubtitle = {
  title: "HBO Harry Potter series retells the story",
  summary: "The first season adapts Harry Potter and the Philosopher's Stone across Eight Episodes with a new cast.",
  topic: "해리 포터 HBO 시리즈",
};
assert.equal(deriveSearchTopic(hpSubtitle), "HBO Harry Potter");
assert.deepEqual(topicTokensOf(hpSubtitle), ["hbo", "harry", "potter"]);
const hpHeadline = { title: "Harry Potter HBO Series Will Adapt Philosopher's Stone Across Eight Episodes", topic: "해리 포터 HBO 시리즈" };
assert.deepEqual(topicTokensOf(hpHeadline), ["harry", "potter", "hbo"]);
console.log("test_body_images token regression ok");
