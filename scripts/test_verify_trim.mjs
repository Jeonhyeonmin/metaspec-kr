/* 검증·편집이 본문을 잘라 분량을 무너뜨리는 구조 회귀 테스트.
   핵심 주장만 검증하면 되는데 편집 AI가 배경·맥락까지 지워
   2,270자 차단이 반복됐다(2026-12-25). */
import assert from "node:assert/strict";
import { acceptEditedProse } from "../functions/api/admin/_length-expand.js";
import { readFileSync } from "node:fs";

// 하한 이상 초안을 하한 아래로 자르는 편집은 받지 않는다
assert.equal(acceptEditedProse(3400, 2270), false);
assert.equal(acceptEditedProse(3400, 3100), true);
// 하한 미만 초안을 더 줄이는 편집도 받지 않는다
assert.equal(acceptEditedProse(2270, 2100), false);
assert.equal(acceptEditedProse(2270, 3200), true);
assert.equal(acceptEditedProse(2270, 2270), true);
// 5,000자 초과 정리는 하한만 지키면 허용
assert.equal(acceptEditedProse(6000, 4200), true);
assert.equal(acceptEditedProse(6000, 2500), false);

const draft = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(draft.includes("acceptEditedProse(beforeProse, afterProse, proseMin)"), "편집 축소 거부가 파이프라인에 없음");
assert.ok(draft.includes("state.expandAttempts < 3"), "편집 단계 자동 보강 반복이 없음");
assert.ok(draft.includes('body_too_short") ? 3 : 1'), "게이트 보강 라운드가 3회가 아님");

const defs = readFileSync(new URL("../functions/api/admin/agents/_definitions.ts", import.meta.url), "utf8");
assert.ok(defs.includes("핵심 주장(수치·날짜·가격·인용·공식 발표·고유명사)만 검증하라"), "사실 검증 핵심 주장 한정이 없음");
console.log("test_verify_trim ok");
