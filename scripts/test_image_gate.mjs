/* 이미지 0장 초안 구조 차단 회귀 테스트 (2026-12-31, 기사 62).
   제목에 게임명이 없는 후보는 재료 본문 게임명으로 이미지를
   확보하고, 그래도 0장이면 초안을 만들지 않는다. */
import assert from "node:assert";
import { readFileSync } from "node:fs";

const webResearch = readFileSync(new URL("../functions/api/admin/_web-research.js", import.meta.url), "utf8");
const draftSystem = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");

/* extractGameNameCandidates는 _web-research.js가 다른 모듈을
   끌어와 직접 import가 무겁다. 함수 구간만 떼어 실행한다. */
const seg = webResearch
  .slice(webResearch.indexOf("const SEQUENCE_BREAK"), webResearch.indexOf("export function deriveSearchTopic"))
  .replaceAll("export function", "function");
const extract = new Function(`${seg}; return extractGameNameCandidates;`)();

const material = "en not to include those games. New World: Aeternum Image: Amazon Game Studios Release date: Sep. 28, 2021 Delisted: Jan. 15, 2026 Platforms: PS5, Windows PC, Xbox Series X. New World: Aeternum will shut down.";
assert.equal(extract(material)[0], "New World: Aeternum");

/* 구조 게이트: 재료 단계에서 이미지 0장이면 종료 코드로 멈추고
   기사 행을 만들지 않는다. */
assert.ok(draftSystem.includes('code: "image_candidates_short"'));
assert.ok(draftSystem.includes("이미지를 확보하지 못해 초안을 만들지 않았습니다"));
assert.ok(!draftSystem.includes("이미지 후보가 부족해도 초안 자체는 만든다"));
/* Steam 그룹 뉴스(신디케이션) 이미지도 공식 경로로 읽는다. */
assert.ok(draftSystem.includes("news\\/(app|group)"));
/* 본문 게임명 보강 경로가 있다. */
assert.ok(draftSystem.includes("extractGameNameCandidates"));

console.log("test_image_gate ok");
