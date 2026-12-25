/* 글자수·이미지 의미 회귀 테스트 (2026-12-25 지시).
   - 본문 3,000자 미만·5,000자 초과는 게이트 차단
   - 이미지 없음은 차단 아님, 토큰만 겹치는 이미지는 넣지 않음
   - 재서치 단계와 보류 문구 실제 수치, 검수 화면 글자수 표시 */
import assert from "node:assert";
import fs from "node:fs";
import { isMeaningfulImageCandidate } from "../functions/api/admin/_image-fitness.js";
import { relevantImageResults } from "../functions/api/admin/_body-images.js";

const draft = fs.readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(draft.includes('stage === "reresearch"'), "재서치 단계가 없음");
assert.ok(draft.includes("mergeMaterial(state.material, fresh)"), "새 재료를 기존 재료에 붙이지 않음");
assert.ok(draft.includes("shortBlocker && shouldReresearch"), "게이트 분량 차단에서 재서치로 가지 않음");
assert.ok(draft.includes("본문 산문 ${proseFinal}자"), "보류 문구에 실제 본문 자수가 없음");
assert.ok(draft.includes("status = 'draft'"), "보류 시 검수 대기로 넘기지 않음");

const postRules = fs.readFileSync(new URL("../functions/api/admin/_post-rules.ts", import.meta.url), "utf8");
assert.ok(postRules.includes('"body_too_short"') && postRules.includes('"body_too_long"'), "분량 하한·상한 차단이 없음");
assert.ok(!postRules.includes('code: "image_count"'), "이미지 장수 강제가 남아 있음");

const repair = fs.readFileSync(new URL("../functions/api/admin/_draft-repair.js", import.meta.url), "utf8");
assert.ok(!repair.includes("Math.max(3, Math.min(6"), "3~6장 강제 목표가 남아 있음");
assert.ok(repair.includes("isMeaningfulImageCandidate"), "의미 판정 없이 이미지를 넣음");

const review = fs.readFileSync(new URL("../src/pages/admin/review.astro", import.meta.url), "utf8");
assert.ok(review.includes("본문 산문 ") && review.includes("목표 3,000~5,000자"), "검수 화면에 실제 글자수가 없음");

const title = "Final Fantasy Resonance 프로듀서 인터뷰";
const body = "Final Fantasy Resonance의 턴제 전투 시스템을 설명하는 문단이다.";
assert.equal(isMeaningfulImageCandidate(
  { url: "https://cdn.example.com/a.jpg", alt: "Final Fantasy Resonance 턴제 전투 화면", page_url: "https://example.com/final-fantasy-resonance-battle/" },
  { title, body }), true);
assert.equal(isMeaningfulImageCandidate(
  { url: "https://cdn.example.com/b.jpg", alt: "Resonance 쇼크업소버 제품 사진", page_url: "https://example.com/resonance-shock/" },
  { title, body }), false, "토큰만 겹치면 의미 없는 이미지다");
assert.equal(isMeaningfulImageCandidate(
  { url: "https://cdn.example.com/c.jpg", alt: "Final Fantasy Resonance 관련 보도 사진", page_url: "https://example.com/final-fantasy-resonance/" },
  { title, body }), false, "장면을 말하지 않는 alt는 넣지 않는다");

const rel = relevantImageResults([
  { pageUrl: "https://gamerant.com/final-fantasy-resonance-update/", url: "https://cdn.example.com/a.jpg" },
  { pageUrl: "https://example.com/final-fantasy-xvi-resonance/", url: "https://cdn.example.com/b.jpg" },
], ["final", "fantasy", "resonance"]);
assert.equal(rel.length, 1, "주제 전체 구가 없는 결과는 걸러진다");

console.log("test_length_image_meaning ok");
