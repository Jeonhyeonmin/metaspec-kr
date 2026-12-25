/* 분량 기준(3,000~5,000자)이 정책·게이트·짧은 프롬프트에 남았는지 본다.
   문서 전문 주입은 2026-12-25 제거했다. */
import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const policy = JSON.parse(read("src/data/editorial-policy.json"));
assert.equal(policy.body_chars.min, 3000);
assert.equal(policy.body_chars.max, 5000);
assert.equal(policy.approval.auto_publish, false);
assert.equal(policy.approval.leak_auto_publish, false);
assert.equal(policy.research.min_total_extracted_chars, 6000);
assert.equal(policy.research.min_linked_facts, 2);
const gate = read("functions/api/admin/_post-rules.ts");
assert.ok(gate.includes("body_too_short") && gate.includes("body_too_long"));
const fetch = read("scripts/fetch_and_parse.py");
assert.ok(!fetch.includes("load_editorial_doc"), "문서 전문 주입 없음");
assert.ok(fetch.includes("3,000~5,000자"), "짧은 지시에 분량 기준");
const definitions = read("functions/api/admin/agents/_definitions.ts");
assert.ok(definitions.includes("3,000~5,000자"));
assert.ok(!definitions.includes("MASTER_EDITORIAL + LENGTH_DENSITY"));
console.log("length density tests passed");
