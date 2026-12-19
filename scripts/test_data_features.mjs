import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
/* 데이터 기능이 재료→메타데이터→발행 frontmatter까지 살아남고,
   게이트가 누락을 잡는지 실제 코드로 검증한다. */
const { sanitizeDataFeatures, deriveDataFeatures, mergeDataFeatures, dataFeatureBlockers, frontmatterDataLines, reconcileDataFeatures, metricInBody } =
  await import("../functions/api/admin/_data-features.js");

/* 스키마 밖 값·범위 밖 값은 버리고 맞는 값만 남긴다. */
const cleaned = sanitizeDataFeatures({
  metrics: [{ label: "긍정률", value: "91%" }, { label: "", value: "x" }, { label: "스팀 가격", value: "66,000원" }],
  appId: 12345, priceKrw: 66000, steamPositiveRate: 150, criticScore: 88,
  poll: { question: "구매하겠는가?", options: ["그렇다", "아니다"] },
  reactions: ["기대", "관망"],
  patchHistory: [{ version: "1.1", date: "2026-12-01", summary: "안정화", positiveRate: 80 }, { version: "x" }],
  bogusField: "drop",
});
assert.equal(cleaned.metrics.length, 2);
assert.equal(cleaned.steamAppId, 12345, "appId에서 steamAppId 보완");
assert.equal(cleaned.steamPositiveRate, undefined, "범위 밖 긍정률 제거");
assert.equal(cleaned.reactions, undefined, "3개가 아닌 reactions 제거");
assert.equal(cleaned.patchHistory.length, 1);
assert.equal(cleaned.bogusField, undefined);

/* 재료 실측 + 원문 수치 + 독자 질문으로 결정적 파생. */
const derived = deriveDataFeatures({
  material: {
    steamData: { game: "Example Game", appId: 999, steamAppId: 999, priceKrw: 66000, steamPositiveRate: 91, releaseDate: "2026년 3월 1일", developer: "Example Studio" },
    metrics: [{ label: "확인된 수치", value: "120GB" }, { label: "확인된 수치", value: "60fps" }],
  },
  draft: { body_markdown: "## 독자 판단\n\n출시일에 바로 구매하겠는가?\n" },
});
assert.ok(derived.metrics.length >= 3, "metrics 3개 이상: " + JSON.stringify(derived.metrics));
assert.equal(derived.metrics[0].label, "스팀 긍정률");
assert.ok(derived.poll?.question.includes("구매"), "독자 질문 투표 파생");
assert.equal(dataFeatureBlockers(derived).length, 0, "채워진 메타데이터는 차단 없음");

/* 비어 있으면 게이트 차단 사유가 나온다. */
const emptyBlockers = dataFeatureBlockers({});
assert.ok(!emptyBlockers.some((b) => b.code === "data_metrics"), "지표 개수는 강제하지 않는다");
assert.ok(!emptyBlockers.some((b) => b.code === "data_poll"), "투표는 강제하지 않는다");
assert.ok(dataFeatureBlockers({ appId: 1, metrics: derived.metrics, poll: derived.poll })
  .some((b) => b.code === "data_steam"), "appId만 있고 실측 없으면 차단");

/* AI 문맥 선택이 재료 실측 위에 얹히고 metrics는 합쳐진다. */
const merged = mergeDataFeatures(derived, {
  sentimentSplit: [{ bucket: "최근", positiveRate: 88, focus: "최적화" }],
  metrics: [{ label: "판매량", value: "200만 개" }],
});
assert.ok(merged.sentimentSplit?.length === 1);
assert.ok(merged.metrics.some((m) => m.label === "판매량") && merged.metrics.length <= 4);
assert.equal(merged.priceKrw, 66000, "재료 실측 유지");

/* 발행 frontmatter 왕복: buildMarkdown이 데이터 필드를 내보낸다. */
const out = mkdtempSync(join(tmpdir(), "metaspec-data-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/publishing/_publish.ts", "--format", "esm", "--file", join(out, "publish.mjs")], { stdio: "ignore" });
const { buildMarkdown } = await import(join(out, "publish.mjs"));
const markdown = buildMarkdown({
  id: 7, title: "예시 개발사 Example Game 출시일 확정과 가격 비교", summary: "요약 문장이다. ".repeat(8),
  category: "게임 소식", tags_json: JSON.stringify(["Example Game", "출시", "가격"]),
  body_markdown: "## 핵심 사실\n\n본문이다.", metadata_json: JSON.stringify(merged),
}, "hash123");
for (const key of ["metrics:", "appId:", "priceKrw:", "steamPositiveRate:", "poll:", "sentimentSplit:", "developer:"]) {
  assert.ok(markdown.includes("\n" + key), "frontmatter에 " + key + " 포함");
}
assert.ok(markdown.includes('gameTitle: "Example Game"'), "gameTitle은 메타데이터 게임명");
const lines = frontmatterDataLines(merged);
assert.ok(lines.every((l) => /^[A-Za-z_]+: /.test(l)), "frontmatter 줄 형식");

