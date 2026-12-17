import assert from "node:assert";
import { extractImages, repairDraftBasics, selectImages } from "../functions/api/admin/_draft-repair.js";

const images = [
  ...Array.from({ length: 6 }, (_, i) => ({ url: `https://cdn.example.com/a${i}.jpg`, alt: "공식 스크린샷 장면", source: "공식" })),
  { url: "https://media.other.com/b.jpg", alt: "다른 출처 공식 이미지", source: "다른 출처" },
  { url: "https://press.third.com/c.jpg", alt: "보도자료 공식 이미지", source: "보도자료" },
];
assert.equal(selectImages(images, 4).length, 4);
assert.ok(selectImages(images, 4).filter((i) => i.url.includes("example.com")).length <= 3);
assert.equal(extractImages('<meta property="og:image" content="/x.jpg"><img src="https://a.com/y.jpg" alt="장면 설명">', "https://site.com/post", "site").length, 2);
assert.equal(extractImages('<img src="https://a.com/p.jpg" alt="Dom Peppiatt avatar"><img class="author-avatar" src="https://a.com/q.jpg" alt="기자 사진">', "https://site.com/post", "site").length, 0, "avatar excluded");

/* 빈 껍데기 초안(스크린샷의 16/35 케이스)을 반복 변형해 기본기가
   항상 채워지는지 검증한다. */
for (let n = 0; n < 30; n++) {
  const out = repairDraftBasics(
    { title: `테스트 기사 ${n}`, body_markdown: "짧은 본문이다. ".repeat(5 + n), category: null, tags: [] },
    {
      summary: "요약 문장이다. ".repeat(4), category: "게임 소식",
      imageCandidates: images, sourceUrls: ["https://example.com/a", "https://other.com/b"],
      metrics: [{ label: "용량", value: "250GB" }, { label: "비교", value: "212GB" }],
    },
  );
  assert.equal(out.category, "게임 소식");
  assert.ok(out.tags.length >= 3 && out.tags.length <= 6, "tags");
  assert.ok((out.body_markdown.match(/^## /gm) || []).length >= 2, "headings");
  assert.ok((out.body_markdown.match(/!\[/g) || []).length >= 4, "images");
  assert.ok(out.body_markdown.includes("| 용량 | 250GB |"), "table");
  assert.ok(out.body_markdown.includes("https://example.com/a"), "source link");
  assert.ok(out.body_markdown.includes("이미지 출처"), "caption");
  assert.ok(!out.body_markdown.includes("편집 브리프"), "no brief");
}
const cleaned = repairDraftBasics({ title: "제목", category: "게임 소식", tags: ["a","b","c"], body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 문장으로 설명한다. ".repeat(10) + "\n\n## 독자 판단\n\n![Dom Peppiatt avatar](https://cdn.example.com/portrait.jpg)\n*Dom Peppiatt avatar. 이미지 출처: Eurogamer*" }, { imageCandidates: images, sourceUrls: ["https://example.com/a"] });
assert.ok(!cleaned.body_markdown.includes("avatar"), "avatar removed from body");
console.log("draft repair tests passed (30 variations)");

/* 게이트 기계 위반(제목 길이, summary 길이, 금지 표현, 본문 상한,
   독자 판단 질문)이 결정적으로 수리되는지 검증한다. */
const longBody = "## 핵심 사실\n\n" + "다양한 내용이 압도적인 규모로 확인됐다. ".repeat(120) + "\n\n## 독자 판단\n\n구매 전에 확인할 기준이 있다.";
const fitted = repairDraftBasics(
  { title: "짧은 제목", summary: "요약이다. ".repeat(40), category: "게임 소식", tags: ["a","b","c"], body_markdown: longBody },
  { imageCandidates: images, sourceUrls: ["https://example.com/a", "https://other.com/b"], metrics: [{label:"용량",value:"250GB"},{label:"비교",value:"212GB"}] },
);
assert.ok(fitted.title.length >= 35 && fitted.title.length <= 48, "title fitted: " + fitted.title.length);
assert.ok(fitted.summary.length >= 100 && fitted.summary.length <= 135, "summary fitted: " + fitted.summary.length);
assert.ok(!fitted.body_markdown.includes("다양한") && !fitted.body_markdown.includes("압도적인"), "forbidden cleaned");
assert.ok(fitted.body_markdown.trimEnd().endsWith("?") || fitted.body_markdown.includes("어떤 차이를 만들까?"), "reader question");
console.log("draft repair gate-fit tests passed");

/* 스크린샷 회귀: 표만 있는 섹션 + 단일 출처 이미지 4장 */
const shotBody = [
  "## 핵심 사실", "", "확인된 발표 내용을 문장으로 설명한다. ".repeat(8), "",
  "## 쇼케이스 공개작 정보 비교", "",
  "| 게임 | 플랫폼 | 출시 |", "| --- | --- | --- |", "| 후트 | PC, 콘솔 | 미정 |", "| 예시작 | PC | 2027년 |", "",
  "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6),
  ...Array.from({ length: 4 }, (_, i) => `\n![공개작 화면 장면 ${i}](https://assetsio.gnwcdn.com/a${i}.jpg)\n*공개작 화면. 이미지 출처: gnwcdn*`),
].join("\n");
const shot = repairDraftBasics(
  { title: "12월 쇼케이스 인디 게임 라인업 발표와 공개작 정보 비교", category: "게임 소식", tags: ["a", "b", "c"], body_markdown: shotBody },
  { imageCandidates: images, sourceUrls: ["https://example.com/a", "https://other.com/b"] },
);
const shotImgs = [...shot.body_markdown.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => new URL(m[1]).host);
assert.ok(shotImgs.filter((h) => h.includes("gnwcdn")).length / shotImgs.length <= 0.75, "single host rebalanced: " + shotImgs.join(","));
const compareSection = shot.body_markdown.split("## 쇼케이스 공개작 정보 비교")[1].split("##")[0];
assert.ok(compareSection.replace(/^\|.*$/gm, "").trim().length >= 40, "table-only section filled with prose");
console.log("draft repair screenshot regression passed");
