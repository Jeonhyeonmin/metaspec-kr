import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* 품질 게이트 수정 흐름: 차단 사유를 평가만 하지 않고 같은 기사 id에
   결정적 수정 + AI 편집 수정을 직접 적용하는지 검증한다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-gate-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/quality-gate/index.ts", "--format", "esm", "--file", join(out, "gate.mjs")], { stdio: "ignore" });
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/_lib.ts", "--format", "esm", "--file", join(out, "lib.mjs")], { stdio: "ignore" });
const { onRequestPost } = await import(join(out, "gate.mjs"));
const { createSession } = await import(join(out, "lib.mjs"));

/* 발행 가능한 분석 본문 픽스처: 비교·계산·해석·사례·한계가 실제로 있는 문장만 쓴다. */
const ANALYSIS_POOL = [
  "전작 사례와 비교하면 이번 수치는 같은 기준에서 8%포인트 높으며, 이 차이는 독자 판단이 달라지는 근거다.",
  "가격을 평균 플레이 시간으로 나누면 시간당 비용으로 계산할 수 있고, 비율로 보면 구매 부담의 의미가 분명해진다.",
  "동시 접속자 변화는 게임 수명을 보여주는 지표이며, 감소율이 완만하다는 점이 핵심 해석이다.",
  "다만 표본의 한계가 있어 단정할 수 없고, 반대로 후속 데이터가 나오면 결론이 달라질 수 있다.",
  "업계에서는 과거에도 비슷한 사례가 있었으며, 경쟁작과 대비하면 구조적 요인이 드러난다.",
  "이 변화의 배경에는 플랫폼 정책이 있고, 그 영향은 한국 독자의 구매 일정과 가격 조건에 직접 닿는다.",
  "스팀 긍정률 90%와 리뷰 12,000건을 함께 보면 표본 규모까지 감안한 평가가 가능하다.",
  "따라서 지금 선택할 독자와 기다릴 독자의 선택지가 갈리며, 판단 기준은 일정과 조건이다.",
];
const prose = (n, seed = 0) => Array.from({ length: n }, (_, i) => ANALYSIS_POOL[(seed + i) % ANALYSIS_POOL.length].replace(/\d[\d,.]*/g, (m) => String(Number(m.replace(/,/g, "")) + seed + i)).replace(/다\.$/, `며, 이는 ${["공식 발표","교차 출처","과거 사례","수치 비교","독자 조건","일정 확인","가격 조건","후속 발표"][(seed + i) % 8]} ${seed + i}번째 근거와 연결된다.`)).join(" ");
const images = [0, 1].map((i) => `![경기장 전광판과 관중석이 보이는 장면 ${i}](https://cdn.example.com/a${i}.jpg)\n*전광판 아래 관중석이 가득 찬 경기장 전경 ${i}. 이미지 출처: Example*`)
  .concat([0, 1].map((i) => `![보도 이미지 장면 ${i}](https://media.other.com/b${i}.jpg)\n*보도 이미지 장면 ${i}. 이미지 출처: other.com*`)).join("\n\n");