/* 게이트가 데이터 누락을 차단 사유로 잡는다. */
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/quality-gate/_gate.ts", "--format", "esm", "--file", join(out, "gate.mjs")], { stdio: "ignore" });
const { evaluateQualityGate } = await import(join(out, "gate.mjs"));
const article = {
  title: "예시 개발사 Example Game 출시일 확정과 가격 비교", summary: "요약 문장이다. ".repeat(8),
  subtitle: "부제", category: "게임 소식", slug: "example-game-release", author_name: "ai-writing",
  tags_json: JSON.stringify(["Example Game", "출시", "가격"]),
  body_markdown: "## 핵심 사실\n\n" + "확인된 사실을 전한다. ".repeat(80),
};
const sources = [{ url: "https://example.com/a", reliability_score: 0.9 }, { url: "https://example.org/b", reliability_score: 0.9 }];
const claims = [{ verification_status: "supported" }, { verification_status: "supported" }, { verification_status: "supported" }];
const withoutData = evaluateQualityGate(article, sources, claims, []);
assert.ok(!withoutData.blockers.some((b) => b.code === "data_metrics"), "지표가 없어도 개수로는 막지 않는다");
const withData = evaluateQualityGate({ ...article, metadata_json: JSON.stringify(merged) }, sources, claims, []);
assert.ok(!withData.blockers.some((b) => ["data_metrics", "data_steam", "data_poll"].includes(b.code)), "데이터 채우면 차단 해소: " + JSON.stringify(withData.blockers));

console.log("test_data_features ok:", Object.keys(merged).join(", "));

/* 가격 표에서 의미 있는 지표 파생 + 지표 품질·차트 차단 */
const saleDerived = deriveDataFeatures({ draft: { body_markdown: [
  "| 게임명 | 정가 | 할인가 | 비고 |", "| --- | --- | --- | --- |",
  "| A | $40.00 | $4.00 | 90% 할인 |", "| B | $25.00 | $7.49 | 70% 할인 |", "| C | $25.00 | $20.00 | 20% 할인 |",
  "", "## 독자 판단", "", "할인 때 구매하겠는가?",
].join("\n") } });
assert.ok(saleDerived.metrics.some((m) => m.label === "최고 할인율" && m.value === "90%"), "table metrics derived: " + JSON.stringify(saleDerived.metrics));
assert.ok(saleDerived.poll && saleDerived.reactions?.length === 3, "poll and reactions both derived");
/* 일반 지표는 저장 입구에서 버려져 품질 차단이 아니라 지표 부족으로
   잡히고, 수리가 본문 판단 지표로 채워야 한다. */
assert.equal(sanitizeDataFeatures({ metrics: [{ label: "연도", value: "2026년" }, { label: "연도", value: "2027년" }, { label: "기간", value: "4일" }] }).metrics, undefined, "generic metrics dropped at sanitize");
assert.ok(!dataFeatureBlockers(saleDerived, { body_markdown: "| 항목 | 긍정률 |\n| --- | --- |\n| 전체 | 91% |\n| 최근 | 88% |" })
  .some((b) => b.code === "data_chart"), "차트가 없어도 막지 않는다");
console.log("test_data_features sale regression ok");

/* id=22 회귀: 연도·기간 나열 본문에서도 판단 지표가 나오고,
   이미 저장된 일반 지표는 병합 때 교체돼 차단이 풀린다. */
