/* 본문 이미지 검색·삽입 회귀 테스트.
   - Bing 이미지 결과 파싱과 주제 관련성 필터
   - 분량 기준 장수(3~6장)만큼 본문 산문 사이에 캡션·출처와 함께 삽입
   - 이미 있는 이미지·같은 캡션은 다시 넣지 않음 */
import assert from "node:assert";
import { parseBingImageResults, relevantImageResults, searchBodyImages, altFromPageUrl } from "../functions/api/admin/_body-images.js";
import { repairDraftBasics, targetBodyImageCount } from "../functions/api/admin/_draft-repair.js";

const html = `<a class="iusc" m="{&quot;purl&quot;:&quot;https://gamerant.com/final-fantasy-resonance-update/&quot;,&quot;murl&quot;:&quot;https://static0.gamerantimages.com/ffr.jpg&quot;}"></a>
<a class="iusc" m="{&quot;purl&quot;:&quot;https://shocks.example.com/resonance-coilovers/&quot;,&quot;murl&quot;:&quot;https://shocks.example.com/shock.jpg&quot;}"></a>`;
const parsed = parseBingImageResults(html);
assert.equal(parsed.length, 2);
assert.equal(parsed[0].url, "https://static0.gamerantimages.com/ffr.jpg");
const relevant = relevantImageResults(parsed, ["final", "fantasy", "resonance"]);
assert.equal(relevant.length, 1, "주제 토큰이 출처 페이지에 없는 결과는 걸러진다");
assert.match(altFromPageUrl("https://gamerant.com/final-fantasy-resonance-update/", "Final Fantasy Resonance"), /Final Fantasy Resonance/);

assert.equal(targetBodyImageCount(1000), 3);
assert.equal(targetBodyImageCount(3600), 4);
assert.equal(targetBodyImageCount(9000), 6);

/* 네트워크 없이 검색 경로 검증: 따옴표 쿼리와 관련성 필터 */
let seenUrl = "";
const fakeFetch = async (url) => { seenUrl = url; return { ok: true, text: async () => html }; };
const found = await searchBodyImages({ title: "Final Fantasy Resonance producer interview" }, fakeFetch);
assert.match(decodeURIComponent(seenUrl), /"Final Fantasy Resonance"/);
assert.equal(found.length, 1);
assert.ok(found[0].source, "출처명이 있다");

/* 본문 삽입: 3,600자 산문에 이미지 4장이 캡션·출처와 함께 들어간다 */
const para = "이 문단은 본문 산문으로 이미지 배치 위치를 확인하기 위한 충분히 긴 문장이다. ".repeat(4);
const body = Array.from({ length: 12 }, (_, i) => para + i).join("\n\n");
const candidates = Array.from({ length: 8 }, (_, i) => ({
  url: `https://cdn${i}.example.com/game-shot-${i}.jpg`,
  alt: `Final Fantasy Resonance 장면 설명 ${i}`,
  source: `매체${i}`,
}));
const out = repairDraftBasics(
  { title: "Final Fantasy Resonance 프로듀서 인터뷰", summary: "요약 문장이다. ".repeat(5), body_markdown: body, category: "트렌드", tags: [] },
  { imageCandidates: candidates, sourceUrls: [], sourceNames: {}, metrics: [] },
);
const inserted = [...out.body_markdown.matchAll(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g)];
assert.ok(inserted.length >= 3 && inserted.length <= 6, `이미지 ${inserted.length}장`);
assert.equal([...out.body_markdown.matchAll(/이미지 출처:/g)].length, inserted.length, "이미지마다 출처 표기");
assert.ok(!/(!\[[^\]]*\]\([^)]+\)\n\*[^*]*\*\n\n){3}/.test(out.body_markdown), "이미지가 몰리지 않는다");

/* 이미 기준 장수가 있으면 더 넣지 않는다 */
const again = repairDraftBasics(
  { title: "Final Fantasy Resonance 프로듀서 인터뷰", summary: "요약 문장이다. ".repeat(5), body_markdown: out.body_markdown, category: "트렌드", tags: [] },
  { imageCandidates: candidates, sourceUrls: [], sourceNames: {}, metrics: [] },
);
assert.equal([...again.body_markdown.matchAll(/!\[[^\]]*\]\(https?:\/\/[^)]+\)/g)].length, inserted.length);

console.log("test_body_images ok");