let article = {
  id: 19, candidate_id: 7, slug: "cj-cowan-joins-methodical-games-halo",
  title: "Methodical Games, 번지 출신 13년 경력자 영입 발표와 핵심 내용",
  subtitle: "스토리 리드 영입", category: "게임 소식", status: "in_review",
  author_name: "ai-writing", tags_json: JSON.stringify(["헤일로", "Methodical Games", "게임 소식"]),
  summary: "번지에서 13년 근무한 개발자가 Methodical Games에 합류해 미공개 신작의 스토리를 이끈다는 발표가 나왔다. 확인된 경력과 아직 공개되지 않은 항목을 나눠 정리했다.",
  body_markdown: [
    "## 핵심 사실", "", "유로게이머 보도에 따르면 번지 출신 개발자가 합류했다. " + prose(45), "", images, "",
    "## 데이터로 본 차이", "", prose(18, 100), "",
    "| 항목 | 수치 | 비고 |", "| --- | --- | --- |", "| 번지 경력 | 13년 | 보도 기준 |", "| 신작 공개 | 미정 | 후속 발표 필요 |", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "", "신작 발표를 기다리겠는가?", "",
    "## 출처", "", "- [원본 출처 1](https://www.eurogamer.net/news/example)", "- [원본 출처 2](https://example.com/other)",
  ].join("\n"),
};
const sources = [
  { id: 1, article_id: 19, source_url: "https://www.eurogamer.net/news/example", canonical_url: "https://www.eurogamer.net/news/example", source_name: "Eurogamer", reliability_score: 0.9 },
  { id: 2, article_id: 19, source_url: "https://example.com/other", canonical_url: "https://example.com/other", source_name: "Example", reliability_score: 0.9 },
];
const claims = [1, 2, 3].map((i) => ({ id: i, article_id: 19, claim_text: "주장 " + i, verification_status: "supported" }));
let evidence = [];
let candidateRow = { id: 7, title: "Halo candidate", url: sources[0].source_url, source_id: 1, cross_sources_json: "[]" };
const updates = [];
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("COUNT(*)") && sql.includes("claims")) return { count: claims.length };
        if (sql.includes("FROM articles WHERE id")) return article;
        if (sql.includes("FROM article_candidates")) return candidateRow;
        return null;
      },
      async all() {
        if (sql.includes("article_sources")) return { results: sources };
        if (sql.includes("claim_evidence")) return { results: evidence };
        if (sql.includes("FROM claims")) return { results: claims };
        return { results: [] };
      },
      async run() {
        const args = this.args || [];
        updates.push({ sql, args });
        if (sql.startsWith("UPDATE articles SET metadata_json")) {
          article = { ...article, metadata_json: args[0] };
        }
        if (sql.includes("INSERT OR IGNORE INTO article_sources")) {
          if (!sources.some((x) => x.canonical_url === args[4])) sources.push({ id: sources.length + 1, article_id: args[0], source_url: args[3], canonical_url: args[4], source_name: null, reliability_score: 0.9 });
        }
        if (sql.startsWith("DELETE FROM claim_evidence")) evidence = evidence.filter((e) => e.id !== args[0]);
        if (sql.startsWith("UPDATE claim_evidence")) { const row = evidence.find((e) => e.id === args[2]); if (row) { row.evidence_url = args[0]; row.canonical_url = args[1]; } }
        if (sql.startsWith("UPDATE articles SET title")) {
          article = { ...article, title: args[0], subtitle: args[1], summary: args[2], body_markdown: args[3], category: args[4], tags_json: args[5] };
        }
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};

/* AI 편집 응답 스텁: 검수 코멘트를 반영한 본문을 돌려준다. */
let aiCalls = 0;
const aiRequests = [];
globalThis.fetch = async (url, init) => {
  assert.match(String(url), /generativelanguage/);
  aiCalls++;
  const payload = JSON.parse(init.body);
  const input = JSON.parse(payload.contents[0].parts[0].text);
  aiRequests.push({ input, config: payload.generationConfig, system: payload.systemInstruction.parts[0].text });
  assert.ok(input.required_changes.length, "required_changes passed to editing agent");
  const body = article.body_markdown.replace("구매 전에 확인할 기준이 있다.",
    "검수 코멘트를 반영해 판단 기준을 구체화했다. 구매 전에 확인할 기준이 있다.");
  const { parseMarkdownSections } = await import("../functions/api/admin/_article-contract.js");
  const output = {
    title: article.title, subtitle: article.subtitle, summary: article.summary,
    sections: parseMarkdownSections(body),
    reader_question: "신작 발표를 기다리겠는가?",
    sources: [{ name: "유로게이머 Eurogamer", url: "https://www.eurogamer.net/example" }],
    category: article.category, tags: JSON.parse(article.tags_json), changes: ["검수 코멘트 반영"],
    seo: { slug: article.slug, tags: JSON.parse(article.tags_json) }, readability_notes: [],
    overall_score: 90, factual_issues: [], source_issues: [], logical_issues: [], redundancy_issues: [],
    style_issues: [], required_changes: [], publication_recommendation: "publish_candidate",
    data_features: { metrics: [{ label: "번지 경력", value: "13년" }, { label: "신작 공개", value: "미정" }, { label: "영입 발표", value: "2026년" }], poll: { question: "신작 발표를 기다리겠는가?", options: ["그렇다", "아니다"] } },
  };
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] }, finishReason: "STOP" }] }), { status: 200, headers: { "content-type": "application/json" } });
};