const sonyBody = [
  "## 핵심 사실", "",
  "2026년 12월 18일 발표에서 소니는 차세대 기기 출시를 서두르지 않겠다고 밝혔다. 행사 기간은 26일이다.",
  "PS5 누적 판매량은 1억 대 이상으로 집계됐고, PS Plus 활성 이용자는 1억 2,500만 명 수준이다.",
  "일부 전망에서는 PS6 예상 가격이 1,000달러에 이를 수 있다고 본다.",
  "", "## 독자 판단", "", "PS5를 더 오래 쓰는 선택이 합리적인가?",
].join("\n");
const sonyDerived = deriveDataFeatures({ draft: { body_markdown: sonyBody } });
assert.ok(sonyDerived.metrics.length >= 3, "sony metrics 3개 이상: " + JSON.stringify(sonyDerived.metrics));
assert.ok(sonyDerived.metrics.some((m) => m.label === "PS5 누적 판매량" && m.value === "1억 대 이상"), "판매량 지표: " + JSON.stringify(sonyDerived.metrics));
assert.ok(sonyDerived.metrics.some((m) => m.label === "PS Plus 활성 이용자"), "활성 이용자 지표: " + JSON.stringify(sonyDerived.metrics));
assert.ok(sonyDerived.metrics.some((m) => m.label === "PS6 예상 가격" && m.value === "1,000달러"), "예상 가격 지표: " + JSON.stringify(sonyDerived.metrics));
assert.ok(!sonyDerived.metrics.some((m) => /^(연도|기간|확인된 수치)$/.test(m.label)), "일반 라벨 없음: " + JSON.stringify(sonyDerived.metrics));
const storedGeneric = {
  metrics: [
    { label: "연도", value: "2026년" }, { label: "기간", value: "26일" },
    { label: "가격", value: "1,000달러" }, { label: "PS5 누적 판매량", value: "1억 대 이상" },
  ],
  poll: sonyDerived.poll, reactions: sonyDerived.reactions,
};
assert.ok(!sanitizeDataFeatures(storedGeneric).metrics.some((m) => /^(연도|기간)$/.test(m.label)), "저장된 일반 지표는 버려진다");
const repairedMeta = mergeDataFeatures(storedGeneric, sonyDerived);
assert.ok(!repairedMeta.metrics.some((m) => /^(연도|기간|확인된 수치)$/.test(m.label)), "병합 후 일반 지표 제거: " + JSON.stringify(repairedMeta.metrics));
assert.ok(!dataFeatureBlockers(repairedMeta).some((b) => b.code === "data_metrics_quality"), "교체 후 품질 차단 해소: " + JSON.stringify(repairedMeta.metrics));
console.log("test_data_features sony metrics regression ok");

/* 회귀: 굵은 글씨 질문도 투표로 뽑히고 본문 질문과 일치해야 한다. */
{
  const boldDerived = deriveDataFeatures({ draft: { body_markdown: "## 독자 판단\n\n기준을 확인했다.\n\n**지금 사도 되는가?**\n" } });
  assert.equal(boldDerived.poll?.question, "지금 사도 되는가?", "bold reader question derived as poll");
  assert.ok(boldDerived.reactions?.length === 3, "reactions derived with poll");
  console.log("test_data_features bold reader question ok");
}

