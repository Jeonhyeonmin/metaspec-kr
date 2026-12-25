/* 내용 품질 회귀: 2026-12-18 소니 PS6 발행 기사 문제 재현.
   형식(분량·이미지·표·출처)은 맞췄지만 제목 상투 꼬리, description
   문장 잘림, 표·차트 위치, 이미지 몰림·상투 캡션, 질문 중복,
   모호한 표 출처, 투표 전제 오류가 발행됐다. 전부 차단돼야 한다. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { repairDraftBasics, relocateDataBlocks, redistributeClusteredImages, ensureChartBlock } from "../functions/api/admin/_draft-repair.js";
import { dataFeatureBlockers, deriveDataFeatures, sanitizeDataFeatures } from "../functions/api/admin/_data-features.js";

/* _post-rules.ts는 TS라 번들 없이 직접 import할 수 없어, 게이트
   검사는 rolldown 번들로 실행한다(test_stability와 같은 방식). */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const out = mkdtempSync(join(tmpdir(), "metaspec-content-"));
const repoRoot = new URL("..", import.meta.url).pathname;
writeFileSync(join(out, "entry.mjs"), `export { validatePost } from "${repoRoot}functions/api/admin/_post-rules.ts";\n`);
execFileSync("npx", ["rolldown", join(out, "entry.mjs"), "--file", join(out, "bundle.mjs"), "--format", "esm"], { cwd: repoRoot, stdio: "pipe" });
const { validatePost } = await import(join(out, "bundle.mjs"));

const prose = (n, seed) => Array.from({ length: n }, (_, i) => `확인된 발표 내용 ${seed + i}번 항목을 수치와 함께 문장으로 설명한다.`).join(" ");
const oldBody = [
  "## 핵심 사실", "", prose(30, 0), "",
  "## 왜 이슈인가", "", prose(25, 100), "",
  "## 데이터로 본 차이", "", prose(25, 200), "",
  "## 독자 판단", "", prose(10, 300), "",
  "| 항목 | 수치 | 출처 | 비고 |", "| --- | --- | --- | --- |",
  "| PS5 누적 판매량 | 1억 대 돌파 | GameSpot 보도 | 가격 인상 뒤에도 유지 |",
  "| PS Plus 활성 이용자 수 | 1억 2,500만 명 이상 | 연구 조사 데이터 | 플랫폼 참여도 지표 |",
  "| PS6 공식 출시일 | 확인되지 않았다 | 공식 발표 없음 | 미확정 |", "",
  "PS6 출시 연기 발표 이후 현재 플레이스테이션 5를 더 오래 사용할 것인가?", "",
  "## 남은 확인 사항", "", prose(20, 400), " 플레이스테이션 5를 유지하는 선택이 합리적인가?", "",
  "![플레이스테이션 5 본체 기기 모습](https://www.gamespot.com/wp-content/uploads/2026/12/PS5.png)\n*플레이스테이션 5 본체 기기 모습. 이미지 출처: GameSpot*", "",
  "![플레이스테이션 관련 하드웨어 홍보 이미지](https://www.gamespot.com/wp-content/uploads/2026/12/PS5-1.png)\n*플레이스테이션 관련 하드웨어 홍보 이미지. 이미지 출처: GameSpot*", "",
  "![플레이스테이션 플랫폼에서 구동되는 게임 화면](https://www.gamespot.com/wp-content/uploads/2026/12/outlastgame.png)\n*플레이스테이션 플랫폼에서 구동되는 게임 화면. 이미지 출처: GameSpot*", "",
  "![소니 콘솔 관련 공식 이미지](https://cdn.mos.cms.futurecdn.net/example-1920-80.jpg)\n*소니 콘솔 관련 공식 이미지. 이미지 출처: GamesRadar+*", "",
  "## 출처", "", "- [게임스팟 GameSpot](https://www.gamespot.com/example)", "- [게임스레이더 GamesRadar+](https://www.gamesradar.com/example)", "- [코타쿠 Kotaku](https://kotaku.com/example)", "",
  "```chart", JSON.stringify({ type: "bar", title: "PS5 누적 판매량과 PS Plus 활성 이용자 (단위: 백만)", items: [{ label: "PS5 누적 판매량", value: 100 }, { label: "PS Plus 활성 이용자", value: 125 }] }), "```",
].join("\n");
const old = validatePost({
  category: "게임 소식",
  title: "소니, PS5 판매 호조로 PS6 서두르지 않는다 핵심 발표와 데이터 비교",
  description: "소니 CEO 토토키 히로키는 플레이스테이션 5가 가격 인상에도 불구하고 높은 판매량과 유저 참여도를 기록하고 있어 차세대기 출시를 서두를 필요가 없다고 공식 밝혔다. 소니의 최고경영자 토토키 히로키는 미즈호 증권 애널리스트 나카다.",
  body: oldBody, tags: ["소니", "PS5", "PS6"],
});
const codes = new Set(old.violations.map((v) => v.code));
for (const code of ["title_filler", "description_incomplete", "chart_after_sources", "table_misplaced", "data_section_empty", "duplicate_question", "image_cluster", "caption_generic", "table_source_vague"]) {
  assert.ok(codes.has(code), `old sony article blocked by ${code}: ${[...codes].join(",")}`);
}
assert.equal(old.ok, false, "old sony article must not pass");

