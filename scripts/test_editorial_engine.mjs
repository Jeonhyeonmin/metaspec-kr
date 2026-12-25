/* Editorial Engine 재구축 회귀 검사: Dossier 연결·보류, 새 품질 점수. */
import assert from "node:assert";
import { assessResearchDossier, buildResearchDossier, qualityScore100 } from "../functions/api/admin/agents/_editorial-contract.js";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// 사실마다 source_id 연결, 재료 밖 출처는 편입하지 않는다.
const dossier = buildResearchDossier({
  candidate: { title: "예시" },
  material: { materials: [{ url: "https://example.com/a", host: "example.com", excerpt: "본문 ".repeat(2200) }] },
  research: {
    verified_facts: [
      { fact: "사실 1", source_url: "https://example.com/a" },
      { fact: "사실 2", source_url: "https://example.com/a" },
      { fact: "사실 3", source_url: "https://example.com/a" },
      { fact: "사실 4", source_url: "https://example.com/a" },
      { fact: "사실 5", source_url: "https://example.com/a" },
      { fact: "사실 6", source_url: "https://example.com/a" },
      { fact: "사실 7", source_url: "https://example.com/a" },
      { fact: "사실 8", source_url: "https://example.com/a" },
      { fact: "지어낸 사실", source_url: "https://fabricated.example/x" },
    ],
    sources: [{ title: "지어낸 출처", url: "https://fabricated.example/x" }],
  },
});
assert.equal(dossier.sources.length, 1);
assert.equal(dossier.verified_facts.filter((f) => f.source_id).length, 8);
assert.ok(assessResearchDossier(dossier).sufficient);

// 재료 부족이면 보류 사유가 나온다.
const thin = buildResearchDossier({ candidate: { title: "예시" }, material: { materials: [] }, research: { key_facts: ["a", "b", "c"] } });
const assessment = assessResearchDossier(thin);
assert.equal(assessment.sufficient, false);
assert.ok(assessment.reasons.length >= 2);

// 새 품질 점수 항목과 합계.
const score = qualityScore100({
  factScore: 15, logicScore: 10, editingScore: 10,
  sources: [{ reliability_score: 90 }, { reliability_score: 80 }],
  claims: [{ verification_status: "supported" }],
  body: Array(8).fill("개발사는 일정을 공개했다. 전년 대비 판매량이 20% 늘었고 가격은 30000원이다. 비교하면 차이가 분명하다. 배경에는 구조적 요인이 있다. 다만 한계도 있다.").join("\n\n"),
  category: "게임 소식", title: "예시 기사 제목입니다",
  summary: "핵심 수치와 결론을 담은 요약 문장입니다. 독자 판단에 필요한 정보를 담았습니다.", tags: ["a", "b", "c"],
});
assert.deepEqual(Object.keys(score.breakdown), ["factual_accuracy", "information_depth", "logic_structure", "natural_style", "readability", "context_interpretation", "seo_quality"]);
assert.equal(Object.values(score.breakdown).reduce((a, b) => a + b, 0), score.overall_score);

// 충돌 프롬프트가 호출 경로에 없다.
assert.ok(!read("scripts/fetch_and_parse.py").includes('load_editorial_doc("LONGFORM_EDITORIAL_PROMPT.md")'));
assert.ok(read("docs/LONGFORM_EDITORIAL_PROMPT.md").includes("폐기"));
for (const doc of ["docs/EDITORIAL_SYSTEM_DIAGNOSIS.md", "docs/ROOT_CAUSE_ANALYSIS.md", "docs/REFACTORING_PLAN.md", "docs/ARTICLE_PLANNING_PROMPT.md", "docs/QUALITY_CONTROL_PROMPT.md", "docs/EDITORIAL_ENGINE_TEST_REPORT.md"])
  assert.ok(read(doc).length > 200, doc);
console.log("editorial engine tests passed");