/* 회귀(id=26): AI가 발표일을 본문에 "2026년 12월 18일"로 넣었는데
   지표의 ISO 표기 "2026-12-18"와 문자열이 다르다는 이유로
   metric_not_in_body가 반복됐다. 개발사·퍼블리셔도 지표에 섞여
   있었다. 날짜·통화·억/만 등가 표기는 인정하고, 회사명은 전용
   필드로 옮기며, 본문에 없는 옛 지표는 교체돼야 한다. */
{
  const body = [
    "## 핵심 사실", "",
    "IO Interactive는 2026년 12월 18일 후속작 개발을 발표했다. 전작은 2026년 12월 15일 기준 500만 장 이상 판매됐고 BAFTA 후보 10개 부문에 올랐다.",
    "스위치 2 버전은 2027년 3월 18일 출시 예정이다.", "",
    "## 독자 판단", "", "후속작을 기다리겠는가?",
  ].join("\n");
  const stored = {
    metrics: [
      { label: "개발사", value: "IO Interactive" },
      { label: "퍼블리셔", value: "Amazon MGM Studios" },
      { label: "발표일", value: "2026-12-18" },
      { label: "BAFTA 후보", value: "10개 부문" },
    ],
    poll: { question: "후속작을 기다리겠는가?", options: ["그렇다", "아니다"] },
    reactions: ["유용함", "관망 중", "아쉽다"],
  };
  assert.ok(!dataFeatureBlockers(stored, { body_markdown: body }).some((b) => b.code === "metric_not_in_body"),
    "Korean date satisfies ISO metric");
  assert.equal(metricInBody({ label: "예상 가격", value: "$1,000" }, "예상 가격은 1,000달러 수준이다."), true, "currency notation equivalence");
  assert.equal(metricInBody({ label: "판매량", value: "500만 장 이상" }, body), true, "copies unit in body");
  assert.equal(metricInBody({ label: "누적 판매량", value: "100만 대" }, "누적 판매량은 1,000,000대를 넘겼다."), true, "Korean large-unit equivalence");
  assert.equal(metricInBody({ label: "발표일", value: "2026-12-19" }, body), false, "different date still blocked");
  const reconciled = reconcileDataFeatures(stored, body);
  assert.equal(reconciled.developer, "IO Interactive", "developer moved out of metrics");
  assert.equal(reconciled.publisher, "Amazon MGM Studios", "publisher moved out of metrics");
  assert.ok(!reconciled.metrics.some((m) => /^(개발사|퍼블리셔)$/.test(m.label)), "company metrics removed");
  /* 발표일은 판단 지표가 아니라 지표에서 빠진다(id=26: 발표일
     지표를 본문에 맞추려 같은 날짜를 다섯 번 반복했다). */
  assert.ok(!reconciled.metrics.some((m) => m.label === "발표일"), "announcement date not a metric: " + JSON.stringify(reconciled.metrics));
  assert.ok(reconciled.metrics.some((m) => m.label === "판매량" && m.value === "500만 장 이상"), "sales copies metric extracted: " + JSON.stringify(reconciled.metrics));
  assert.ok(reconciled.metrics.length >= 3, "body metrics refill to 3: " + JSON.stringify(reconciled.metrics));
  assert.equal(dataFeatureBlockers(reconciled, { body_markdown: body }).length, 0,
    "reconciled metadata has no blockers: " + JSON.stringify(dataFeatureBlockers(reconciled, { body_markdown: body })));

  const stale = reconcileDataFeatures({
    metrics: [{ label: "발표일", value: "2026-12-19" }, { label: "판매량", value: "999만 대" }, { label: "긍정률", value: "12%" }],
    poll: stored.poll, reactions: stored.reactions,
  }, body);
  assert.ok(!stale.metrics.some((m) => ["2026-12-19", "999만 대", "12%"].includes(m.value)), "stale metrics do not survive reconcile");
  /* 발표일은 지표로 세지 않으므로, BAFTA 하나뿐인 본문은 전용
     필드의 스팀 실측(긍정률·리뷰 수)으로 채워야 3개가 된다. */
  const filled = reconcileDataFeatures({ ...stored, steamPositiveRate: 91, steamReviewRadar: { overallPositive: 91, totalReviews: 15000 } }, "## 핵심 사실\n\n2026년 12월 18일 발표했다. BAFTA 후보 10개 부문에 올랐다.\n\n## 독자 판단\n\n후속작을 기다리겠는가?");
  assert.ok(filled.metrics.length >= 3 && filled.metrics.some((m) => m.label === "스팀 긍정률"), "steam field metric fills to 3: " + JSON.stringify(filled.metrics));
  /* 실제 id=26 본문 형태: 발표와 출시가 한 문장에 있고, 판매량은
     "500만 장을 넘겼다"로만 쓰였다. 날짜 라벨을 문장 전체에서
     발표 우선으로 잡으면 출시일이 발표일로 중복 제거되고, 장
     단위를 판매로 보지 않으면 지표가 발표일·BAFTA 2개만 남아
     data_metrics 차단이 반복된다. */
  const variantBody = [
    "## 핵심 사실", "",
    "IO Interactive는 2026년 12월 18일 후속작 개발을 공식화했다. 후속작 발표와 함께 스위치 2 버전은 2027년 3월 18일 출시 예정이라고 밝혔다.",
    "전작은 500만 장을 넘겼고 BAFTA 후보 10개 부문에 올랐다.", "",
    "## 독자 판단", "", "후속작을 기다리겠는가?",
  ].join("\n");
  const variant = reconcileDataFeatures(stored, variantBody);
  assert.ok(variant.metrics.some((m) => m.label === "판매량" && m.value === "500만 장"), "copies unit alone is sales: " + JSON.stringify(variant.metrics));
  assert.ok(variant.metrics.some((m) => m.label === "스위치 2 출시일" && m.value === "2027년 3월 18일"), "nearest keyword labels release date: " + JSON.stringify(variant.metrics));
  assert.ok(variant.metrics.length >= 3, "variant body refills metrics: " + JSON.stringify(variant.metrics));
  assert.equal(dataFeatureBlockers(variant, { body_markdown: variantBody }).length, 0,
    "variant body has no blockers: " + JSON.stringify(dataFeatureBlockers(variant, { body_markdown: variantBody })));
  /* 전용 필드 평점·리뷰 수로 채운 지표는 산문에 없어도 근거가
     있어 metric_not_in_body로 다시 막히면 안 된다. */
  const thinBody = "## 핵심 사실\n\n2026년 12월 18일 발표했다. BAFTA 후보 10개 부문에 올랐다.\n\n## 독자 판단\n\n후속작을 기다리겠는가?";
  const criticFilled = reconcileDataFeatures({ ...stored, criticScore: 88, steamPositiveRate: 90 }, thinBody);
  assert.equal(dataFeatureBlockers(criticFilled, { body_markdown: thinBody }).length, 0,
    "critic score field metric not blocked: " + JSON.stringify(dataFeatureBlockers(criticFilled, { body_markdown: thinBody })));
  const radarFilled = reconcileDataFeatures({ ...stored, steamReviewRadar: { totalReviews: 12345, recentPositive: 90, overallPositive: 91 } }, thinBody);
  assert.ok(radarFilled.metrics.length >= 3, "radar field metrics fill: " + JSON.stringify(radarFilled.metrics));
  assert.equal(dataFeatureBlockers(radarFilled, { body_markdown: thinBody }).length, 0,
    "radar field metrics not blocked: " + JSON.stringify(dataFeatureBlockers(radarFilled, { body_markdown: thinBody })));
  /* 실제 id=26 메타데이터: 스팀 긍정률 90, 출시일 "2026"(맨 연도),
     리뷰 15,000건. 맨 연도가 네 번째 지표를 차지하면 안 되고
     리뷰 수가 들어가야 한다. */
  const actual = reconcileDataFeatures({
    ...stored, steamPositiveRate: 90, releaseDate: "2026",
    steamReviewRadar: { overallPositive: 90, totalReviews: 15000 },
  }, thinBody);
  assert.ok(actual.metrics.some((m) => m.label === "스팀 리뷰 수" && m.value === "15,000건"), "review count metric: " + JSON.stringify(actual.metrics));
  assert.ok(!actual.metrics.some((m) => m.value === "2026"), "bare year release date not a metric: " + JSON.stringify(actual.metrics));
  assert.equal(dataFeatureBlockers(actual, { body_markdown: thinBody }).length, 0,
    "actual id=26 metadata has no blockers: " + JSON.stringify(dataFeatureBlockers(actual, { body_markdown: thinBody })));
  /* id=26 재발 방지: 빈 값 문자열, 맨 연도 지표, 롱리스트 표기,
     차단 문구의 내부 표기 복제 유도. */
  const nullish = sanitizeDataFeatures({ subscription: "None", developer: "null", publisher: "undefined", metrics: [{ label: "출시일", value: "2026" }, { label: "발표일", value: "2026년 12월 18일" }, { label: "판매량", value: "500만 장 이상" }] });
  assert.equal(nullish.subscription, undefined, "None subscription dropped at sanitize");
  assert.equal(nullish.developer, undefined, "null developer dropped at sanitize");
  assert.equal(nullish.publisher, undefined, "undefined publisher dropped at sanitize");
  assert.ok(!nullish.metrics.some((m) => m.value === "2026" || m.label === "발표일"), "bare year and announcement date metrics dropped: " + JSON.stringify(nullish.metrics));
  const longlist = reconcileDataFeatures(stored, "## 핵심 사실\n\n전작은 500만 장 이상 팔렸고 2027년 BAFTA 게임 어워드 10개 부문 롱리스트에 올랐다.\n\n## 독자 판단\n\n후속작을 기다리겠는가?");
  assert.ok(longlist.metrics.some((m) => m.label === "BAFTA 롱리스트"), "longlist not inflated to nominee: " + JSON.stringify(longlist.metrics));
  const notInBody = dataFeatureBlockers({ metrics: [{ label: "판매량", value: "999만 장" }, { label: "스팀 긍정률", value: "90%" }, { label: "스팀 리뷰 수", value: "15,000건" }], poll: stored.poll, reactions: stored.reactions }, { body_markdown: body });
  const metricBlocker = notInBody.find((b) => b.code === "metric_not_in_body");
  assert.ok(metricBlocker && !metricBlocker.message.includes("핵심 지표"), "blocker message has no copyable internal label: " + JSON.stringify(metricBlocker));
  console.log("test_data_features metric reconcile regression ok");
}