/* 투표 전제·질문 불일치·지표 본문 불일치 */
const pollCodes = new Set(dataFeatureBlockers({
  metrics: [{ label: "PS5 누적 판매량", value: "1억 대" }, { label: "PS Plus 활성 이용자", value: "1억 2,300만 명" }, { label: "가격", value: "9,999달러" }],
  poll: { question: "PS6 출시 연기 발표 이후 PS5를 더 오래 사용할 것인가?", options: ["그렇다", "아니다"] },
  reactions: ["유용함", "관망 중", "아쉽다"],
}, { body_markdown: oldBody }).map((b) => b.code));
assert.ok(pollCodes.has("poll_premise"), "poll premise blocked: " + [...pollCodes].join(","));
assert.ok(pollCodes.has("poll_question_mismatch"), "poll mismatch blocked");
assert.ok(pollCodes.has("metric_not_in_body"), "metric not in body blocked");

/* 수리: 제목 꼬리 제거, description 파편 제거, 표·차트 이동,
   이미지 분산, 중복 질문 제거. 상투 문구를 새로 만들지 않는다. */
const repaired = repairDraftBasics({
  title: "소니, PS5 판매 호조로 PS6 서두르지 않는다 핵심 발표와 데이터 비교",
  summary: "소니 CEO 토토키 히로키는 플레이스테이션 5가 가격 인상에도 불구하고 높은 판매량과 유저 참여도를 기록하고 있어 차세대기 출시를 서두를 필요가 없다고 공식 밝혔다. 소니의 최고경영자 토토키 히로키는 미즈호 증권 애널리스트 나카다.",
  category: "게임 소식", tags: ["소니", "PS5", "PS6"], body_markdown: oldBody,
}, { sourceUrls: ["https://www.gamespot.com/example", "https://www.gamesradar.com/example", "https://kotaku.com/example"] });
assert.ok(!repaired.title.endsWith("핵심 발표와 데이터 비교"), "title filler stripped: " + repaired.title);
assert.ok(!repaired.summary.includes("나카다"), "summary fragment dropped: " + repaired.summary);
const dataSection = repaired.body_markdown.split("## 데이터로 본 차이")[1].split("## 독자 판단")[0];
assert.ok(/^\|/m.test(dataSection), "table relocated to data section");
assert.ok(!repaired.body_markdown.includes("```chart"), "2-item chart removed by repair, not relocated");
const questionLines = repaired.body_markdown.split("\n").filter((l) => l.trim().endsWith("?") && l.trim().length >= 10);
assert.equal(questionLines.length, 1, "duplicate question removed: " + questionLines.join(" / "));
const blocks = repaired.body_markdown.split(/\n\s*\n/);
let run = 0, maxRun = 0;
for (const b of blocks) { run = b.trim().startsWith("![") ? run + 1 : 0; maxRun = Math.max(maxRun, run); }
assert.ok(maxRun < 3, "images redistributed, max run " + maxRun);

