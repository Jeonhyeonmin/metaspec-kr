// 검수 대기열에서 발행까지 이어지는 화면 배선 회귀 테스트.
// 승인만 있고 발행 버튼이 기사 상세에만 있어 검수 화면에서 발행할 수 없던 문제 방지.
import { readFileSync } from "node:fs";
import assert from "node:assert";

const review = readFileSync(new URL("../src/pages/admin/review.astro", import.meta.url), "utf8");

// 승인하고 발행 버튼이 있고, 검수 결정은 approved로 기록한 뒤 publish API를 호출한다.
assert.ok(review.includes('value=\\"approved_publish\\"'), "승인하고 발행 버튼이 있어야 한다");
assert.ok(review.includes('decision === "approved_publish" ? "approved" : decision'), "승인 기록은 approved로 남겨야 한다");
assert.ok(review.includes('"/api/admin/articles/" + id + "/publish"'), "기존 publish API를 호출해야 한다");
assert.ok(review.includes("await publishNow(false, null)"), "승인 직후 발행을 이어서 실행해야 한다");

// 승인된 기사는 검수 화면에서 바로 발행할 수 있어야 한다.
assert.ok(review.includes('id=\\"publish-real\\"'), "승인 상태 발행 버튼이 있어야 한다");
assert.ok(review.includes('id=\\"publish-preview\\"'), "발행 미리보기 버튼이 있어야 한다");
assert.ok(review.includes("publishCardHtml(a)"), "발행 카드를 렌더링해야 한다");

// 발행 실패 사유를 화면에 남기고, 승인 상태로 다시 발행할 수 있게 상태를 갱신한다.
assert.ok(review.includes("발행하지 못했습니다"), "발행 실패 사유를 표시해야 한다");
assert.ok(review.includes("if (!dryRun) await load()"), "발행 실패 후 화면 상태를 갱신해야 한다");

// 대기열 목록에서 승인됨 발행 대기 기사도 찾을 수 있어야 한다.
assert.ok(review.includes("status=approved"), "승인됨 목록을 불러와야 한다");
assert.ok(review.includes("승인됨 · 발행 대기"), "승인됨 발행 대기 구역이 있어야 한다");

// 실수 발행 방지: 두 번 눌러야 진행한다.
assert.ok(review.includes("정말 승인하고 발행하려면 다시 클릭"), "승인하고 발행 확인 단계가 있어야 한다");
assert.ok(review.includes("정말 발행하려면 다시 클릭"), "발행 확인 단계가 있어야 한다");

console.log("test_review_publish: ok");