/* 회귀(id=27): 개방형 독자 질문에서 파생한 투표에 그렇다/아니다를
   붙여 poll_option_mismatch 차단이 남았다. 파생·재조정 모두 본문
   수리와 같은 변환을 거쳐 질문을 예/아니오 형태로 맞춰야 한다. */
{
  const openBody = [
    "## 핵심 사실", "", "2027년 4월 개봉을 발표했다. 예고편 공개 일정도 확인됐다. ".repeat(6), "",
    "## 독자 판단", "", "판단 기준을 확인했다. ".repeat(6), "",
    "실사 영화 예고편은 어떤 영향을 미칠 것인가?",
  ].join("\n");
  const derived = deriveDataFeatures({ draft: { body_markdown: openBody } });
  assert.equal(derived.poll?.question, "실사 영화 예고편은 영향을 미칠 것으로 보는가?",
    "derived poll question converted: " + JSON.stringify(derived.poll));
  const codes = dataFeatureBlockers(derived, { body_markdown: openBody }).map((b) => b.code);
  assert.ok(!codes.includes("poll_option_mismatch"), "no poll_option_mismatch: " + codes.join(","));
  /* 본문에 질문이 없어 파생 투표가 비어도 옛 개방형 투표는 변환된다. */
  const stalePoll = reconcileDataFeatures(
    { poll: { question: "어떤 반응을 얻을 것인가?", options: ["그렇다", "아니다"] }, reactions: ["유용함", "관망 중", "아쉽다"] },
    "## 핵심 사실\n\n발표 내용을 확인했다. ".repeat(10));
  assert.equal(stalePoll.poll?.question, "반응을 얻을 것으로 보는가?",
    "stale open poll converted: " + JSON.stringify(stalePoll.poll));
  /* 왜·언제 형태도 저장 입구(sanitize)에서 변환돼 게이트까지
     개방형 질문이 살아남지 않는다. */
  const whyPoll = sanitizeDataFeatures({
    poll: { question: "왜 지금 예고편을 공개하는가?", options: ["그렇다", "아니다"] },
    reactions: ["유용함", "관망 중", "아쉽다"],
  });
  assert.equal(whyPoll.poll?.question, "지금 예고편을 공개할 것으로 보는가?",
    "why poll converted at sanitize: " + JSON.stringify(whyPoll.poll));
  const whyCodes = dataFeatureBlockers(whyPoll, { body_markdown: openBody }).map((b) => b.code);
  assert.ok(!whyCodes.includes("poll_option_mismatch"), "no poll_option_mismatch for why poll: " + whyCodes.join(","));
  console.log("test_data_features poll question regression ok");
}