/* 투표는 시스템이 자동 생성하지 않는다. */
const derived = deriveDataFeatures({ draft: { body_markdown: repaired.body_markdown } });
assert.equal(derived.poll, undefined, "poll is not auto-derived");
assert.equal(derived.reactions, undefined, "reactions are not auto-derived");

/* 고친 발행 기사는 분량 목표(3,000~5,000자) 외 게이트를 통과한다.
   기존 발행 기사는 새 분량 규칙 소급 대상이 아니다. */
const fixed = readFileSync(new URL("../src/content/posts/sony-no-rush-for-ps6-ps5-doing-well.md", import.meta.url), "utf8");
const fmEnd = fixed.indexOf("\n---", 3);
const frontmatter = fixed.slice(3, fmEnd);
const fixedBody = fixed.slice(fmEnd + 4);
const fixedTitle = frontmatter.match(/title: "(.*)"/)[1];
const fixedDesc = frontmatter.match(/description: "(.*)"/)[1];
const fixedResult = validatePost({ category: "게임 소식", title: fixedTitle, description: fixedDesc, body: fixedBody, tags: ["소니", "PS5", "PS6"] });
assert.deepEqual(fixedResult.violations.map((v) => v.code), ["body_too_short"], "fixed sony article passes except length target: " + JSON.stringify(fixedResult.violations));

/* 남은 문제: 차트 한정어 누락·캡션-alt 불일치 차단, 수리 보장.
   소니 기사의 2항목 차트는 걷어냈으므로 한정어 검사는 합성
   3항목 차트로 확인한다. */
const remainderBody = fixedBody
  .replace("*방향 패드와 터치패드 옆 파란 조명이 보이는 듀얼센스 왼쪽 클로즈업.", "*방향 패드와 아날로그 스틱이 보이는 듀얼센스 클로즈업.")
  + "\n\n```chart\n" + JSON.stringify({ type: "bar", title: "판매량 비교 (단위: 백만)", items: [{ label: "PS5 누적 판매량", value: 100 }, { label: "PS Plus 활성 이용자", value: 125 }, { label: "PS4 누적 판매량", value: 117 }] }) + "\n```\n";
const remainderCodes = new Set(validatePost({ category: "게임 소식", title: fixedTitle, description: fixedDesc, body: remainderBody, tags: ["소니", "PS5", "PS6"] }).violations.map((v) => v.code));
assert.ok(remainderCodes.has("chart_qualifier"), "chart qualifier blocked: " + [...remainderCodes].join(","));
assert.ok(remainderCodes.has("caption_alt_mismatch"), "caption alt mismatch blocked: " + [...remainderCodes].join(","));
assert.ok(ensureChartBlock(remainderBody).includes('"display":"100 돌파"'), "repair adds chart qualifier");
assert.ok(fixed.includes("correctionLog:"), "correction log recorded");
assert.ok(fixed.includes("updatedDate:"), "updated date recorded");
assert.ok(!fixed.includes("```chart"), "2-item chart removed from sony article");

/* 2026-12-19 에픽게임즈 COO 기사 재현: 본문에 없는 가격 지표,
   대상 없는 증가율 라벨, 스팀 0% 빈 값, 스포일러 배너 이미지,
   도메인 캡션 출처, ### 주요 섹션, 차트 상투 제목, 개방형
   질문에 그렇다/아니다 투표가 발행됐다. 전부 차단돼야 한다. */
