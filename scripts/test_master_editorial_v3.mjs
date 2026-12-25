/* v3.0 문서는 보관하되 프롬프트에 전문 주입하지 않는다(2026-12-25). */
import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const doc = read("docs/MASTER_EDITORIAL_SEO_V3.md");
assert.ok(doc.startsWith("METASPEC — MASTER EDITORIAL & SEO WRITING SYSTEM"));
const fetch = read("scripts/fetch_and_parse.py");
assert.ok(!fetch.includes("load_editorial_doc"), "수집기 전문 주입 제거");
const definitions = read("functions/api/admin/agents/_definitions.ts");
assert.ok(!definitions.includes("MASTER_EDITORIAL"), "관리자 전문 주입 제거");
console.log("master editorial v3 tests passed");