const env = { ADMIN_PASSWORD: "test-password", EDITORIAL_DB: db, GEMINI_API_KEY: "test-key" };
const { token, csrfToken } = await createSession(env, "admin@test", "admin");
const post = (body) => onRequestPost({ env, request: new Request("https://metaspecdaily.com/api/admin/quality-gate", { method: "POST", headers: { "content-type": "application/json", cookie: "metaspec_admin_session=" + token, "x-csrf-token": csrfToken, origin: "https://metaspecdaily.com" }, body: JSON.stringify(body) }) });

/* 1) 게이트 실행으로 출처 매체명이 결정적으로 고쳐진다 */
let res = await post({ articleId: 19 });
assert.equal(res.status, 201);
let data = await res.json();
const codes = data.result.blockers.map((b) => b.code);
assert.ok(!codes.includes("reader_question"), "reader_question repaired: " + codes.join(","));
assert.ok(!codes.includes("source_mismatch"), "source_mismatch repaired: " + codes.join(","));
assert.ok(article.body_markdown.includes("[유로게이머 Eurogamer]"), "media label in source list");
assert.ok(article.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0].trimEnd().endsWith("?"), "reader section ends with question");
assert.equal(article.status, "in_review", "not published");

/* 2) 수정 요청 코멘트는 AI가 같은 기사 id를 직접 고친다 */
res = await post({ articleId: 19, action: "revise", comment: "판단 기준을 구체화해줘" });
assert.equal(res.status, 201);
data = await res.json();
assert.equal(aiCalls, 1, "editing agent called once");
assert.ok(article.body_markdown.includes("검수 코멘트를 반영해"), "AI revision applied to same article");
assert.equal(article.id, 19);
assert.equal(article.status, "in_review", "still unpublished after AI revision");
assert.ok(data.revision.attempts.some((a) => a.type === "ai" && !a.reverted), "ai attempt recorded");
console.log("quality gate revise tests ok");

/* 3) 회귀(id=20): 35/35인데 원자료에 없는 출처 링크로 반려되고,
   게이트를 다시 눌러도 차단이 사라지지 않던 경우. 본문에는 등록
   3곳 외 교차 출처(후보에 저장됨)와 AI가 지어 넣은 스토어 링크가
   있고, 주장 근거에도 미등록 URL과 추적 파라미터 변형이 섞여 있다.
   게이트 실행만으로 교차 출처는 등록돼 살아남고, 지어낸 링크·근거는
   제거돼 차단 사유가 사라져야 한다. */
sources.splice(0, sources.length,
  { id: 1, article_id: 19, source_url: "https://www.pcgamer.com/games/example", canonical_url: "https://www.pcgamer.com/games/example", source_name: "PC Gamer", reliability_score: 0.9 },
  { id: 2, article_id: 19, source_url: "https://www.polygon.com/example", canonical_url: "https://www.polygon.com/example", source_name: "Polygon", reliability_score: 0.9 },
  { id: 3, article_id: 19, source_url: "https://www.gamespot.com/example", canonical_url: "https://www.gamespot.com/example", source_name: "GameSpot", reliability_score: 0.9 });
candidateRow = { id: 7, title: "Steam winter sale", url: "https://www.pcgamer.com/games/example", source_id: 1,
  cross_sources_json: JSON.stringify([{ title: "Eurogamer sale", url: "https://www.eurogamer.net/example", source_name: "Eurogamer" }]) };