const epicOldBody = [
  "### 에픽게임즈 COO의 AI 기술 구현 가능성 언급", "", prose(30, 500), "",
  "### 데이터로 본 차이: 개발 현장의 AI 인식", "", prose(25, 600), "",
  "| 구분 | 응답 비율 및 수치 | 비고 |", "| --- | --- | --- |",
  "| 업무 내 생성형 AI 활용 | 40% 이상 | GDC 현황 보고서 |",
  "| AI의 부정적 영향 우려 | 55% 이상 | GDC 현황 보고서 |", "",
  "```chart", JSON.stringify({ type: "bar", title: "표 수치 비교", unit: "%", items: [{ label: "AI의 부정적 영향 우려", value: 55, display: "55% 이상" }, { label: "업무 내 생성형 AI 활용", value: 40, display: "40% 이상" }], source: "본문 표의 수치 그대로 표시" }), "```", "",
  "## 독자 판단", "", prose(10, 700), "",
  "![스포일러 경고 문구가 적힌 이미지](https://kotaku.com/app/uploads/2025/08/SPOILER-WARNING-672x74.png)\n*스포일러 주의를 알리는 붉은색 경고 문구가 배치된 안내판의 모습. 이미지 출처: kotaku.com*", "",
  "![GTA 6의 제이슨과 루시아가 다리 위에서 함께 서 있는 모습](https://assetsio.gnwcdn.com/Jason_and_Lucia_03.jpg)\n*GTA 6의 주요 캐릭터인 제이슨과 루시아가 게임 배경 속 다리 위에서 함께 서 있는 모습. 이미지 출처: assetsio.gnwcdn.com*", "",
  "생성형 AI가 향후 대작 게임 제작에 실제로 어떠한 실질적 변화를 가져올 것인가?", "",
  "## 출처", "", "- [유로게이머 Eurogamer](https://www.eurogamer.net/example)", "- [코타쿠 Kotaku](https://kotaku.com/example)", "",
].join("\n");
const epicCodes = new Set(validatePost({
  category: "게임 소식",
  title: "에픽게임즈 COO, GTA 6도 생성형 AI로 수개월 안에 만든다고 발언",
  description: "에픽게임즈 대니얼 보겔 COO는 GTA 6의 기능이 생성형 AI 범위 밖에 있지 않으며 기계적 구축은 수개월이면 된다고 말했다. GDC 조사에서는 개발자 40%가 업무에 AI를 쓰지만 55%는 부정적 영향을 우려했다.",
  body: epicOldBody, tags: ["에픽게임즈", "GTA6", "생성형AI"],
}).violations.map((v) => v.code));
for (const code of ["image_banner", "caption_source_domain", "heading_level", "chart_generic"]) {
  assert.ok(epicCodes.has(code), `old epic article blocked by ${code}: ${[...epicCodes].join(",")}`);
}
const epicDataCodes = new Set(dataFeatureBlockers({
  metrics: [{ label: "증가율", value: "31% 이상" }, { label: "GDC 업무 내 AI 활용", value: "40%" }, { label: "AI 부정적 영향 우려", value: "55%" }, { label: "가격 수준", value: "2만 원 이하" }],
  poll: { question: "생성형 AI가 향후 대작 게임 제작에 실제로 어떠한 실질적 변화를 가져올 것인가?", options: ["그렇다", "아니다"] },
  reactions: ["유용함", "관망 중", "아쉽다"],
}, { body_markdown: epicOldBody }).map((b) => b.code));
/* 개방형 투표 질문은 저장 입구에서 예/아니오로 변환되므로
   poll_option_mismatch는 남지 않는다. 본문 질문을 아직 고치지
   않은 상태에서는 본문과 투표가 어긋나 poll_question_mismatch로
   막히고, 결정적 수리가 본문도 같은 변환을 거쳐 둘을 맞춘다. */