/* 회귀(id=27 발행 후): 지표 개수를 채우려 교차 출처·출처·기준
   시점이 지표로 올라갔다. 이제 개수는 강제하지 않고, 메타 수치는
   지표로 만들지 않는다. 개봉일처럼 판단에 쓰는 값만 남는다. */
{
  const zeldaBody = [
    "## 핵심 사실", "",
    "닌텐도는 2027년 4월 개봉하는 젤다의 전설 실사 영화의 첫 예고편을 전용 다이렉트에서 공개한다고 발표했다. 교차 출처 4곳이 같은 일정을 전했다. 예고편 길이는 2분으로 알려졌다.", "",
    "## 데이터로 본 차이와 영화 프로젝트 주요 지표 비교", "",
    "| 항목 | 수치 |", "| --- | --- |",
    "| 개봉 예정 | 2027년 4월 |", "| 교차 출처 | 4곳 |", "| 예고편 길이 | 2분 |", "",
    "## 독자 판단", "", "예고편이 원작 팬의 기대를 충족할 것으로 보는가?",
  ].join("\n");
  const derived = deriveDataFeatures({ draft: { body_markdown: zeldaBody } });
  assert.ok(derived.metrics.some((m) => m.label === "개봉일"), "개봉일 지표 유지: " + JSON.stringify(derived.metrics));
  assert.ok(!derived.metrics.some((m) => /교차 출처|출처|기준/.test(m.label)), "메타 지표 없음: " + JSON.stringify(derived.metrics));
  const codes = dataFeatureBlockers(derived, { body_markdown: zeldaBody }).map((b) => b.code);
  assert.ok(!codes.includes("data_metrics"), "no data_metrics: " + codes.join(","));
  assert.ok(!codes.includes("metric_not_in_body"), "metrics supported by body: " + codes.join(","));
  assert.ok(!codes.includes("poll_option_mismatch"), "no poll mismatch: " + codes.join(","));
  console.log("test_data_features id27 metrics regression ok");
}

/* 회귀(id=27 발행 후): 표 비고 열 수치까지 지표로 끌어올리던
   채우기를 멈춘다. 교차 출처 행은 지표가 되지 않고, 지표가
   적어도 차단 사유가 생기지 않는다. */
{
  const body = [
    "## 핵심 사실", "",
    "닌텐도는 2027년 4월 개봉하는 실사 영화 예고편을 공개한다고 발표했다. 해외 매체 4곳이 같은 일정을 전했고, 공개 영상은 2분 분량으로 알려졌다. 원작 시리즈는 영화 1편으로 처음 실사화된다.", "",
    "## 데이터로 본 차이", "",
    "| 항목 | 내용 | 비고 |", "| --- | --- | --- |",
    "| 개봉 예정 | 실사 영화 | 2027년 4월 |",
    "| 교차 출처 | 해외 보도 | 4곳 |",
    "| 예고편 길이 | 공개 영상 | 2분 |", "",
    "## 독자 판단", "", "예고편이 기대를 충족할 것으로 보는가?",
  ].join("\n");
  const derived = deriveDataFeatures({ draft: { body_markdown: body } });
  assert.ok(!derived.metrics.some((m) => /교차 출처/.test(m.label)), "교차 출처 지표 없음: " + JSON.stringify(derived.metrics));
  assert.ok(derived.metrics.every((m) => !/비고$/.test(m.label)), "no 비고 label: " + JSON.stringify(derived.metrics));
  const codes = dataFeatureBlockers(derived, { body_markdown: body }).map((b) => b.code);
  assert.ok(!codes.includes("data_metrics"), "no data_metrics: " + codes.join(","));
  assert.ok(!codes.includes("metric_not_in_body"), "metrics supported: " + codes.join(","));
  const reconciled = reconcileDataFeatures(
    { metrics: [{ label: "개봉일", value: "2027년 4월" }, { label: "교차 출처", value: "4곳" }] }, body);
  assert.ok(!reconciled.metrics.some((m) => /교차 출처/.test(m.label)), "교차 출처 지표 제거: " + JSON.stringify(reconciled.metrics));
  console.log("test_data_features id27 variant metrics regression ok");
}

