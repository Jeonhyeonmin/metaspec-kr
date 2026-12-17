/* TASK 02·03·04 계약 테스트: 유형 추론, Editorial 판단, Claim Registry,
   Critical Editor 결정적 검사, 100점 평가, 에이전트 스키마/mock 정합. */
import assert from "node:assert";
import {
  ARTICLE_TYPES, criticalReviewChecks, editorialDecision, inferArticleType,
  normalizeClaimRegistry, pipelineDepthFor, qualityScore100,
} from "../functions/api/admin/agents/_editorial-contract.js";

assert.equal(Object.keys(ARTICLE_TYPES).length, 7);
assert.equal(inferArticleType({ category: "게임 리뷰" }), "review_buying_guide");
assert.equal(inferArticleType({ category: "유출 검증" }), "rumor_verification");
assert.equal(inferArticleType({ plan: { article_type: "data_analysis", category: "게임 소식" } }), "data_analysis");
assert.equal(inferArticleType({ category: "게임 소식", title: "신작 엔진 프레임 성능 공개" }), "game_technology");
assert.equal(pipelineDepthFor("breaking_news"), "fast");
assert.equal(pipelineDepthFor("industry_analysis"), "deep");

// 재료와 사실이 모두 없으면 하드 보류, 있으면 진행
assert.equal(editorialDecision({ research: { key_facts: [] }, planning: {}, material: { materials: [] } }).decision, "hold");
const proceed = editorialDecision({
  research: { key_facts: Array(10).fill("사실"), sources: [{ url: "https://a.example" }, { url: "https://b.example" }] },
  planning: { angle: "각도", reader_value: "가치", article_type: "data_analysis" },
  material: { materials: [{ excerpt: "x".repeat(100) }] },
});
assert.equal(proceed.decision, "proceed");
assert.equal(proceed.article_type, "data_analysis");
assert.ok(proceed.value_score >= 85);

// Claim Registry: 근거 없는 supported는 REPORTED로, 목록 밖 근거는 조작 표시
const registry = normalizeClaimRegistry([
  { claim_text: "A", verification_status: "supported", evidence: [{ url: "https://a.example/1" }] },
  { claim_text: "B", verification_status: "supported", evidence: [] },
  { claim_text: "C", verification_status: "supported", evidence: [{ url: "https://fake.example/x" }] },
  { claim_text: "D", verification_status: "false", evidence: [{ url: "https://a.example/2" }] },
], new Set(["https://a.example/1", "https://a.example/2"]));
assert.equal(registry[0].registry_status, "VERIFIED");
assert.equal(registry[1].registry_status, "REPORTED");
assert.equal(registry[2].fabricated_source, true);
assert.equal(registry[2].registry_status, "UNVERIFIED");
assert.equal(registry[3].registry_status, "FALSE");
assert.ok(registry[0].claim_id && registry[0].source_id);

// Critical Editor 결정적 검사: 반복 문장, 일반 캡션, 끊긴 description, 출처 불일치
const critical = criticalReviewChecks({
  title: "스타워즈 리메이크 소식",
  summary: "스타워즈 리메이크 사전 유출과 트레일러 비용 청구설을 둘러싼 확인",
  body_markdown: [
    "블룸버그 보도에 따르면 비용 청구가 있었다. 블룸버그 보도에 따르면 비용 청구가 있었다.",
    "![장면](https://a.example/1.jpg)\n*관련 공식 이미지. 이미지 출처: A*",
    "![장면2](https://a.example/2.jpg)\n*관련 공식 이미지. 이미지 출처: A*",
    "## 출처\n\n- [유로게이머](https://eurogamer.example)",
  ].join("\n\n"),
});
assert.ok(critical.redundancy_issues.length >= 1, JSON.stringify(critical));
assert.ok(critical.style_issues.some((i) => i.includes("관련 공식 이미지")));
assert.ok(critical.logical_issues.some((i) => i.includes("완결 문장")));
assert.ok(critical.source_issues.some((i) => i.includes("블룸버그")));

// 100점 평가 경계
const good = qualityScore100({ factScore: 15, logicScore: 10, editingScore: 10, sources: [{ reliability_score: 0.9 }, { reliability_score: 0.9 }], claims: [{ verification_status: "supported" }], violations: [], critical: {} });
assert.ok(good.overall_score >= 85, String(good.overall_score));
assert.equal(good.publication_recommendation, "publish_candidate");
const bad = qualityScore100({ factScore: 2, logicScore: 2, editingScore: 2, sources: [], claims: [], violations: [{}, {}, {}], critical: { redundancy_issues: ["x"], logical_issues: ["y"], style_issues: ["z"] } });
assert.ok(bad.overall_score < 70, String(bad.overall_score));
assert.equal(bad.publication_recommendation, "rewrite_or_discard");
assert.equal(Object.values(good.breakdown).reduce((a, b) => a + b, 0), good.overall_score);

console.log("editorial contract tests passed");
