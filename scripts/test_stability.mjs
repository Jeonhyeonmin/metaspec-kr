import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* 안정성 회귀(id=22): 수리가 만든 지표를 게이트가 다시 막거나,
   승인 상태라 결정적 수리를 건너뛰어 발행에서 처음 막히면 안 된다.
   수동 수정 없이 승인 -> 발행까지 가는지 실제 코드로 검증한다. */
const { sanitizeDataFeatures, deriveDataFeatures, mergeDataFeatures, dataFeatureBlockers, extractContextMetrics } =
  await import("../functions/api/admin/_data-features.js");
const { ensureChartBlock, numericChartRows } = await import("../functions/api/admin/_draft-repair.js");

/* 지표 품질 불변식: 맨 연도·날짜는 지표가 아니고, 일반 라벨은
   판단 지표가 충분하면 남지 않는다. */
const cleaned = sanitizeDataFeatures({ metrics: [
  { label: "연도", value: "2026년" }, { label: "기간", value: "26일" },
  { label: "가격", value: "1,000달러" }, { label: "PS5 누적 판매량", value: "1억 대 이상" },
  { label: "PS Plus 활성 이용자", value: "1억 2,300만 명" }, { label: "PS6 예상 가격", value: "1,000달러" },
] });
assert.ok(!cleaned.metrics.some((m) => m.value === "2026년"), "bare year dropped: " + JSON.stringify(cleaned.metrics));
assert.ok(cleaned.metrics.filter((m) => /^(연도|기간|가격|확인된 수치)$/.test(m.label)).length <= 1,
  "generic labels capped: " + JSON.stringify(cleaned.metrics));
assert.ok(cleaned.metrics.length >= 3, "specific metrics kept");

/* 문맥 추출: 연도·기간 나열은 버리고 판단 수치를 라벨과 함께 뽑는다. */
const context = extractContextMetrics(
  "2026년 12월 18일 보도에서 PS5 누적 판매량이 1억 대를 돌파했고 PS Plus 활성 이용자는 1억 2,300만 명이다. " +
  "행사 기간은 26일이며 최대 할인율은 90%까지 올랐다. 최근 24시간 최고 동접은 4,564명으로 집계됐다.");
assert.ok(!context.some((m) => /2026년|26일/.test(m.value)), "year/duration excluded: " + JSON.stringify(context));
assert.ok(context.some((m) => /판매량/.test(m.label) && /1억/.test(m.value)), "sales metric: " + JSON.stringify(context));
assert.ok(context.some((m) => /할인율/.test(m.label) && m.value === "90%"), "discount metric");
assert.ok(context.some((m) => /동접/.test(m.label)), "concurrent metric");

/* 표·차트에서 지표 파생: 기존 generic 지표가 있어도 교체된다. */
const body = [
  "## 데이터로 본 차이", "",
  "| 항목 | 수치 | 비고 |", "| --- | --- | --- |",
  "| PS5 누적 판매량 | 1억 대 이상 | 보도 기준 |",
  "| PS Plus 활성 이용자 | 1억 2,300만 명 | 보도 기준 |",
  "| PS6 예상 가격 | 1,000달러 | 전망 기준 |", "",
  "## 독자 판단", "", "지금 PS5를 사도 되는가?",
].join("\n");
const derived = deriveDataFeatures({ draft: { body_markdown: body } });
const merged = mergeDataFeatures(
  { metrics: [{ label: "연도", value: "2026년" }, { label: "기간", value: "26일" }, { label: "가격", value: "1,000달러" }] },
  derived);
assert.ok(merged.metrics.length >= 3, "derived metrics fill: " + JSON.stringify(merged.metrics));
assert.ok(!dataFeatureBlockers(merged, { body_markdown: body }).some((b) => b.code.startsWith("data_")),
  "no data blockers after repair: " + JSON.stringify(dataFeatureBlockers(merged, { body_markdown: body })));

/* 같은 단위 표는 차트가 자동 생성되고, 단위가 섞인 표는 차트 차단이 아니다. */
const chartBody = ensureChartBlock("| 항목 | 긍정률 |\n| --- | --- |\n| 전체 | 91% |\n| 최근 | 88% |\n| 지난달 | 85% |");
assert.ok(chartBody.includes("```chart"), "chart block inserted for same-unit table with 3+ rows");
assert.equal(numericChartRows(body).chartable, false, "mixed-unit table is not chartable");

/* 승인 상태 발행: 결정적 수리 + 게이트 재평가 후 수동 수정 없이 발행. */
const out = mkdtempSync(join(tmpdir(), "metaspec-stability-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/publishing/_publish.ts", "--format", "esm", "--file", join(out, "publish.mjs")], { stdio: "ignore" });
const { publishArticle } = await import(join(out, "publish.mjs"));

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
  .concat([0, 1].map((i) => `![선수들이 터널에서 걸어 나오는 장면 ${i}](https://media.other.com/b${i}.jpg)\n*터널을 빠져나와 경기장으로 향하는 선수들 ${i}. 이미지 출처: Other*`)).join("\n\n");