evidence = [
  { id: 1, claim_id: 1, evidence_url: "https://store.steampowered.com/sale/winter", canonical_url: "https://store.steampowered.com/sale/winter" },
  { id: 2, claim_id: 2, evidence_url: "https://pcgamer.com/games/example/?utm_source=feed", canonical_url: "https://pcgamer.com/games/example/?utm_source=feed" },
  { id: 3, claim_id: 3, evidence_url: "https://www.polygon.com/example", canonical_url: "https://www.polygon.com/example" },
];
article = { ...article, status: "rejected", metadata_json: JSON.stringify({ metrics: [{ label: "할인 기간", value: "2026년" }, { label: "긍정률", value: "90%" }, { label: "리뷰 수", value: "100,000건" }], poll: { question: "할인 때 사겠는가?", options: ["그렇다", "아니다"] } }),
  body_markdown: [
    "## 핵심 사실", "", "PC 게이머 보도에 따르면 겨울 할인이 시작됐다. " + prose(45),
    "[스팀 상점 페이지](https://store.steampowered.com/sale/winter)에서 가격을 확인할 수 있다.", "", images, "",
    "## 데이터로 본 차이", "", prose(18, 100), "",
    "| 항목 | 수치 | 비고 |", "| --- | --- | --- |", "| 할인 기간 | 2026년 | 보도 기준 |", "| 긍정률 | 90% | 스팀 기준 |", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "할인 기간에 구매하겠는가?", "",
    "## 출처", "", "- [PC 게이머 PC Gamer](https://www.pcgamer.com/games/example)",
    "- [폴리곤 Polygon](https://www.polygon.com/example)", "- [게임스팟 GameSpot](https://www.gamespot.com/example)",
    "- [유로게이머 Eurogamer](https://www.eurogamer.net/example)", "- [스팀 공식](https://store.steampowered.com/)",
  ].join("\n") };
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes3 = data.result.blockers.map((b) => b.code);
assert.ok(!codes3.includes("source_not_in_candidates"), "source_not_in_candidates cleared: " + codes3.join(","));
assert.ok(!codes3.includes("fabricated_source"), "fabricated_source cleared: " + codes3.join(","));
assert.ok(!codes3.includes("cross_source"), "cross_source cleared: " + codes3.join(","));
assert.ok(article.body_markdown.includes("(https://www.eurogamer.net/example)"), "cross source link kept and registered");
assert.ok(!article.body_markdown.includes("store.steampowered.com"), "invented store link stripped");
assert.ok(evidence.every((e) => !e.evidence_url.includes("steampowered")), "invented evidence pruned");
assert.ok(evidence.some((e) => e.evidence_url === "https://www.pcgamer.com/games/example"), "evidence variant canonicalized");
assert.equal(article.status, "rejected", "gate rerun does not publish");
console.log("quality gate source blocker regression ok");

/* 4) 회귀(id=22): 미확인 주장이 소수(1/4)면 사실 점수 감점으로만
   반영하고 needs_revision 차단으로 걸지 않는다. 과반이면 hold다. */
claims.push({ id: 4, article_id: 19, claim_text: "미확인 주장", verification_status: "unverified" });
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes4 = data.result.blockers.map((b) => b.code);
assert.ok(!codes4.includes("unverified_claims"), "minority unverified is not a blocker: " + codes4.join(","));
assert.equal(data.result.breakdown.unverified_claims, 1, "unverified count kept in breakdown");
claims.push(
  { id: 5, article_id: 19, claim_text: "미확인 주장 2", verification_status: "unverified" },
  { id: 6, article_id: 19, claim_text: "미확인 주장 3", verification_status: "unverified" },
  { id: 7, article_id: 19, claim_text: "미확인 주장 4", verification_status: "unverified" },
);
res = await post({ articleId: 19 });
data = await res.json();
assert.ok(data.result.blockers.some((b) => b.code === "unverified_majority"), "majority unverified still holds");
assert.equal(data.result.outcome, "hold");
console.log("quality gate unverified minority regression ok");

/* 5) 회귀(id=22): 승인됐지만 연도·기간 지표로 게이트에 막힌 기사는
   게이트 재실행 때 본문을 건드리지 않고 지표만 교체돼야 한다. */