assert.ok(!epicDataCodes.has("poll_option_mismatch"), "open poll converted at sanitize: " + [...epicDataCodes].join(","));
assert.ok(epicDataCodes.has("poll_question_mismatch"), "unrepaired body question mismatches converted poll: " + [...epicDataCodes].join(","));
assert.ok(!epicDataCodes.has("data_metrics"), "지표 개수는 강제하지 않는다: " + [...epicDataCodes].join(","));
/* 스팀 빈 값은 저장 입구에서 버려진다 */
const zeroSteam = sanitizeDataFeatures({ steamPositiveRate: 0, steamReviewRadar: { overallPositive: 0, recentPositive: 0, totalReviews: 0 }, releaseDate: "2025년 예정" });
assert.equal(zeroSteam.steamPositiveRate, undefined, "zero steam rate dropped");
assert.equal(zeroSteam.steamReviewRadar, undefined, "zero review radar dropped");
assert.equal(zeroSteam.releaseDate, undefined, "stale release date dropped");
/* 고친 에픽 기사도 게이트를 통과한다 */
const epicFixed = readFileSync(new URL("../src/content/posts/epic-games-coo-gta-6-ai-implementation-analysis.md", import.meta.url), "utf8");
const epicFmEnd = epicFixed.indexOf("\n---", 3);
const epicFm = epicFixed.slice(3, epicFmEnd);
const epicBody = epicFixed.slice(epicFmEnd + 4);
const epicResult = validatePost({ category: "게임 소식", title: epicFm.match(/title: "(.*)"/)[1], description: epicFm.match(/description: "(.*)"/)[1], body: epicBody, tags: ["에픽게임즈", "GTA6", "생성형AI"] });
assert.deepEqual(epicResult.violations.map((v) => v.code).filter((c) => c !== "body_too_short" && c !== "body_too_long"), [], "fixed epic article passes: " + JSON.stringify(epicResult.violations));
assert.ok(!epicFixed.includes("steamReviewRadar"), "no zero steam radar in fixed article");
assert.ok(!epicFixed.includes("2만 원 이하"), "no leaked localization example metric");
assert.ok(epicFixed.includes("correctionLog:"), "epic correction log recorded");

/* 2026-12-19 007 후속작 기사(id=26) 재현: 차단 사유 문구를 베낀
   "핵심 지표 발표일인" 반복, None 노출, 빈 표 열, alt와 같은
   상투 캡션, 상투 소제목, 제목 날짜 꼬리가 발행됐다. */
