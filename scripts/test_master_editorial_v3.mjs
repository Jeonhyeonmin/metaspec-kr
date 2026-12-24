/* Master Editorial & SEO Writing System v3.0 적용 회귀 검사.
   전문 원문이 문서·Functions·수집기 세 경로에 그대로 들어갔는지 본다. */
import assert from "node:assert";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const doc = read("docs/MASTER_EDITORIAL_SEO_V3.md");
assert.ok(doc.startsWith("METASPEC — MASTER EDITORIAL & SEO WRITING SYSTEM"));
assert.ok(doc.includes("Version 3.0 | Professional Game Media Editorial Standard"));
for (const phrase of [
  "16. FINAL EDITORIAL DIRECTIVE",
  "기사 유형 추가 지시",
  "게임 뉴스 최신 사실과 공식 발표 중심",
  "심층 분석 데이터, 비교, 원인 분석 중심",
  "리뷰 실제 플레이 경험과 평가 중심",
  "루머 출처 검증과 신뢰도 판단 중심",
  "산업 분석 시장, 기업, 사업 구조 중심",
  "중요한 점은 모든 기사에 동일한 글 구조를 강제하지 않는다는 것이야.",
]) assert.ok(doc.includes(phrase), phrase);

// Functions 번들용 상수가 문서 전문 원문과 정확히 같다.
const ts = read("functions/api/admin/agents/_master-editorial-v3.ts");
assert.ok(ts.includes(JSON.stringify(doc)), "전문 원문 불일치");

// 기획·작성·편집 단계가 모두 전문을 시스템 프롬프트 앞에 읽는다.
const definitions = read("functions/api/admin/agents/_definitions.ts");
assert.equal(definitions.split("MASTER_EDITORIAL + LENGTH_DENSITY + COMMON").length - 1, 3);
assert.ok(definitions.includes('promptVersion: "writing-v18"'));
assert.ok(!definitions.includes("핵심 사실 → 왜 이슈인지 → 데이터 비교 표 → 독자 판단 순서를 따르고"));

// 수집기 생성·교정 경로가 문서를 실제로 읽는다.
const fetch = read("scripts/fetch_and_parse.py");
assert.ok(fetch.split('load_editorial_doc("MASTER_EDITORIAL_SEO_V3.md")').length - 1 >= 2);

// 유형별 중심축과 구조 비강제가 유형 모듈에 들어 있다.
const contract = read("functions/api/admin/agents/_editorial-contract.js");
for (const phrase of ["최신 사실과 공식 발표 중심", "데이터·비교·원인 분석 중심", "실제 플레이 경험과 평가 중심", "출처 검증과 신뢰도 판단 중심", "시장·기업·사업 구조 중심"])
  assert.ok(contract.includes(phrase), phrase);
assert.ok(contract.split("모든 기사에 동일한 글 구조를 강제하지 않는다").length - 1 >= 5);

console.log("master editorial v3 tests passed");
