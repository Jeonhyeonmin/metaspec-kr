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
assert.match(koreanCaption("", { title, heading: "세계관의 확장과 팬덤의 반응" }), /반응과 관련해/);
assert.match(koreanCaption("", { title, heading: "기존 영화와의 차이" }), /차이와 관련해/);

console.log("test_caption_ko 통과");
