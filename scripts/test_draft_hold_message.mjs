/* 보류 문구 거짓 표시·확인 사실 연결 회귀 테스트.
   2026-12-25 FF Resonance: 재료는 기준을 넘겼는데 화면에는
   "?자, 검색 재료 0곳"과 "AI 서비스 연결에 실패"가 떴고,
   확인 사실은 3건에서 멈췄다. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assessResearchDossier, buildResearchDossier, mergeResearchOutputs } from "../functions/api/admin/agents/_editorial-contract.js";

const out = mkdtempSync(join(tmpdir(), "metaspec-hold-test-"));
execFileSync("./node_modules/.bin/rolldown", ["functions/api/admin/candidates.ts", "--format", "esm", "--no-codeSplitting", "--file", join(out, "candidates.mjs")], { stdio: "ignore" });
const { koreanDraftError } = await import(join(out, "candidates.mjs"));

// 보류 사유의 "연결된"에 걸려 연결 실패로 분류되면 안 된다
const hold = Object.assign(new Error("자료 부족으로 기사 작성 보류: source_id가 연결된 확인 사실이 3건으로 8건 미만입니다. (재료 18234자, 검색 재료 9곳, bing-rss 결과 12건)"), { code: "research_insufficient" });
const holdMsg = koreanDraftError(hold);
assert.ok(!holdMsg.includes("연결에 실패"), "보류가 연결 실패로 분류됨: " + holdMsg);
assert.ok(holdMsg.includes("자료 부족으로 기사 작성 보류"), "보류 사유 누락");
assert.ok(holdMsg.includes("재료 18234자"), "실제 재료 글자수 누락");
assert.ok(holdMsg.includes("검색 재료 9곳"), "실제 검색 재료 곳수 누락");

// 코드 없이 문구만 있어도 보류로 분류한다
assert.ok(!koreanDraftError(new Error("기사 작성 보류: source_id가 연결된 확인 사실이 3건입니다.")).includes("연결에 실패"));

// 진짜 연결 실패는 여전히 연결 실패로 분류한다
assert.ok(koreanDraftError(new Error("fetch failed: connection reset")).includes("연결에 실패"));
assert.ok(koreanDraftError(new Error("AI 서비스 연결에 실패했습니다")).includes("연결에 실패"));

// 보류 문구는 재료 삭제 전에 캡처해야 한다(소스 순서 검사)
const draftSystem = readFileSync("functions/api/admin/_draft-system.ts", "utf8");
const captureAt = draftSystem.indexOf("const materialNote");
const deleteAt = draftSystem.indexOf("delete state.material", captureAt);
assert.ok(captureAt > 0 && deleteAt > captureAt, "보류 문구 캡처가 재료 삭제보다 앞에 있어야 함");
assert.ok(!draftSystem.includes('state.material?.materialChars ?? "?"}자, 검색 재료 ${state.material?.searchedCount ?? 0}곳, ${summarizeSearchDiagnostics(state.material?.searchDiagnostics || [])})`), { status: 422'), "삭제 뒤 재료 읽기 잔존");

// 조사 재시도는 교체가 아니라 병합해 연결 사실을 누적한다
const merged = mergeResearchOutputs(
  { verified_facts: [{ fact: "사실 A", source_url: "https://a.example/1" }, { fact: "사실 B", source_url: "https://b.example/1" }], summary: "첫 요약" },
  { verified_facts: [{ fact: "사실 B", source_url: "https://b.example/1" }, { fact: "사실 C", source_url: "https://c.example/1" }], key_facts: ["사실 D"] },
);
assert.equal(merged.verified_facts.length, 3, "병합 후 사실 누적 실패");
assert.deepEqual(merged.key_facts, ["사실 D"]);
assert.equal(merged.summary, "첫 요약", "재시도에 없는 필드는 첫 값 유지");

// 호스트 일치 폴백: 같은 호스트 출처가 하나뿐이면 다른 경로도 연결,
// 여럿이면 연결하지 않는다. key_facts도 버리지 않는다.
const longExcerpt = "본문 재료 ".repeat(400);
const dossier = buildResearchDossier({
  candidate: { title: "예시 게임" },
  material: { materials: [
    { url: "https://www.gamesradar.com/final-fantasy-resonance", host: "gamesradar.com", kind: "news", excerpt: longExcerpt },
    { url: "https://example.com/a", host: "example.com", kind: "news", excerpt: longExcerpt },
    { url: "https://example.com/b", host: "example.com", kind: "news", excerpt: longExcerpt },
  ] },
  research: {
    verified_facts: [
      { fact: "리다이렉트 주소 사실", source_url: "https://www.gamesradar.com/games/final-fantasy-resonance-producer-interview" },
      { fact: "호스트 중복 사실", source_url: "https://example.com/c" },
    ],
    key_facts: ["문자열 사실", "리다이렉트 주소 사실"],
  },
});
const byFact = new Map(dossier.verified_facts.map((f) => [f.fact, f.source_id]));
assert.ok(byFact.get("리다이렉트 주소 사실"), "호스트 폴백 연결 실패");
assert.equal(byFact.get("호스트 중복 사실"), null, "호스트 중복인데 연결됨");
assert.ok(byFact.has("문자열 사실"), "key_facts가 버려짐");
assert.equal(dossier.verified_facts.filter((f) => f.fact === "리다이렉트 주소 사실").length, 1, "중복 사실 잔존");
assert.ok(assessResearchDossier(dossier).linked_fact_count >= 1);

console.log("test_draft_hold_message ok");