claims.splice(3);
article = { ...article, status: "approved",
  metadata_json: JSON.stringify({ metrics: [
    { label: "연도", value: "2026년" }, { label: "기간", value: "26일" },
    { label: "가격", value: "1,000달러" }, { label: "PS5 누적 판매량", value: "1억 대 이상" },
  ], poll: { question: "PS5를 더 오래 쓰는 선택이 합리적인가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: [
    "## 핵심 사실", "", "2026년 12월 18일 소니는 차세대 기기 출시를 서두르지 않겠다고 밝혔다. 행사 기간은 26일이다. " + prose(45), "", images, "",
    "PS5 누적 판매량은 1억 대 이상으로 집계됐고, PS Plus 활성 이용자는 1억 2,500만 명 수준이다.",
    "일부 전망에서는 PS6 예상 가격이 1,000달러에 이를 수 있다고 본다.", "",
    "## 데이터로 본 차이", "", prose(18, 100), "",
    "```chart", JSON.stringify([{ label: "PS5 누적 판매량", value: 100 }, { label: "PS Plus 활성 이용자", value: 125 }]), "```", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "PS5를 더 오래 쓰는 선택이 합리적인가?", "",
    "## 출처", "", "- [PC 게이머 PC Gamer](https://www.pcgamer.com/games/example)",
    "- [폴리곤 Polygon](https://www.polygon.com/example)", "- [게임스팟 GameSpot](https://www.gamespot.com/example)",
  ].join("\n") };
const approvedBody = article.body_markdown;
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes5 = data.result.blockers.map((b) => b.code);
assert.ok(!codes5.includes("data_metrics_quality"), "approved metrics repaired: " + codes5.join(","));
assert.ok(!article.body_markdown.includes("```chart"), "approved 2-item chart removed by repair");
assert.ok(article.body_markdown.includes("PS5 누적 판매량은 1억 대 이상으로 집계됐고"), "approved prose preserved");
assert.ok(article.body_markdown.includes("PS5를 더 오래 쓰는 선택이 합리적인가?"), "approved question preserved");
assert.equal(article.status, "approved", "still approved, not published by gate");
const repairedMetrics = JSON.parse(article.metadata_json).metrics;
assert.ok(!repairedMetrics.some((m) => /^(연도|기간)$/.test(m.label)), "generic metrics replaced: " + JSON.stringify(repairedMetrics));
assert.ok(repairedMetrics.some((m) => m.label === "PS Plus 활성 이용자"), "context metric derived: " + JSON.stringify(repairedMetrics));
console.log("quality gate approved metrics regression ok");

/* 6) 수정 요청은 사실 검증 AI를 먼저 돌리지 않고 바로 수정한다.
   주장이 0건이어도 AI 호출은 편집 1회뿐이고, 입력은 본문 중복
   없이 코멘트가 맨 앞이며, thinking은 LOW다. */
claims.splice(0, claims.length);
article = { ...article, status: "in_review" };
const callsBefore = aiCalls;
res = await post({ articleId: 19, action: "revise", comment: "제목을 더 구체적으로" });
assert.equal(res.status, 201);
data = await res.json();
assert.equal(aiCalls - callsBefore, 1, "revise calls editing once, no fact-check AI first");
const lastReq = aiRequests[aiRequests.length - 1];
assert.equal(Object.keys(lastReq.input)[0], "required_changes", "comment first in input");
assert.ok(!("article" in lastReq.input), "body not duplicated in input");
assert.ok(lastReq.input.required_changes.some((c) => c.includes("제목을 더 구체적으로")), "comment in required_changes");
assert.ok(lastReq.input.data_features && typeof lastReq.input.data_features === "object", "current data_features passed to editing agent");
assert.match(lastReq.system, /required_changes가 있으면 그것이 최우선/, "comment priority in prompt");
assert.ok(Number.isFinite(data.revision.elapsedMs), "elapsed reported");
assert.equal(article.status, "in_review", "revise does not publish");
console.log("quality gate revise fast-path regression ok");

/* 7) 회귀: 독자 판단 질문이 다른 섹션에만 있거나 투표에만 있으면
   수정 요청·게이트 재실행을 해도 reader_question·data_poll 차단이
   남았다. 게이트 실행만으로 질문이 독자 판단 마지막 줄로 모이고
   투표와 일치해야 한다. 발행은 하지 않는다. */
claims.push(...[1, 2, 3].map((i) => ({ id: i, article_id: 19, claim_text: "주장 " + i, verification_status: "supported" })));
const readerGateBody = (extra) => [
  "## 핵심 사실", "", "PC 게이머 보도에 따르면 신작 발표가 나왔다. " + prose(45), "", images, "",
  "## 데이터로 본 차이", "", prose(18, 100), "",
  "| 항목 | 수치 | 비고 |", "| --- | --- | --- |", "| 판매량 | 100만 대 | 보도 기준 |", "| 긍정률 | 90% | 스팀 기준 |", "",
  "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "", extra,
  "## 출처", "", "- [PC 게이머 PC Gamer](https://www.pcgamer.com/games/example)",
  "- [폴리곤 Polygon](https://www.polygon.com/example)", "- [게임스팟 GameSpot](https://www.gamespot.com/example)",
].join("\n");
article = { ...article, status: "in_review",
  metadata_json: JSON.stringify({ metrics: [{ label: "판매량", value: "100만 대" }, { label: "긍정률", value: "90%" }, { label: "경력", value: "13년" }], poll: { question: "옛 투표 질문으로 지금 사도 되는가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: readerGateBody("## 남은 확인 사항\n\n후속 발표를 기다리겠는가?\n") };
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes7 = data.result.blockers.map((b) => b.code);
for (const code of ["reader_question", "duplicate_question", "data_poll", "poll_question_mismatch"]) {
  assert.ok(!codes7.includes(code), code + " cleared by gate repair: " + codes7.join(","));
}
assert.ok(article.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0].trimEnd().endsWith("후속 발표를 기다리겠는가?"), "outside question moved to reader end");
assert.equal(JSON.parse(article.metadata_json).poll.question, "후속 발표를 기다리겠는가?", "poll synced to reader question");
assert.equal(article.status, "in_review", "gate repair does not publish");

article = { ...article, status: "in_review",
  metadata_json: JSON.stringify({ metrics: [{ label: "판매량", value: "100만 대" }, { label: "긍정률", value: "90%" }, { label: "경력", value: "13년" }], poll: { question: "투표에만 있는 질문으로 지금 사도 되는가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: readerGateBody("") };
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes8 = data.result.blockers.map((b) => b.code);
for (const code of ["reader_question", "data_poll", "poll_question_mismatch"]) {
  assert.ok(!codes8.includes(code), code + " cleared from poll question: " + codes8.join(","));
}
assert.ok(article.body_markdown.split("## 독자 판단")[1].split(/\n## /)[0].trimEnd().endsWith("투표에만 있는 질문으로 지금 사도 되는가?"), "poll question inserted into reader section");
assert.equal(article.status, "in_review", "poll repair does not publish");
console.log("quality gate reader question regression ok");

/* 8) 회귀(id=26): 수정 요청으로 발표일을 본문에 한국어 표기로
   넣었는데 지표 ISO 표기와 다르다는 이유로 metric_not_in_body가
   반복됐다. 게이트 재실행만으로 날짜 표기가 맞춰지고 개발사·
   퍼블리셔는 전용 필드로 이동하며 차단이 사라져야 한다. */
article = { ...article, status: "in_review",
  metadata_json: JSON.stringify({ metrics: [
    { label: "개발사", value: "IO Interactive" },
    { label: "퍼블리셔", value: "Amazon MGM Studios" },
    { label: "발표일", value: "2026-12-18" },
    { label: "BAFTA 후보", value: "10개 부문" },
  ], poll: { question: "후속작을 기다리겠는가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: [
    "## 핵심 사실", "", "IO Interactive는 2026년 12월 18일 후속작 개발을 발표했다. 전작은 500만 장 이상 팔렸고 BAFTA 후보 10개 부문에 올랐다. 담당 개발자는 번지에서 13년 경력을 쌓았다. " + prose(45), "", images, "",
    "## 데이터로 본 차이", "", prose(18, 100), "",
    "| 항목 | 수치 | 비고 |", "| --- | --- | --- |", "| BAFTA 후보 | 10개 부문 | 전작 기준 |", "| 경력 | 13년 | 보도 기준 |", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "후속작을 기다리겠는가?", "",
    "## 출처", "", "- [PC 게이머 PC Gamer](https://www.pcgamer.com/games/example)",
    "- [폴리곤 Polygon](https://www.polygon.com/example)", "- [게임스팟 GameSpot](https://www.gamespot.com/example)",
  ].join("\n") };
res = await post({ articleId: 19 });
assert.equal(res.status, 201);
data = await res.json();
const codes9 = data.result.blockers.map((b) => b.code);
assert.ok(!codes9.includes("metric_not_in_body"), "Korean date clears ISO metric blocker: " + codes9.join(","));
assert.ok(!codes9.includes("data_metrics"), "body metrics refill after company metrics move: " + codes9.join(","));
const reconciledMeta = JSON.parse(article.metadata_json);
assert.equal(reconciledMeta.developer, "IO Interactive", "developer field saved");
assert.equal(reconciledMeta.publisher, "Amazon MGM Studios", "publisher field saved");
assert.ok(!reconciledMeta.metrics.some((m) => /^(개발사|퍼블리셔)$/.test(m.label)), "company metrics removed");
assert.ok(!reconciledMeta.metrics.some((m) => m.label === "발표일"), "announcement date is not a metric: " + JSON.stringify(reconciledMeta.metrics));
assert.equal(article.status, "in_review", "metric reconcile does not publish");
console.log("quality gate metric date regression ok");

/* 9) 회귀(id=31·33): 승인 상태 초안은 수정 요청이 거부되고, 빈 섹션·
   상투 캡션·인용 매체 출처 누락은 AI 수정을 반복해도 남았다.
   승인 상태에서도 수정이 되고 결정적 수리로 차단이 풀려야 한다. */
sources.splice(0, sources.length,
  { id: 1, article_id: 19, source_url: "https://www.ign.com/articles/layton-review", canonical_url: "https://www.ign.com/articles/layton-review", source_name: "IGN", reliability_score: 0.9 });
candidateRow = { id: 7, title: "Layton review", url: sources[0].source_url, source_id: 1, cross_sources_json: "[]" };
article = { ...article, status: "approved", category: "게임 리뷰",
  title: "레벨파이브 레이튼 신작, 13년 만의 귀환과 평가",
  metadata_json: JSON.stringify({ metrics: [{ label: "전작 간격", value: "13년" }, { label: "긍정률", value: "90%" }], poll: { question: "신작 발표를 기다리겠는가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: [
    "## 핵심 사실", "", "IGN 보도에 따르면 레이튼 신작이 돌아온다. 구매 전에 확인할 기준이 있다. " + prose(30), "",
    "![Layton Br 대표 이미지](https://cdn.example.com/layton.jpg)",
    "*Layton Br 대표 이미지. 이미지 출처: IGN*", "",
    "## 13년 만의 귀환과 스팀펑크 세계관", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(6), "신작 발표를 기다리겠는가?", "",
    "## 출처", "", "- [원본 기사](https://www.ign.com/articles/layton-review)",
  ].join("\n") };
const callsBefore9 = aiCalls;
res = await post({ articleId: 19, action: "revise", comment: "차단 사유를 고쳐줘" });
assert.equal(res.status, 201, "approved article revise not rejected");
data = await res.json();
const codes10 = data.result.blockers.map((b) => b.code);
for (const code of ["empty_section", "caption_generic", "source_mismatch"]) {
  assert.ok(!codes10.includes(code), code + " cleared on approved revise: " + codes10.join(","));
}
assert.equal(data.revision.resolved, data.result.blockers.length === 0, "resolved flag matches remaining blockers");
assert.ok(Array.isArray(data.revision.remainingBlockers), "remaining blockers reported honestly");
assert.equal(article.status, "approved", "revise does not publish or unapprove");
assert.ok(aiCalls - callsBefore9 <= 2, "bounded AI attempts: " + (aiCalls - callsBefore9));
console.log("quality gate approved revise regression ok");
