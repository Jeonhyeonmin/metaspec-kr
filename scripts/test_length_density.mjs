/* 기사 분량 및 콘텐츠 밀도 규칙 적용 회귀 검사. */
import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const doc = read("docs/ARTICLE_LENGTH_DENSITY.md");
assert.ok(doc.startsWith("기사 분량 및 콘텐츠 밀도 규칙"));
for (const phrase of ["공백 포함 3,000~5,000자","제목, 태그, 출처 목록, SEO 메타데이터는 본문 글자 수에서 제외한다","모든 요소를 모든 기사에 억지로 포함하지 않는다","근거가 부족하다면 억지로 분량을 채우지 않는다"])
  assert.ok(doc.includes(phrase), phrase);
const ts = read("functions/api/admin/agents/_article-length-density.ts");
assert.ok(ts.includes(JSON.stringify(doc)), "전문 원문 불일치");
const definitions = read("functions/api/admin/agents/_definitions.ts");
assert.equal(definitions.split("MASTER_EDITORIAL + LENGTH_DENSITY + COMMON").length - 1, 3);
assert.ok(definitions.includes('promptVersion: "writing-v19"'));
assert.ok(!definitions.includes("분량 제한 없음"));
const fetch = read("scripts/fetch_and_parse.py");
assert.ok(fetch.split('load_editorial_doc("ARTICLE_LENGTH_DENSITY.md")').length - 1 >= 2);
const contract = read("functions/api/admin/_article-contract.js");
assert.ok(contract.includes("editorial-policy.json"), "분량 기준은 공통 정책 파일에서 읽는다");
const policy = JSON.parse(read("src/data/editorial-policy.json"));
assert.equal(policy.body_chars.min, 3000);
assert.equal(policy.body_chars.max, 5000);
assert.equal(policy.approval.auto_publish, false);
assert.equal(policy.approval.leak_auto_publish, false);
const gate = read("functions/api/admin/_post-rules.ts");
assert.ok(gate.includes("body_too_short") && gate.includes("억지로 늘리지 말고 보류"));
assert.ok(gate.includes("body_too_long"));
console.log("length density tests passed");