const bondOldBody = [
  "## 개발 공식 발표와 프랜차이즈의 미래", "", prose(25, 800),
  "이번 개발 계획은 핵심 지표 발표일인 2026년 12월 18일에 공식화됐다. 핵심 지표 발표일인 2026년 12월 18일 공개된 자료에 따르면 전례 없는 성과다. 핵심 지표 발표일인 2026년 12월 18일 이후 정보를 기다려야 한다.", "",
  "![007 First Light의 핵심 아트워크](https://static0.polygonimages.com/example-keyart.jpeg)\n*007 First Light의 핵심 아트워크. 이미지 출처: 폴리곤*", "",
  "## 교차 출처 및 추가 발언 분석", "", prose(25, 900), "",
  "![IO Interactive CEO 인터뷰 장면](https://assets-prd.ignimgs.com/example.jpg)\n*IO Interactive CEO 인터뷰 장면. 기사에서 다룬 발표와 함께 공개된 자료다. 이미지 출처: IGN*", "",
  "## 데이터로 본 차이 및 미확정 요소", "", prose(20, 1000), "",
  "| 구분 | 전작 성과 | 후속작 정보 |", "| --- | --- | --- |",
  "| 판매 속도 | 스튜디오 역대 최고 | 확인되지 않았다 |",
  "| 메타크리틱 | 스튜디오 최고 평점 | 확인되지 않았다 |",
  "| 주요 수상 | BAFTA 10개 부문 후보 | 확인되지 않았다 |",
  "| 출시일 | 2026년 | 확인되지 않았다 |", "",
  "[None 등록작 — 단품 결제 전 구독 카탈로그 확인]", "",
  "## 독자 판단", "", prose(10, 1100), "",
  "007 시리즈의 차기작이 전작의 게임플레이 시스템을 발전시킬 것으로 보는가?", "",
  "## 출처", "", "- [IGN](https://www.ign.com/example)", "- [폴리곤 Polygon](https://www.polygon.com/example)", "",
].join("\n");
const bondCodes = new Set(validatePost({
  category: "게임 소식",
  title: "IO인터랙티브 007 퍼스트 라이트 후속작 개발 공식화와 2026년 12월 18일 발표",
  description: "IO Interactive와 Amazon MGM Studios가 2026년 12월 18일 발표를 통해 007 First Light 후속작 개발을 공식화하며 시네마틱 첩보 액션 확장을 본격적으로 예고했다.",
  body: bondOldBody, tags: ["IOInteractive", "007", "JamesBond"],
}).violations.map((v) => v.code));
for (const code of ["internal_label_in_body", "nullish_in_body", "date_repeat", "table_unknown_column", "caption_generic", "caption_filler", "generic_heading", "title_date", "forbidden_phrase"]) {
  assert.ok(bondCodes.has(code), `old 007 article blocked by ${code}: ${[...bondCodes].join(",")}`);
}
/* 고친 007 기사도 게이트를 통과하고, 지표가 본문 수치와 맞는다 */
const bondFixed = readFileSync(new URL("../src/content/posts/io-interactive-announces-007-first-light-sequel.md", import.meta.url), "utf8");
const bondFmEnd = bondFixed.indexOf("\n---", 3);
const bondFm = bondFixed.slice(3, bondFmEnd);
const bondBody = bondFixed.slice(bondFmEnd + 4);
const bondResult = validatePost({ category: "게임 소식", title: bondFm.match(/title: "(.*)"/)[1], description: bondFm.match(/description: "(.*)"/)[1], body: bondBody, tags: ["IOInteractive", "007", "JamesBond"] });
assert.deepEqual(bondResult.violations.map((v) => v.code).filter((c) => c !== "body_too_short" && c !== "body_too_long"), [], "fixed 007 article passes: " + JSON.stringify(bondResult.violations));
assert.ok(!bondFixed.includes('subscription: "None"'), "no None subscription in fixed article");
assert.ok(!bondBody.includes("핵심 지표"), "no internal label in fixed body");
assert.ok(bondFm.includes("BAFTA 롱리스트"), "longlist metric in fixed article");
assert.ok(bondFixed.includes("correctionLog:"), "007 correction log recorded");
const bondMetrics = JSON.parse(bondFm.match(/metrics: (\[.*\])/)[1]);
const bondPoll = JSON.parse(bondFm.match(/poll: ({.*})/)[1]);
assert.deepEqual(dataFeatureBlockers({ metrics: bondMetrics, poll: bondPoll, reactions: ["유용함", "관망 중", "아쉽다"], steamPositiveRate: 90, steamReviewRadar: { overallPositive: 90, totalReviews: 15000 } }, { body_markdown: bondBody }), [], "fixed 007 metrics supported by body");

/* 기사 기원: 인용하면서 단독·독자라고 쓰면 차단, 자체 집계만 허용. */
const citedExclusiveCodes = new Set(validatePost({
  category: "게임 소식", title: "[단독] 예시 게임 판매량 200만 장 돌파",
  description: "예시 게임이 출시 첫 주 200만 장을 팔았다고 IGN이 보도했다.",
  body: "## 핵심 사실\n\nIGN 보도에 따르면 예시 게임은 출시 첫 주 200만 장을 팔았다.\n\n![예시 게임 전투 장면](https://cdn.example.com/a.jpg)\n*예시 게임 전투 장면. 이미지 출처: IGN*\n",
  tags: ["예시게임"],
}).violations.map((v) => v.code));
assert.ok(citedExclusiveCodes.has("exclusive_claim_mismatch"), "cited exclusive claim blocked: " + [...citedExclusiveCodes].join(","));
const ownDataCodes = new Set(validatePost({
  category: "트렌드", title: "메타스펙 독자 데이터, 예시 게임 스팀 긍정률 92%",
  description: "메타스펙이 스팀 유저 평가 10만 건을 직접 집계한 결과 긍정률은 92%였다.",
  body: "## 핵심 사실\n\n메타스펙이 스팀 유저 평가 10만 건을 직접 집계한 결과 긍정률은 92%였다. 데이터 원천은 스팀이다.\n\n![예시 게임 전투 장면](https://cdn.example.com/a.jpg)\n*예시 게임 전투 장면. 이미지 출처: Steam*\n",
  tags: ["예시게임"],
}).violations.map((v) => v.code));
assert.ok(!ownDataCodes.has("exclusive_claim_mismatch"), "own data claim allowed: " + [...ownDataCodes].join(","));

