/* 기사 출력 계약 회귀 테스트.
   오늘 터진 사례(Valve 무관 이미지, 지표·투표 채우기, 날짜 반복,
   캡션 채우기, 내부 표기 복제)가 조립 단계에서 버려지는지 고정한다. */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { BODY_CHARS, MIN_HEADINGS, MIN_SECTION_PROSE, normalizeArticleOutput, parseMarkdownSections } from "../functions/api/admin/_article-contract.js";
import { dataFeatureBlockers } from "../functions/api/admin/_data-features.js";

const allowedImages = new Set(["https://cdn.example.com/steam-next-fest.jpg"]);
const allowedSources = new Set(["https://store.steampowered.com/news/example"]);
const { output, errors, dropped } = normalizeArticleOutput({
  title: "밸브, 스팀 넥스트 페스트 대체 행사 개최를 개발자들에게 금지하다",
  sections: [
    {
      heading: "핵심 사실",
      paragraphs: [
        "밸브는 대체 행사 개최를 금지한다고 밝혔다. 핵심 지표 발표일인 2026년 12월 18일이다. 구독 정보는 None 등록작이다.",
        "밸브는 대체 행사 개최를 금지한다고 밝혔다. 핵심 지표 발표일인 2026년 12월 18일이다. 구독 정보는 None 등록작이다.",
      ],
      image: { url: "https://cdn.mos.cms.futurecdn.net/gta6.jpg", alt: "GTA 6", caption: "미디어 기사 아카이브 화면. 기사에서 다룬 발표와 함께 공개된 자료다.", source: "cdn.mos.cms.futurecdn.net" },
      chart: { title: "연도 비교", items: [{ label: "2026", value: 2026 }, { label: "2027", value: 2027 }, { label: "2028", value: 2028 }] },
      table: { headers: ["구분", "내용", "출처", "기준 시점", "비고"], rows: [["정책", "확인되지 않았다", "유로게이머", "2026년", "없음"]] },
    },
    {
      heading: "독자 판단",
      paragraphs: ["개발자는 공식 행사 부재 속에서 개별 스팀 페이지 최적화와 외부 채널 활용을 재고해야 한다."],
      image: { url: "https://cdn.example.com/steam-next-fest.jpg", alt: "스팀 넥스트 페스트 행사 배너", caption: "스팀 넥스트 페스트 행사 배너. 기사에서 다룬 발표와 함께 공개된 자료다. 이미지 출처: cdn.example.com", source: "Valve" },
    },
    { heading: "빈 섹션", paragraphs: [], image: { url: "https://cdn.example.com/steam-next-fest.jpg", alt: "x" } },
  ],
  reader_question: "밸브의 대체 행사 금지가 인디 개발자에게 도움이 되는가",
  sources: [
    { name: "Steam 공식 뉴스", url: "https://store.steampowered.com/news/example" },
    { name: "지어낸 출처", url: "https://fake.example.com/x" },
  ],
}, { allowedImageUrls: allowedImages, allowedSourceUrls: allowedSources, imageCandidates: [{ url: "https://cdn.example.com/steam-next-fest.jpg", alt: "스팀 넥스트 페스트 행사 배너", source: "Valve" }] });

assert.equal(errors.length, 0, JSON.stringify(errors));
assert.ok(!output.body_markdown.includes("gta6.jpg"), "무관 이미지 제거");
assert.ok(!output.body_markdown.includes("핵심 지표"), "내부 표기 제거");
assert.ok(!output.body_markdown.includes("None"), "빈 값 문자열 제거");
assert.ok(!output.body_markdown.includes("함께 공개된 자료"), "채우기 캡션 제거");
assert.ok(!/이미지 출처: cdn\./.test(output.body_markdown), "도메인 출처 제거");
assert.ok(!output.body_markdown.includes("```chart"), "연도 차트 제거");
assert.ok(!output.body_markdown.includes("| 구분 |"), "쓸모없는 표 제거");
assert.ok(!output.body_markdown.includes("fake.example.com"), "허용 목록 밖 출처 제거");
assert.ok(!output.body_markdown.includes("빈 섹션"), "산문 없는 섹션 제거");
assert.equal((output.body_markdown.match(/대체 행사 개최를 금지한다고 밝혔다/g) || []).length, 1, "중복 문단 제거");
assert.ok(output.body_markdown.includes("밸브의 대체 행사 금지가 인디 개발자에게 도움이 되는가?"), "독자 질문 조립");
assert.ok(dropped.length >= 4, "버린 항목 기록: " + dropped.join(","));

/* 투표·지표가 없어도 차단하지 않는다. 개수 채우기 강제 제거. */
assert.ok(!dataFeatureBlockers({}).some((b) => b.code === "data_poll"), "poll 강제 없음");
assert.ok(!dataFeatureBlockers({}).some((b) => b.code === "data_metrics"), "지표 개수 강제 없음");

/* 구형 마크다운도 섹션으로 파싱해 같은 조립을 거친다. */
const legacy = parseMarkdownSections("## 핵심 사실\n\n본문이다.\n\n## 독자 판단\n\n판단이다.");
assert.equal(legacy.length, 2);
assert.equal(legacy[0].heading, "핵심 사실");

/* 단일 규칙 원천과 Python 게이트 미러 대조. */
const py = readFileSync(new URL("./post_rules.py", import.meta.url), "utf8");
for (const [cat, [low]] of Object.entries(BODY_CHARS)) {
  assert.ok(py.includes("EDITORIAL_POLICY") && py.includes("editorial-policy.json"), "post_rules.py 공통 정책 파일");
  assert.equal(low, 3000, `BODY_CHARS ${cat} 하한은 정책 파일 기준`);
  assert.ok(py.includes(`"${cat}": ${MIN_HEADINGS[cat]}`), `post_rules.py MIN_HEADINGS ${cat}`);
  assert.ok(py.includes(`"${cat}": ${MIN_SECTION_PROSE[cat]}`), `post_rules.py MIN_SECTION_PROSE ${cat}`);
}
console.log("article contract regression ok");
