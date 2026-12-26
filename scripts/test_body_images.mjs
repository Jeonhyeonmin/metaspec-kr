/* 본문 이미지 검색·삽입 회귀 테스트.
   - Bing 이미지 결과 파싱과 주제 전체 구 관련성 필터
   - 장수 채우기 없음: 본문 내용과 직접 맞는 이미지만 삽입
   - 맞는 이미지가 없으면 넣지 않음 */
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

assert.equal(targetBodyImageCount(1000), 6, "목표 장수가 아니라 상한이다");
assert.equal(targetBodyImageCount(9000), 6);

/* 네트워크 없이 검색 경로 검증: 따옴표 쿼리와 관련성 필터 */
let seenUrl = "";
const fakeFetch = async (url) => { seenUrl = url; return { ok: true, text: async () => html }; };
const found = await searchBodyImages({ title: "Final Fantasy Resonance producer interview" }, fakeFetch);
assert.match(decodeURIComponent(seenUrl), /Final Fantasy Resonance (screenshot|gameplay|key art|trailer)/);
assert.equal(found.length, 1);
assert.ok(found[0].source, "출처명이 있다");

/* 본문 삽입: 장수를 채우지 않는다. alt 내용 단어가 본문 문단에
   실제로 있는 후보만 그 문단 뒤에 들어간다. */
const para = "Final Fantasy Resonance의 턴제 전투와 프로듀서 인터뷰를 다룬 충분히 긴 본문 문장이다. ".repeat(3);
const body = Array.from({ length: 12 }, (_, i) => para + i).join("\n\n");
const candidates = [
  { url: "https://cdn0.example.com/ffr-battle.jpg", alt: "Final Fantasy Resonance 턴제 전투 화면", source: "매체0", page_url: "https://example.com/final-fantasy-resonance-battle/" },
  { url: "https://cdn1.example.com/ffr.jpg", alt: "Final Fantasy Resonance 장면 설명", source: "매체1", page_url: "https://example.com/final-fantasy-resonance/" },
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
