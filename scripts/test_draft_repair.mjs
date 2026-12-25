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
  assert.ok((out.body_markdown.match(/!\[/g) || []).length >= 1 && (out.body_markdown.match(/!\[/g) || []).length <= 6, "body images mixed in by length");
  assert.ok(!out.body_markdown.includes("기사에서 다룬 발표와 함께 공개된 자료다"), "no caption filler");
  assert.ok(out.body_markdown.includes("| 용량 | 250GB |"), "table");
  assert.ok(out.body_markdown.includes("https://example.com/a"), "source link");
  assert.ok(out.body_markdown.includes("이미지 출처"), "caption");
  assert.ok(!out.body_markdown.includes("편집 브리프"), "no brief");
}
const cleaned = repairDraftBasics({ title: "제목", category: "게임 소식", tags: ["a","b","c"], body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 문장으로 설명한다. ".repeat(10) + "\n\n## 독자 판단\n\n![Dom Peppiatt avatar](https://cdn.example.com/portrait.jpg)\n*Dom Peppiatt avatar. 이미지 출처: Eurogamer*" }, { imageCandidates: images, sourceUrls: ["https://example.com/a"] });
assert.ok(!cleaned.body_markdown.includes("avatar"), "avatar removed from body");
console.log("draft repair tests passed (30 variations)");

/* 제목·요약·독자 질문은 상투 문구로 채우지 않는다. 짧은 제목과
   질문 없는 독자 판단은 그대로 남아 게이트가 막고 AI가 다시 쓴다. */
const longBody = "## 핵심 사실\n\n" + "다양한 내용이 압도적인 규모로 확인됐다. ".repeat(120) + "\n\n## 독자 판단\n\n구매 전에 확인할 기준이 있다.";
const fitted = repairDraftBasics(
  { title: "짧은 제목", summary: "요약이다. ".repeat(40), category: "게임 소식", tags: ["a","b","c"], body_markdown: longBody },
  { imageCandidates: images, sourceUrls: ["https://example.com/a", "https://other.com/b"], metrics: [{label:"용량",value:"250GB"},{label:"비교",value:"212GB"}] },
);
assert.equal(fitted.title, "짧은 제목", "title not padded with filler: " + fitted.title);
assert.ok(fitted.summary.length >= 100 && fitted.summary.length <= 135, "summary fitted: " + fitted.summary.length);
assert.ok(!fitted.body_markdown.includes("다양한") && !fitted.body_markdown.includes("압도적인"), "forbidden cleaned");
const fittedReader = fitted.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0];
assert.ok(!fittedReader.trimEnd().endsWith("?"), "reader question not invented: " + fittedReader.slice(-80));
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
assert.equal(shotImgs.length, 3, "single host surplus dropped, not replaced with other-source filler: " + shotImgs.join(","));
/* 산문 없는 섹션은 상투 산문으로 채우지 않고 소제목만 걷어낸다.
   표는 앞 섹션에 합쳐져 남는다(id=33 empty_section 반복 차단). */
assert.ok(!shot.body_markdown.includes("## 쇼케이스 공개작 정보 비교"), "empty section heading dropped, not filled");
assert.ok(shot.body_markdown.includes("| 후트 | PC, 콘솔 | 미정 |"), "table kept after heading drop");
console.log("draft repair screenshot regression passed");

/* 스크린샷 회귀(33/35): 유로게이머 인용 + generic 출처 라벨.
   출처 라벨은 수리되고, 독자 질문은 지어내지 않는다. */
const { criticalReviewChecks } = await import("../functions/api/admin/agents/_editorial-contract.js");
const gateBody = [
  "## 핵심 사실", "", "유로게이머 보도에 따르면 번지 출신 개발자가 합류했다. " + "확인된 사실을 문장으로 설명한다. ".repeat(40), "",
  "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6), "",
  "## 출처", "", "- [원본 출처 1](https://www.eurogamer.net/news/example)",
].join("\n");
const gateFixed = repairDraftBasics(
  { title: "Methodical Games, 번지 출신 13년 경력자 영입 발표와 핵심 내용", category: "게임 소식", tags: ["a", "b", "c"], summary: "요약 문장이다. ".repeat(12), body_markdown: gateBody },
  { imageCandidates: images, sourceUrls: ["https://www.eurogamer.net/news/example"] },
);
const gateReader = gateFixed.body_markdown.split("## 독자 판단")[1].split("## 출처")[0];
assert.ok(!gateReader.trimEnd().endsWith("?"), "reader question not invented before source section");
assert.ok(gateFixed.body_markdown.includes("[유로게이머 Eurogamer](https://www.eurogamer.net/news/example)"), "source media label");
assert.equal(criticalReviewChecks(gateFixed).source_issues.length, 0, "no source_mismatch after repair");
/* 독자 판단 섹션이 없으면 상투 섹션을 만들지 않는다 */
const noReader = repairDraftBasics(
  { title: "Methodical Games, 번지 출신 13년 경력자 영입 발표와 핵심 내용", category: "게임 소식", tags: ["a", "b", "c"], summary: "요약 문장이다. ".repeat(12), body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 문장으로 설명한다. ".repeat(60) },
  { imageCandidates: images, sourceUrls: ["https://www.eurogamer.net/news/example"] },
);
assert.ok(!noReader.body_markdown.includes("## 독자 판단"), "reader section not invented");
console.log("draft repair gate blockers regression passed");

/* 회귀(35/35 반려): AI가 재료에 없던 스토어 링크를 지어 넣고, 등록
   출처 링크에는 추적 파라미터를 붙인 경우. 수리 후 미등록 링크는
   텍스트만 남고, 등록 링크는 정확한 등록 URL로 맞춰져야 한다. */
const inventedBody = [
  "## 핵심 사실", "",
  "PC 게이머 보도에 따르면 겨울 할인이 시작됐다. " + "확인된 사실을 문장으로 설명한다. ".repeat(40),
  "[스팀 상점 페이지](https://store.steampowered.com/sale/winter)에서 가격을 확인할 수 있고, [PC 게이머 원문](https://www.pcgamer.com/games/example/?utm_source=feed)도 같은 내용을 전한다.",
  "", "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6), "",
  "## 출처", "", "- [스팀 공식](https://store.steampowered.com/)", "- [원본 출처 2](https://invented.example.com/fake)",
].join("\n");
const inventedFixed = repairDraftBasics(
  { title: "2026 Steam 겨울 할인 개막 주요 게임 가격 비교와 핵심 내용", category: "게임 소식", tags: ["a", "b", "c"], summary: "요약 문장이다. ".repeat(12), body_markdown: inventedBody },
  { imageCandidates: images, sourceUrls: ["https://www.pcgamer.com/games/example", "https://www.polygon.com/example", "https://www.gamespot.com/example", "https://www.eurogamer.net/example"] },
);
assert.ok(!inventedFixed.body_markdown.includes("store.steampowered.com"), "invented store link stripped");
assert.ok(!inventedFixed.body_markdown.includes("invented.example.com"), "invented source list link stripped");
assert.ok(inventedFixed.body_markdown.includes("스팀 상점 페이지"), "link text preserved");
assert.ok(!inventedFixed.body_markdown.includes("utm_source"), "tracking param normalized to registered url");
assert.ok(inventedFixed.body_markdown.includes("(https://www.pcgamer.com/games/example)"), "registered url exact");
for (const u of ["https://www.polygon.com/example", "https://www.gamespot.com/example", "https://www.eurogamer.net/example"]) {
  assert.ok(inventedFixed.body_markdown.includes(`(${u})`), "cross source listed: " + u);
}
const inventedLinks = [...inventedFixed.body_markdown.matchAll(/(?<!!)\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
const allowedSet = new Set(["https://www.pcgamer.com/games/example", "https://www.polygon.com/example", "https://www.gamespot.com/example", "https://www.eurogamer.net/example"]);
assert.ok(inventedLinks.every((u) => allowedSet.has(u)), "all body links registered: " + inventedLinks.join(","));
console.log("draft repair unregistered source link regression passed");

/* 스크린샷 회귀: 추적 픽셀·자리표시자 이미지, 크기 변형 중복,
   할인율 없는 표와 전 행 동일 비고, 출처 중복. */
const saleBody = [
  "## 핵심 사실", "", "겨울 할인이 시작됐다. " + "확인된 사실을 문장으로 설명한다. ".repeat(40), "",
  "![겨울 할인 메인 배너 화면](https://cdn.example.com/banner-2560-80.jpg)", "*메인 배너. 이미지 출처: example.com*", "",
  "![겨울 할인 추천 이미지 화면](https://cdn.example.com/banner-1200-80.jpg)", "*추천 이미지. 이미지 출처: example.com*", "",
  "![통계 지표 화면](https://sb.scorecardresearch.com/p/?c1=2&c2=1)", "*트래픽 측정. 이미지 출처: example.com*", "",
  "![행사 안내 이미지 화면](https://www.example.com/SPONSORED_IMAGE_URL)", "*행사 안내. 이미지 출처: example.com*", "",
  "| 게임명 | 정가 (USD) | 할인가 (USD) | 할인율 및 비고 |", "| --- | --- | --- | --- |",
  "| A Game | $40.00 | $4.00 | GameSpot 추천 목록 |",
  "| B Game | $25.00 | $7.49 | GameSpot 추천 목록 |",
  "| C Game | $25.00 | $20.00 | GameSpot 추천 목록 |", "",
  "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6), "",
  "## 출처", "", "- [GameSpot](https://www.gamespot.com/example)", "- Steam 공식 스토어", "- [Steam 공식 스토어](https://store.steampowered.com/news/example)",
].join("\n");
assert.equal(extractImages('<img src="https://sb.scorecardresearch.com/p/?c1=2"><img src="https://a.com/SPONSORED_IMAGE_URL"><img src="https://a.com/real.jpg" alt="실제 장면 설명">', "https://site.com/post", "site").length, 1, "tracking/placeholder images excluded");
assert.equal(extractImages('<img src="https://images.purexbox.com/564ddf12420ad/1280x720.jpg" alt="캐릭터 일러스트 장면">', "https://site.com/post", "site").length, 0, "purexbox image host excluded (broken on reader devices)");
const saleFixed = repairDraftBasics(
  { title: "2026 Steam 겨울 할인 개막 주요 게임 가격 비교와 핵심 내용", category: "게임 소식", tags: ["a", "b", "c"], summary: "요약 문장이다. ".repeat(12), body_markdown: saleBody },
  { imageCandidates: images, sourceUrls: ["https://www.gamespot.com/example", "https://store.steampowered.com/news/example"] },
);
assert.ok(!saleFixed.body_markdown.includes("scorecardresearch"), "tracking pixel removed");
assert.ok(!saleFixed.body_markdown.includes("SPONSORED_IMAGE_URL"), "placeholder image removed");
assert.equal((saleFixed.body_markdown.match(/banner-/g) || []).length, 1, "size variant duplicate removed");
assert.ok(saleFixed.body_markdown.includes("90% 할인, $36.00 절약"), "discount rate computed");
assert.ok(saleFixed.body_markdown.includes("70% 할인, $17.51 절약"), "discount rate computed 2");
assert.ok(!saleFixed.body_markdown.includes("GameSpot 추천 목록"), "repeated note replaced");
assert.ok(/```chart/.test(saleFixed.body_markdown), "chart inserted from table");
assert.equal((saleFixed.body_markdown.match(/Steam 공식 스토어/g) || []).length, 1, "source deduped");
console.log("draft repair sale screenshot regression passed");

/* 회귀: 독자 판단 질문이 마지막 줄이 아니거나 다른 섹션에만 있거나
   굵은 글씨·투표에만 있으면 수정해도 reader_question·data_poll
   차단이 남았다. 이미 있는 질문은 독자 판단 마지막 줄로 모으고,
   질문이 아예 없으면 지어내지 않는다. */
{
  const readerProse = "구매 전에 확인할 기준이 있다. ".repeat(6);
  const mk = (reader, extra = "") => repairDraftBasics({
    title: "테스트 게임 신작 발표와 핵심 내용 정리", category: "게임 소식", tags: ["a", "b", "c"],
    summary: "요약 문장이다. ".repeat(12),
    body_markdown: ["## 핵심 사실", "", "확인된 사실을 문장으로 설명한다. ".repeat(40), "",
      "## 독자 판단", "", reader, "", extra, "## 출처", "", "- [예시](https://example.com/a)"].join("\n"),
  }, { imageCandidates: images, sourceUrls: ["https://example.com/a"], pollQuestion: "투표 질문으로 지금 사도 되는가?" });
  const readerTail = (out) => out.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0].trimEnd();
  const questionCount = (out) => out.body_markdown.split("\n").filter((l) => l.trim().endsWith("?")).length;
  for (const [name, out] of Object.entries({
    notLast: mk("지금 사도 되는가?\n\n" + readerProse),
    outside: mk(readerProse, "## 남은 확인 사항\n\n후속 발표를 기다리겠는가?\n"),
    bold: mk(readerProse + "\n\n**지금 사도 되는가?**"),
    duplicate: mk("첫 번째로 지금 사도 되는가?\n\n" + readerProse + "\n\n후속 발표를 기다리겠는가?"),
    pollOnly: mk(readerProse),
  })) {
    assert.ok(readerTail(out).endsWith("?"), name + " reader question last: " + readerTail(out).slice(-80));
    assert.equal(questionCount(out), 1, name + " exactly one question");
  }
  assert.ok(readerTail(mk(readerProse)).endsWith("투표 질문으로 지금 사도 되는가?"), "poll question moved into body");
  const noQuestion = repairDraftBasics({
    title: "테스트 게임 신작 발표와 핵심 내용 정리", category: "게임 소식", tags: ["a", "b", "c"],
    summary: "요약 문장이다. ".repeat(12),
    body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 문장으로 설명한다. ".repeat(40) + "\n\n## 독자 판단\n\n" + readerProse,
  }, { imageCandidates: images, sourceUrls: ["https://example.com/a"] });
  assert.ok(!readerTail(noQuestion).endsWith("?"), "question not invented when none exists");
  console.log("draft repair reader question regression passed");
}

/* 회귀(id=27): 주요 섹션이 ###로 내려가고 부제가 붙으면
   heading_level 차단이 수리로 풀리지 않았고, 개방형 독자 질문에
   그렇다/아니다 투표가 붙어 poll_option_mismatch가 남았다.
   소제목은 ##로 올리고 질문은 예/아니오 형태로 바꿔야 한다.
   왜·언제·누가 같은 의문 부사가 든 질문도 의문사만 걷어내고
   술어를 맞춰 변환한다. 그대로 두면 AI가 그 형태로 다시 쓸
   때마다 차단이 반복된다. */
{
  const { normalizeMajorHeadings, toYesNoQuestion, relocateDataBlocks } =
    await import("../functions/api/admin/_draft-repair.js");
  const body = [
    "## 핵심 사실", "", "확인된 사실을 문장으로 설명한다. ".repeat(30), "",
    "### 데이터로 본 차이와 영화 프로젝트 주요 지표 비교", "",
    "수치를 비교하면 차이가 드러난다. ".repeat(10), "",
    "### 세부 지표", "", "| 항목 | 수치 |", "| --- | --- |", "| 개봉 연도 | 2027년 |", "",
    "## 독자 판단", "", "판단 기준을 확인했다. ".repeat(8), "",
    "실사 영화 예고편은 어떤 영향을 미칠 것인가?", "",
    "## 출처", "", "- [예시](https://example.com/a)",
  ].join("\n");
  const fixed = repairDraftBasics({
    title: "테스트 게임 실사 영화 예고편 공개 일정 발표", category: "게임 소식", tags: ["a", "b", "c"],
    summary: "요약 문장이다. ".repeat(12), body_markdown: body,
  }, { imageCandidates: images, sourceUrls: ["https://example.com/a"] });
  assert.ok(fixed.body_markdown.includes("## 데이터로 본 차이와 영화 프로젝트 주요 지표 비교"),
    "major heading promoted: " + fixed.body_markdown.match(/^#{1,6} .*$/gm).join(" / "));
  assert.ok(!/^#{3,6}\s+(핵심 사실|왜 이슈인가|데이터로 본 차이|독자 판단|출처|남은 확인 사항)/m.test(fixed.body_markdown),
    "no major section below ##");
  assert.ok(!fixed.body_markdown.includes("### 세부 지표"), "table-only sub heading dropped (empty_section)");
  assert.ok(fixed.body_markdown.includes("| 개봉 연도 | 2027년 |"), "table kept after sub heading drop");
  const readerTail = fixed.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0].trimEnd();
  assert.ok(readerTail.endsWith("실사 영화 예고편은 영향을 미칠 것으로 보는가?"),
    "open question converted: " + readerTail.slice(-80));
  assert.equal(toYesNoQuestion("어떠한 변화를 가져올 것인가?"), "변화를 가져올 것으로 보는가?");
  assert.equal(toYesNoQuestion("팬들은 어떻게 반응할 것인가?"), "팬들은 반응할 것으로 보는가?");
  assert.equal(toYesNoQuestion("무엇을 기대할 수 있는가?"), "기대할 수 있는가?");
  assert.equal(toYesNoQuestion("왜 지금 예고편을 공개하는가?"), "지금 예고편을 공개할 것으로 보는가?");
  assert.equal(toYesNoQuestion("언제 예고편이 공개될 것인가?"), "예고편이 공개될 것으로 보는가?");
  assert.equal(toYesNoQuestion("누가 링크를 맡을 것인가?"), "링크를 맡을 것으로 보는가?");
  assert.equal(toYesNoQuestion("얼마나 흥행할 것인가?"), "흥행할 것으로 보는가?");
  assert.equal(toYesNoQuestion("무엇이 달라질 것인가?"), "달라질 것으로 보는가?");
  /* 아크 레이더스 id=43: 무엇만 걷어내 "이유가 라고 생각하십니까?"가 되면 안 된다. */
  assert.equal(toYesNoQuestion("아크 레이더스의 대규모 업데이트 이후 이탈률이 높은 이유가 무엇이라고 생각하십니까?"),
    "아크 레이더스의 대규모 업데이트 이후 이탈률이 높은 이유가 있다고 보는가?");
  assert.equal(toYesNoQuestion("핵심은 무엇으로 보는가?"), "핵심은 있다고 보는가?");
  assert.equal(toYesNoQuestion("주목할 점은 무엇인가?"), "주목할 점은 있다고 보는가?");
  assert.equal(toYesNoQuestion("예고편은 어떤 반응을 얻을 수 있을까?"), "예고편은 반응을 얻을 수 있다고 보는가?");
  assert.equal(toYesNoQuestion("팬들은 어떤 반응을 보일까?"), "팬들은 반응을 보일 것으로 보는가?");
  assert.equal(toYesNoQuestion("지금 사도 되는가?"), "지금 사도 되는가?", "yes/no question untouched");
  /* 부제 붙은 데이터 섹션도 표 재배치 대상이다. */
  const misplaced = [
    "## 데이터로 본 차이와 주요 지표 비교", "", "수치 설명 문장이다. ".repeat(5), "",
    "## 독자 판단", "", "판단 문장이다. ".repeat(5), "",
    "| 항목 | 수치 |", "| --- | --- |", "| 개봉 연도 | 2027년 |", "",
    "기다리겠는가?",
  ].join("\n");
  const relocated = relocateDataBlocks(misplaced);
  assert.ok(relocated.split("## 독자 판단")[0].includes("| 개봉 연도 | 2027년 |"),
    "table relocated into subtitled data section");
  assert.equal(normalizeMajorHeadings("```\n### 데이터로 본 차이\n```"), "```\n### 데이터로 본 차이\n```",
    "fenced heading untouched");
  console.log("draft repair heading/poll regression passed");
}

/* 회귀(id=27 차단 4건): 새 게이트 규칙(caption_alt_same·
   date_repeat)이 기존 초안을 잡았는데 수리가 풀지 못해 게이트를
   다시 눌러도 차단이 남았다. alt와 같은 캡션은 공개 맥락 문장을
   붙이고, 같은 날짜 반복은 첫 등장만 남겨야 한다. */
{
  const { dedupeRepeatedDates, repairCaptionAltSame, toYesNoQuestion } =
    await import("../functions/api/admin/_draft-repair.js");
  const captionBody = "![영화 제작 현장과 관련된 초기 시각 자료의 한 장면](https://cdn.example.com/zelda.jpg)\n*영화 제작 현장과 관련된 초기 시각 자료의 한 장면. 이미지 출처: Eurogamer*";
  const captionFixed = repairCaptionAltSame(captionBody);
  assert.ok(!captionFixed.includes("기사에서 다룬 발표와 함께 공개된 자료다"),
    "caption filler not added: " + captionFixed);
  const dateBody = [
    "닌텐도는 2026년 12월 18일 예고편 공개 일정을 발표했다.",
    "2026년 12월 18일 발표에 따르면 전용 다이렉트에서 공개된다.",
    "팬들은 2026년 12월 18일 이후 공개될 예고편을 기다리고 있다.",
    "2026-12-18 보도도 같은 일정을 전했다.",
    "| 발표 | 2026년 12월 18일 |",
  ].join("\n");
  const dateFixed = dedupeRepeatedDates(dateBody);
  const remaining = (dateFixed.match(/2026년 12월 18일|2026-12-18/g) || []).length;
  assert.ok(remaining < 3, "repeated date deduped below gate threshold: " + remaining + "\n" + dateFixed);
  assert.ok(dateFixed.includes("| 발표 | 2026년 12월 18일 |"), "table date kept as data");
  assert.equal(toYesNoQuestion("어떤 평가를 받는가?"), "평가를 받는다고 보는가?");
  assert.equal(toYesNoQuestion("어떤 모습으로 공개될지?"), "모습으로 공개될 것으로 보는가?");
  assert.equal(toYesNoQuestion("무엇보다 예고편이 기대를 충족할 것인가?"), "예고편이 기대를 충족할 것으로 보는가?");
  assert.equal(toYesNoQuestion("원작을 왜곡하지 않을 것으로 보는가?"), "원작을 왜곡하지 않을 것으로 보는가?",
    "compound word 왜곡 is not an open question");
  console.log("draft repair id27 blockers regression passed");
}

/* 회귀(id=27 재발): 캡션 형식이 조금만 달라도(링크 이미지·제목
   속성·인용 캡션) 수리가 건너뛰었고, 날짜는 표·제목·캡션까지
   합치면 산문만 줄여도 3회가 남아 차단이 반복됐다. 게이트와
   같은 범위로 캡션을 찾고, 날짜는 전체 등장 횟수로 줄인다. */
{
  const { dedupeRepeatedDates, repairCaptionAltSame } =
    await import("../functions/api/admin/_draft-repair.js");
  const alt = "영화 제작 현장과 관련된 초기 시각 자료의 한 장면";
  for (const variant of [
    `[![${alt}](https://cdn.example.com/a.jpg)](https://example.com)\n*${alt}. 이미지 출처: Eurogamer*`,
    `  ![${alt}](https://cdn.example.com/a.jpg "제목")\n> *${alt}. 이미지 출처: Eurogamer*`,
    `본문 문장 ![${alt}](https://cdn.example.com/a.jpg) 뒤 문장\n\n*${alt}. 이미지 출처: [Eurogamer](https://eurogamer.net/x)*`,
  ]) {
    assert.ok(!repairCaptionAltSame(variant).includes("기사에서 다룬 발표와 함께 공개된 자료다"),
      "caption variant filler not added: " + variant);
  }
  const dateBody = [
    "## 2026년 12월 18일 발표 내용", "",
    "닌텐도는 2026년 12월 18일 예고편 공개 일정을 발표했다.",
    "2026년 12월 18일 발표에 따르면 전용 다이렉트에서 공개된다.", "",
    "| 항목 | 수치 |", "| --- | --- |",
    "| 발표 | 2026년 12월 18일 |", "| 보도 | 2026-12-18 |",
    "![장면](https://cdn.example.com/a.jpg)",
    "*2026년 12월 18일 공개된 장면. 이미지 출처: Eurogamer*",
  ].join("\n");
  const fixed = dedupeRepeatedDates(dateBody);
  const remaining = (fixed.match(/2026년 12월 18일|2026-12-18/g) || []).length;
  assert.ok(remaining < 3, "date total incl table/heading/caption below threshold: " + remaining + "\n" + fixed);
  console.log("draft repair id27 variant regression passed");
}

/* 회귀(id=27 날짜 재발): 이미지·출처 URL 경로 속 날짜까지 게이트가
   세면 보이는 날짜를 줄여도 차단이 남고, 수리가 URL을 바꾸면 링크가
   깨진다. URL 날짜는 세지 않고 그대로 두며, alt·캡션의 보이는
   날짜는 전체 횟수 기준으로 줄여야 한다. */
{
  const { dedupeRepeatedDates } = await import("../functions/api/admin/_draft-repair.js");
  const dateBody = [
    "닌텐도는 2026년 12월 18일 예고편 공개 일정을 발표했다.",
    "2026년 12월 18일 발표에 따르면 전용 다이렉트에서 공개된다.",
    "| 발표 | 2026년 12월 18일 |",
    "![2026년 12월 18일 공개 장면](https://cdn.example.com/2026-12-18/zelda.jpg)",
    "*2026년 12월 18일 공개된 장면. 이미지 출처: Eurogamer*",
    "- [Eurogamer](https://www.eurogamer.net/news/2026-12-18-zelda-trailer)",
  ].join("\n");
  const fixed = dedupeRepeatedDates(dateBody);
  const visible = fixed.replace(/https?:\/\/[^\s)]+/g, "");
  const remaining = (visible.match(/2026년 12월 18일|2026-12-18/g) || []).length;
  assert.ok(remaining < 3, "visible date below threshold despite URL dates: " + remaining + "\n" + fixed);
  assert.ok(fixed.includes("https://cdn.example.com/2026-12-18/zelda.jpg"), "image URL date untouched");
  assert.ok(fixed.includes("https://www.eurogamer.net/news/2026-12-18-zelda-trailer"), "source URL date untouched");
  console.log("draft repair id27 url-date regression passed");
}

/* 회귀(2026-12-19 Valve·젤다 기사): 출처 페이지 추천 썸네일·메뉴
   아이콘·뉴스레터 그림이 후보에 섞이고 장수 강제가 본문에 넣었다.
   og:image와 주제 단어가 걸리는 이미지만 후보로 남아야 한다. */
{
  const { repairCaptionAltSame } = await import("../functions/api/admin/_draft-repair.js");
  const html = [
    '<meta property="og:image" content="https://cdn.example.com/valve-next-fest.jpg">',
    '<header><img src="https://cdn.example.com/menu-icon.png" alt="menu"></header>',
    '<aside><img src="https://cdn.mos.cms.futurecdn.net/gta6.jpg" alt="Grand Theft Auto 6 artwork"></aside>',
    '<img src="https://www.eurogamer.net/static/abc/vendor/img/smart-slot-signup.png" alt="cartoon planet">',
    '<img src="https://cdn.example.com/ps5-xbox.jpg" alt="PS5 and Xbox consoles">',
    '<img src="https://cdn.example.com/steam-next-fest-demo.jpg" alt="Steam Next Fest demo page">',
    '<img class="related-thumb" src="https://cdn.example.com/zelda.jpg" alt="Zelda artwork">',
  ].join("");
  const picked = extractImages(html, "https://www.gamesradar.com/valve-steam-next-fest/", "gamesradar.com", "Valve cancels Steam Next Fest replacement event");
  assert.deepEqual(picked.map((i) => i.url), [
    "https://cdn.example.com/valve-next-fest.jpg",
    "https://cdn.example.com/steam-next-fest-demo.jpg",
  ], "only topic images extracted: " + JSON.stringify(picked));
  const dupCaption = repairCaptionAltSame("*스토어 정책 변경 소식 화면. 이미지 출처: GamesRadar+. 기사에서 다룬 발표와 함께 공개된 자료다. 이미지 출처: cdn.mos.cms.futurecdn.net*");
  assert.equal((dupCaption.match(/이미지 출처/g) || []).length, 0, "orphan caption dropped: " + dupCaption);
  assert.ok(!dupCaption.includes("futurecdn"), "domain credit removed: " + dupCaption);
  assert.ok(!dupCaption.includes("기사에서 다룬 발표"), "filler removed: " + dupCaption);
  console.log("draft repair image relevance regression passed");
}

/* id=31·32 회귀: 게이트 35/35인데 파일명 alt·CDN 도메인 출처·중복
   캡션이 별도 차단으로 남아 수정 요청을 반복해도 풀리지 않았다.
   결정적 수리가 한 번에 정규화해야 한다. */
{
  const { normalizeImageMetadata, repairCaptionAltSame: repairCap } = await import("../functions/api/admin/_draft-repair.js");
  const body = [
    "## 핵심 사실", "",
    "Xbox Game Pass에 DLC 6종이 추가됐다는 발표가 나왔다. ".repeat(6), "",
    "![Starfield-Shattered-Space-hero-1920x1080](https://xboxwire.thesourcemediaassets.com/sites/2/2025/12/starfield-hero.jpg)",
    "*스타필드 확장팩 대표 이미지. 이미지 출처: xboxwire.thesourcemediaassets.com*",
    "*스타필드 확장팩 대표 이미지. 이미지 출처: Xbox Wire*", "",
    "![Cast n Chill screenshot](https://xboxwire.thesourcemediaassets.com/sites/2/2025/12/nwox-hero.jpg)",
    "*게임 패스 추가 콘텐츠 안내 이미지. 이미지 출처: xboxwire.thesourcemediaassets.com*", "",
    "## 독자 판단", "", "구독을 유지할 가치가 있는가?",
  ].join("\n");
  const fixed = normalizeImageMetadata(body, { title: "Xbox Game Pass, 베데스다 확장팩 등 DLC 6종 추가" });
  assert.ok(!fixed.includes("이미지 출처: xboxwire"), "domain credit gone: " + fixed);
  assert.ok(!fixed.includes("Starfield-Shattered-Space-hero"), "filename alt gone: " + fixed);
  assert.ok(!fixed.includes("Cast n Chill"), "unrelated alt gone: " + fixed);
  assert.equal((fixed.match(/이미지 출처: Xbox Wire/g) || []).length, 2, "single Xbox Wire credit per image: " + fixed);
  assert.equal((fixed.match(/스타필드 확장팩 대표 이미지/g) || []).length, 2, "duplicate caption merged (alt+caption): " + fixed);
  const again = repairCap(fixed);
  assert.equal(again, fixed, "repair is idempotent");
  console.log("image metadata repeat-block regression passed");
}

/* id=31·33 회귀: 수정 요청을 반복해도 empty_section·caption_generic·
   source_mismatch가 남았다. 결정적 수리가 한 번에 풀어야 한다. */
{
  const body = [
    "## 핵심 사실", "",
    "IGN 보도에 따르면 레이튼 신작이 13년 만에 돌아온다. " + "확인된 평가 내용을 문장으로 설명한다. ".repeat(10), "",
    "![Layton Br 대표 이미지](https://cdn.example.com/layton.jpg)",
    "*Layton Br 대표 이미지. 이미지 출처: IGN*", "",
    "## 13년 만의 귀환과 스팀펑크 세계관", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6), "",
    "## 출처", "", "- [원본 기사](https://www.ign.com/articles/layton-review)",
  ].join("\n");
  const fixed = repairDraftBasics(
    { title: "레벨파이브 레이튼 신작, 13년 만의 귀환과 평가", category: "게임 리뷰", tags: ["a", "b", "c"], summary: "요약 문장이다. ".repeat(10), body_markdown: body },
    { imageCandidates: images, sourceUrls: ["https://www.ign.com/articles/layton-review"], sourceNames: { "https://www.ign.com/articles/layton-review": "IGN" } },
  );
  assert.ok(!fixed.body_markdown.includes("## 13년 만의 귀환과 스팀펑크 세계관"), "empty heading dropped: " + fixed.body_markdown);
  assert.ok(!fixed.body_markdown.includes("대표 이미지"), "generic caption stripped: " + fixed.body_markdown);
  assert.ok(fixed.body_markdown.includes("[IGN](https://www.ign.com/articles/layton-review)"), "generic source label renamed to outlet: " + fixed.body_markdown);
  assert.equal(criticalReviewChecks(fixed).source_issues.length, 0, "no source_mismatch after repair");
  const again = repairDraftBasics(fixed, { imageCandidates: images, sourceUrls: ["https://www.ign.com/articles/layton-review"] });
  assert.ok(!again.body_markdown.includes("대표 이미지"), "repair idempotent for generic caption");
  console.log("empty section / generic caption / cited media regression passed");
}

/* 밸브 기사 회귀: 제목 복사 캡션 두 줄 중 하나는 이미지 없이 홀로
   남아 발행됐다. 수리가 고아 캡션을 지우고 제목 복사 장면을 버려
   출처 표기만 남겨야 한다. */
{
  const { normalizeImageMetadata } = await import("../functions/api/admin/_draft-repair.js");
  const title = "밸브, AI 생성 게임 범람으로 2027년 2월 Steam Next Fest 취소";
  const body = [
    "## 핵심 사실", "",
    "밸브가 행사를 취소한다고 발표했다. ".repeat(6), "",
    `![${title}](https://cdn.mos.cms.futurecdn.net/valve.jpg)`,
    `*${title}. 이미지 출처: GamesRadar+*`, "",
    `*${title}. 이미지 출처: Steam 공식 뉴스*`, "",
    "## 독자 판단", "", "대체 행사가 허용될 것인가?",
  ].join("\n");
  const fixed = normalizeImageMetadata(body, { title });
  assert.ok(!fixed.includes("Steam 공식 뉴스"), "orphan caption gone: " + fixed);
  assert.equal((fixed.match(/이미지 출처/g) || []).length, 1, "one credit left: " + fixed);
  assert.ok(fixed.includes("*이미지 출처: GamesRadar+*"), "title-copy scene dropped, credit kept: " + fixed);
  assert.equal(normalizeImageMetadata(fixed, { title }), fixed, "idempotent");
  console.log("orphan/title-copy caption regression passed");
}

/* 아크 레이더스 id=43 회귀: 출처만 있는 캡션 두 줄이 빈 줄을 사이에
   두고 겹쳐 발행됐다. 수리가 하나로 합치고 실제 매체명을 남겨야 한다. */
{
  const { normalizeImageMetadata } = await import("../functions/api/admin/_draft-repair.js");
  const body = [
    "## 핵심 사실", "",
    "누적 판매량과 동접 수치를 문장으로 설명한다. ".repeat(6), "",
    "![아크 레이더스, 1,700만 장 판매 후 스팀 동접 13% 수준 하락… 업데이트 반등](https://biz.chosun.com/resizer/a.jpg)",
    "*이미지 출처: 공식 자료*", "",
    "*이미지 출처: 조선비즈*", "",
    "## 독자 판단", "", "업데이트 이후에도 이탈을 막지 못했다고 보는가?",
  ].join("\n");
  const fixed = normalizeImageMetadata(body, { title: "아크 레이더스, 1,700만 장 판매 후 스팀 동접 13% 수준 하락… 업데이트 반등" });
  assert.equal((fixed.match(/이미지 출처/g) || []).length, 1, "one credit line: " + fixed);
  assert.ok(fixed.includes("이미지 출처: 조선비즈"), "actual outlet kept: " + fixed);
  assert.ok(!fixed.includes("공식 자료"), "generic credit dropped: " + fixed);
  assert.equal(normalizeImageMetadata(fixed, { title: "아크 레이더스, 1,700만 장 판매 후 스팀 동접 13% 수준 하락… 업데이트 반등" }), fixed, "idempotent");
  console.log("duplicate source-only caption regression passed");
}

/* id=48 회귀: 48자 상한이 제목을 "…이유를"에서 끊었다.
   완결된 제목은 자르지 않고, 끊긴 제목은 후보 원제목으로 복원한다. */
{
  const full = "Final Fantasy Resonance 프로듀서, 3D 액션 트렌드를 피한 이유를 설명하다";
  const kept = repairDraftBasics({ title: full, body_markdown: "본문이다. ".repeat(30), category: "게임 소식", tags: [] }, {});
  assert.equal(kept.title, full, "complete title not truncated");
  const restored = repairDraftBasics(
    { title: "Final Fantasy Resonance 프로듀서, 3D 액션 트렌드를 피한 이유를", body_markdown: "본문이다. ".repeat(30), category: "게임 소식", tags: [] },
    { candidateTitle: full },
  );
  assert.equal(restored.title, full, "truncated title restored from candidate");
  console.log("title truncation regression passed");
}