/* 회귀(젤다 영화 발행본): 출처·기준 시점 지표, 연도 차트,
   미확인 구독 문자열, 5열 표가 그대로 발행됐다. 전부 걸러야 한다. */
{
  const { ensureChartBlock, trimBloatedTables } = await import("../functions/api/admin/_draft-repair.js");
  const meta = sanitizeDataFeatures({
    subscription: "확인되지 않았다",
    metrics: [
      { label: "개봉일", value: "2027년 4월 30일" },
      { label: "방송 일정 출처", value: "유로게이머 외 3개사" },
      { label: "방송 일정 기준 시점", value: "2026년 12월 18일" },
      { label: "인터뷰 공개일", value: "2026년 12월 17일" },
    ],
  });
  assert.equal(meta.subscription, undefined, "미확인 구독 문자열 제거");
  assert.deepEqual(meta.metrics.map((m) => m.label), ["개봉일"], "메타 지표 제거: " + JSON.stringify(meta.metrics));
  const yearChart = "본문이다.\n\n```chart\n{\"type\":\"bar\",\"title\":\"일정 비교\",\"items\":[{\"label\":\"방송 연도 (2026년)\",\"value\":2026},{\"label\":\"영화 개봉 연도 (2027년)\",\"value\":2027}],\"source\":\"보도 기준\"}\n```\n";
  assert.ok(!ensureChartBlock(yearChart).includes("```chart"), "연도 차트 제거");
  const twoItem = ensureChartBlock("| 항목 | 긍정률 |\n| --- | --- |\n| 전체 | 91% |\n| 최근 | 88% |");
  assert.ok(!twoItem.includes("```chart"), "항목 2개 표는 차트로 만들지 않는다");
  const bloated = ["| 구분 | 내용 | 출처 | 기준 시점 | 비고 |", "| --- | --- | --- | --- | --- |",
    "| 방송 일정 | 한국 시간 새벽 2시 | 유로게이머 외 3개사 | 2026년 12월 18일 | 전용 다이렉트 |",
    "| 감독 | 웨스 볼 | 실리콘에라 | 같은 날 | 정식 제작 |"].join("\n");
  const trimmed = trimBloatedTables(bloated);
  assert.ok(trimmed.split("\n")[0].split("|").filter(Boolean).length === 3, "5열 표 3열로 축소: " + trimmed);
  const priceTable = ["| 게임 | 정가 | 할인가 | 할인율 | 비고 |", "| --- | --- | --- | --- | --- |",
    "| A | 40,000원 | 4,000원 | 90% | 1월 5일까지 |", "| B | 25,000원 | 7,490원 | 70% | 1월 5일까지 |"].join("\n");
  assert.equal(trimBloatedTables(priceTable), priceTable, "수치 위주 가격 표는 유지");
  console.log("test_data_features zelda data filtering regression ok");
}

