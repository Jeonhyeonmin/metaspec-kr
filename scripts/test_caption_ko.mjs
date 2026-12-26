import assert from "node:assert/strict";
import { koreanCaption, isKoreanText } from "../functions/api/admin/_caption-ko.js";
import { normalizeImageMetadata, repairDraftBasics } from "../functions/api/admin/_draft-repair.js";

const title = "HBO 해리 포터 시리즈, 기존 영화와 무엇이 달라지나";

/* id=55 영어 캡션이 한국어로 바뀐다 */
const cases = [
  "Harry Potter Fans Wild Hbo",
  "Hbos Harry Potter First Reactions Call The Series Excellent With",
  "Hbo Harry Potter Series Reviews Critics",
  "Harry Potter First Reaction Praise Hbo Series Magic Is Back",
  "Hbo Harry Potter Series Draws Early Criticism Blending Real World",
  "Harry Potter Series Differences Tracker",
];
const captions = cases.map((c) => koreanCaption(c, { title }));
for (const cap of captions) {
  assert.ok(isKoreanText(cap), `한국어 캡션이 아님: ${cap}`);
  assert.ok(!/Fans|Reactions|Reviews|Differences/.test(cap), `영어 제목이 남음: ${cap}`);
}
assert.match(captions[0], /팬들의 반응/);
assert.match(captions[5], /차이점/);

/* 이미 한국어인 캡션은 그대로 둔다 */
assert.equal(
  koreanCaption("호그와트행 열차가 플랫폼에 들어오는 장면", { title }),
  "호그와트행 열차가 플랫폼에 들어오는 장면",
);

/* 기존 초안 본문의 영어 캡션도 수리에서 한국어로 바뀐다 */
const body = [
  "## 초기 반응",
  "",
  "본문 문단이다. ".repeat(10),
  "",
  "![Harry Potter Fans Wild Hbo](https://example.com/a.jpg)",
  "*Harry Potter Fans Wild Hbo. 이미지 출처: Aol*",
  "",
  "![Hbo Harry Potter Series Reviews Critics](https://example.com/b.jpg)",
  "*Hbo Harry Potter Series Reviews Critics. 이미지 출처: Ibtimes Com*",
].join("\n");
const repaired = normalizeImageMetadata(body, { title });
assert.ok(!/^\*[^*\n]*Fans Wild/m.test(repaired), repaired);
assert.ok(!/^\*[^*\n]*Reviews Critics/m.test(repaired), repaired);
assert.match(repaired, /팬들의 반응을 전한 보도 사진\. 이미지 출처: Aol/);
assert.match(repaired, /초기 반응을 다룬 보도 사진/);

/* 캡션 없는 이미지도 한국어 캡션이 붙는다 */
const out = repairDraftBasics(
  { title, category: "게임 소식", body_markdown: "## 섹션\n\n" + "본문이다. ".repeat(60) + "\n\n![Harry Potter cast official stills](https://example.com/c.jpg)\n" },
  { title },
);
assert.match(out.body_markdown, /이미지 출처:/);
assert.ok(!/\*Harry Potter cast/.test(out.body_markdown), out.body_markdown);

/* 조사 오류: 받침 있는 말 뒤에는 "과", 없으면 "와" */
assert.equal(
  koreanCaption("세계관의 확장과 팬덤의 반응와 관련해 공개된 자료 사진", { title }),
  "세계관의 확장과 팬덤의 반응과 관련해 공개된 자료 사진",
);
/* 섹션 맥락 캡션에도 주어(작품명)가 들어가 주제 판정에서
   탈락하지 않는다. 조사 오류(반응와)도 없어야 한다. */
const headingCap = koreanCaption("", { title, heading: "세계관의 확장과 팬덤의 반응" });
assert.match(headingCap, /해리 포터/);
assert.ok(!/반응와/.test(headingCap), headingCap);
assert.match(koreanCaption("", { title, heading: "기존 영화와의 차이" }), /해리 포터/);

/* 조사: 받침 있는 주어 뒤 목적격은 "을" (id=55 기준를 오류) */
assert.equal(
  koreanCaption("Hbo Harry Potter Series Draws Early Criticism", { title: "마법 세계의 새 기준, HBO 해리 포터 시리즈" }),
  "마법 세계의 새 기준을 둘러싼 우려와 반응을 다룬 보도 사진",
);
assert.equal(
  koreanCaption("마법 세계의 새 기준를 둘러싼 우려와 반응을 다룬 보도 사진", { title }),
  "마법 세계의 새 기준을 둘러싼 우려와 반응을 다룬 보도 사진",
);

/* alt 한국어화 + 원본 제목 증거 보존, 적합 이미지 과잉 제거 방지 */
const six = ["## 마법 세계의 새 기준", "", "본문 문단이다. ".repeat(10), "",
  ...cases.map((c, i) => `![${c}](https://cdn.example.com/photo-${i}.jpg)\n*${c}. 이미지 출처: Example${i}*\n`),
].join("\n");
const sixFixed = normalizeImageMetadata(six, { title, topic: "HBO Harry Potter" });
const altLines = [...sixFixed.matchAll(/^!\[([^\]]*)\]\(([^)]+)\)$/gm)];
assert.equal(altLines.length, 6, sixFixed);
for (const [, alt, dest] of altLines) {
  assert.ok(isKoreanText(alt), `alt가 한국어가 아님: ${alt}`);
  assert.match(dest, /"[^"]*Harry Potter[^"]*"/, `원본 제목 증거 없음: ${dest}`);
}
assert.ok(!/기준를/.test(sixFixed), sixFixed);
/* 멱등: 다시 수리해도 alt·증거가 그대로다 */
assert.equal(normalizeImageMetadata(sixFixed, { title, topic: "HBO Harry Potter" }), sixFixed);

console.log("test_caption_ko 통과");