/* 밸브 기사 회귀: 고아 캡션과 제목 복사 캡션은 게이트가 막아야 한다. */
{
  const title = "밸브, AI 생성 게임 범람으로 2027년 2월 Steam Next Fest 취소";
  const body = ["## 핵심 사실", "", prose(10, 500), "",
    `![${title}](https://cdn.example.com/valve.jpg)`,
    `*${title}. 이미지 출처: GamesRadar+*`, "",
    `*${title}. 이미지 출처: Steam 공식 뉴스*`, "",
    "## 출처", "", "- [GamesRadar+](https://www.gamesradar.com/example)"].join("\n");
  const codes2 = new Set(validatePost({ category: "게임 소식", title, description: "밸브가 2027년 2월 Steam Next Fest를 취소했다고 발표했다.", body, tags: ["스팀"] }).violations.map((v) => v.code));
  assert.ok(codes2.has("caption_source_duplicate"), "duplicate caption blocked: " + [...codes2].join(","));
  assert.ok(codes2.has("caption_title_copy"), "title copy caption blocked: " + [...codes2].join(","));
}
/* 아크 레이더스 id=43 회귀: 출처만 있는 캡션 두 줄과 주어·보어 없는
   질문이 게이트를 통과해 발행됐다. 둘 다 차단돼야 한다. */
{
  const title = "아크 레이더스, 1,700만 장 판매 후 스팀 동접 13% 수준 하락… 업데이트 반등";
  const body = ["## 핵심 사실", "", prose(10, 700), "",
    `![${title}](https://biz.chosun.com/resizer/a.jpg)`,
    "*이미지 출처: 공식 자료*", "",
    "*이미지 출처: 조선비즈*", "",
    "## 독자 판단", "", "아크 레이더스의 대규모 업데이트 이후 이탈률이 높은 이유가 라고 생각하십니까?", "",
    "## 출처", "", "- [조선비즈](https://prod.chosunbiz.com/example)"].join("\n");
  const arcCodes = new Set(validatePost({ category: "트렌드", title, description: "누적 판매 1,700만 장을 기록한 아크 레이더스의 스팀 동접이 1월 대비 13% 수준으로 감소했다.", body, tags: ["아크레이더스"] }).violations.map((v) => v.code));
  assert.ok(arcCodes.has("caption_source_duplicate"), "source-only duplicate caption blocked: " + [...arcCodes].join(","));
  assert.ok(arcCodes.has("question_incomplete"), "broken question blocked: " + [...arcCodes].join(","));
  const orphanBody = ["## 핵심 사실", "", prose(10, 800), "", "*이미지 출처: 조선비즈*", ""].join("\n");
  const orphanCodes = new Set(validatePost({ category: "트렌드", title, description: "누적 판매 1,700만 장을 기록한 아크 레이더스의 스팀 동접이 1월 대비 13% 수준으로 감소했다.", body: orphanBody, tags: ["아크레이더스"] }).violations.map((v) => v.code));
  assert.ok(orphanCodes.has("orphan_caption"), "source-only orphan caption blocked: " + [...orphanCodes].join(","));
}
console.log("content quality tests ok:", [...codes].join(","));