/* 회귀(Rusty Lake 겨울 할인 발행본): 할인 종료일이 releaseDate에
   들어가 "출시일 2027년 1월 4일 종료" 지표로 노출됐다. 저장 입구에서
   버리고 본문 추출이 할인 종료일 지표로 다시 만들어야 한다. */
{
  const { extractContextMetrics, metricLabelMismatch } =
    await import("../functions/api/admin/_data-features.js");
  assert.equal(metricLabelMismatch({ label: "출시일", value: "2027년 1월 4일 종료" }), true);
  assert.equal(metricLabelMismatch({ label: "할인 종료일", value: "2027년 1월 4일" }), false);
  assert.equal(metricLabelMismatch({ label: "할인율", value: "2만 원" }), true);
  const meta = sanitizeDataFeatures({
    releaseDate: "2027년 1월 4일 종료",
    metrics: [{ label: "할인율", value: "45%" }, { label: "출시일", value: "2027년 1월 4일 종료" }],
  });
  assert.equal(meta.releaseDate, undefined, "종료 의미 releaseDate 제거");
  assert.deepEqual(meta.metrics.map((m) => m.label), ["할인율"], "라벨 불일치 지표 제거");
  const body = "개발사는 최대 45% 할인 이벤트를 시작했다. 행사는 한국 시간으로 2027년 1월 4일까지 진행된다.";
  assert.ok(extractContextMetrics(body).some((m) => m.label === "할인 종료일" && m.value === "2027년 1월 4일"),
    "본문에서 할인 종료일 추출: " + JSON.stringify(extractContextMetrics(body)));
  const reconciled = reconcileDataFeatures(
    { releaseDate: "2027년 1월 4일 종료", metrics: [{ label: "할인율", value: "45%" }, { label: "출시일", value: "2027년 1월 4일 종료" }] },
    body);
  assert.equal(reconciled.releaseDate, undefined);
  assert.deepEqual(reconciled.metrics, [
    { label: "할인율", value: "45%" },
    { label: "할인 종료일", value: "2027년 1월 4일" },
  ], "수리가 할인 종료일로 교체: " + JSON.stringify(reconciled.metrics));
  /* 실제 출시일은 그대로 남아야 한다. */
  const release = sanitizeDataFeatures({ releaseDate: "2027년 3월 18일", metrics: [{ label: "스위치 2 출시일", value: "2027년 3월 18일" }] });
  assert.equal(release.releaseDate, "2027년 3월 18일");
  assert.equal(release.metrics[0].label, "스위치 2 출시일");
  console.log("test_data_features metric label mismatch regression ok");
}

/* 회귀(Xbox Game Pass DLC 발행본): 실제 가격 수치 없이 구독
   서비스명만으로 "가격 정보" 아코디언과 카탈로그 확인 배너가
   표시됐다. 구독명과 불완전한 구독 손익 데이터는 저장 입구에서
   버리고, 계산 가능한 가격 데이터만 남겨야 한다. */
{
  const lone = sanitizeDataFeatures({ subscription: "Xbox Game Pass" });
  assert.equal(lone.subscription, undefined, "구독 서비스명만 있는 메타데이터 제거");
  const incomplete = sanitizeDataFeatures({
    subscriptionInfo: { services: ["Xbox Game Pass"], monthlyPriceKrw: 15000 },
  });
  assert.equal(incomplete.subscriptionInfo, undefined, "구매가·플레이타임 없는 구독 손익 데이터 제거");
  const complete = sanitizeDataFeatures({
    avgPlaytimeHours: 20,
    subscriptionInfo: { services: ["Xbox Game Pass"], monthlyPriceKrw: 15000, buyPriceKrw: 60000 },
  });
  assert.deepEqual(complete.subscriptionInfo, {
    services: ["Xbox Game Pass"], monthlyPriceKrw: 15000, buyPriceKrw: 60000,
  }, "계산 가능한 구독 손익 데이터 유지");
  const invalidHistory = sanitizeDataFeatures({
    priceHistory: { regularPrice: 60000, currentPrice: 0, lowestPrice: 30000 },
  });
  assert.equal(invalidHistory.priceHistory, undefined, "현재가 없는 가격 이력 제거");
  console.log("test_data_features price filler regression ok");
}

/* 회귀(STRANGER THAN HEAVEN 발행본): 리뷰가 없는 미출시작에
   스팀 긍정률 0% 지표가 붙고 평가 위젯이 '조회 중'으로 남았다.
   표본 없는 0%는 appId가 있어도 빈 값이라 저장 입구에서 버린다. */
{
  const unreleased = sanitizeDataFeatures({
    appId: 4260840, steamAppId: 4260840, steamPositiveRate: 0,
    metrics: [{ label: "출시일", value: "2027년 1월 15일" }, { label: "스팀 긍정률", value: "0%" }],
  });
  assert.equal(unreleased.steamPositiveRate, undefined, "표본 없는 긍정률 0% 제거");
  assert.deepEqual(unreleased.metrics, [{ label: "출시일", value: "2027년 1월 15일" }], "긍정률 0% 지표 제거");
  const sampled = sanitizeDataFeatures({
    appId: 123, steamPositiveRate: 0,
    steamReviewRadar: { overallPositive: 0, totalReviews: 500 },
  });
  assert.equal(sampled.steamPositiveRate, 0, "리뷰 표본 있는 0%는 실측으로 유지");
  console.log("test_data_features zero positive rate regression ok");
}