let article = {
  id: 22, candidate_id: 9, slug: "sony-no-rush-for-ps6-ps5-doing-well",
  title: "소니 PS6 출시 서두르지 않는다 PS5 누적 판매 1억 대 돌파",
  subtitle: "PS5 판매 호조", category: "게임 소식", status: "approved",
  author_name: "ai-writing", tags_json: JSON.stringify(["PS6", "PS5", "소니"]),
  summary: "소니가 PS5 누적 판매량 1억 대 돌파와 가격 인상에도 이어지는 판매 흐름을 근거로 PS6 출시를 서두르지 않겠다고 밝혔다. 확인된 수치와 아직 공개되지 않은 출시 일정, 가격 전망을 나눠 정리했다.",
  metadata_json: JSON.stringify({ metrics: [
    { label: "연도", value: "2026년" }, { label: "기간", value: "26일" },
    { label: "가격", value: "1,000달러" }, { label: "PS5 누적 판매량", value: "1억 대 이상" },
  ], poll: { question: "지금 PS5를 사도 되는가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] }),
  body_markdown: [
    "## 핵심 사실", "",
    "게임스팟 보도에 따르면 소니는 PS5 누적 판매량이 1억 대를 돌파했고 PS Plus 활성 이용자는 1억 2,300만 명이라고 밝혔다. " + prose(42), "", images, "",
    "## 데이터로 본 차이", "", prose(16, 100), "",
    "| 항목 | 수치 | 비고 |", "| --- | --- | --- |",
    "| PS5 누적 판매량 | 1억 대 이상 | 보도 기준 |",
    "| PS Plus 활성 이용자 | 1억 2,300만 명 | 보도 기준 |",
    "| PS6 예상 가격 | 1,000달러 | 전망 기준 |", "",
    "## 독자 판단", "", "구매 전에 확인할 기준이 있다. ".repeat(8), "", "지금 PS5를 사도 되는가?", "",
    "## 출처", "", "- [게임스팟 GameSpot](https://www.gamespot.com/example)", "- [예시 Example](https://example.com/other)",
  ].join("\n"),
};
const sources = [
  { id: 1, article_id: 22, source_url: "https://www.gamespot.com/example", canonical_url: "https://www.gamespot.com/example", source_name: "GameSpot", reliability_score: 0.9 },
  { id: 2, article_id: 22, source_url: "https://example.com/other", canonical_url: "https://example.com/other", source_name: "Example", reliability_score: 0.9 },
];
const claims = [1, 2, 3].map((i) => ({ id: i, article_id: 22, claim_text: "주장 " + i, verification_status: "supported" }));
let latestGate = { outcome: "needs_revision", total_score: 35, blockers_json: JSON.stringify([{ code: "data_metrics_quality", message: "핵심 지표 라벨이 중복되거나 연도·기간 같은 일반 수치 나열입니다." }]), content_hash: "stale" };
const db = {
  prepare(sql) {
    return {
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("FROM articles WHERE id")) return article;
        if (sql.includes("SELECT metadata_json")) return { metadata_json: article.metadata_json };
        if (sql.includes("FROM article_candidates")) return { id: 9, title: "Sony PS6", url: sources[0].source_url, source_id: 1, cross_sources_json: "[]" };
        if (sql.includes("FROM quality_gate_results")) return latestGate;
        return null;
      },
      async all() {
        if (sql.includes("PRAGMA")) return { results: [{ name: "id" }, { name: "metadata_json" }] };
        if (sql.includes("article_sources")) return { results: sources };
        if (sql.includes("claim_evidence")) return { results: [] };
        if (sql.includes("FROM claims")) return { results: claims };
        if (sql.includes("editorial_reviews")) return { results: [{ reviewer_type: "human", decision: "approved" }] };
        return { results: [] };
      },
      async run() {
        const args = this.args || [];
        if (sql.startsWith("UPDATE articles SET metadata_json")) article = { ...article, metadata_json: args[0] };
        else if (sql.startsWith("UPDATE articles SET title")) {
          article = { ...article, title: args[0], subtitle: args[1], summary: args[2], body_markdown: args[3], category: args[4], tags_json: args[5] };
        } else if (sql.includes("INSERT INTO quality_gate_results")) {
          latestGate = { article_id: args[0], total_score: args[4], outcome: args[5], blockers_json: args[6], breakdown_json: args[7], content_hash: args[8] };
        } else if (sql.includes('UPDATE articles SET status = "published"')) article = { ...article, status: "published" };
        return { meta: { changes: 1, last_row_id: 1 } };
      },
    };
  },
};
globalThis.fetch = async (url, init) => {
  assert.match(String(url), /api\.github\.com/);
  if (!init || init.method === undefined) return new Response("{}", { status: 404 });
  return new Response(JSON.stringify({ commit: { sha: "abc123", html_url: "https://github.com/example/commit/abc123" } }), { status: 201 });
};
const result = await publishArticle({ GITHUB_TOKEN: "test-token" }, db, 22, "admin@test", false);
assert.equal(result.published, true, "approved article publishes after deterministic repair");
assert.equal(article.status, "published");
assert.equal(latestGate.outcome, "publish_candidate", "gate re-evaluated at publish: " + latestGate.blockers_json);
const finalMeta = JSON.parse(article.metadata_json);
assert.ok(finalMeta.metrics.length >= 3 && !finalMeta.metrics.some((m) => m.value === "2026년"),
  "metrics repaired: " + JSON.stringify(finalMeta.metrics));
console.log("stability tests ok:", JSON.stringify(finalMeta.metrics));
