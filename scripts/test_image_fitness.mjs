import assert from "node:assert";
import { assessImageFitness, chartImageBlockFromBody, stripUnfitImages, topicTokensFromTitle } from "../functions/api/admin/_image-fitness.js";

const title = "Final Fantasy Resonance 프로듀서, 3D 액션 트렌드를 피한 이유를 설명하다";
assert.deepEqual(topicTokensFromTitle(title).tokens, ["final", "fantasy", "resonance"]);

/* 주제와 맞는 이미지 + 캡션·출처 = 적합 */
let a = assessImageFitness({ title, body: "본문\n\n![Final Fantasy Resonance 전투 화면](https://cdn.example.com/final-fantasy-resonance.jpg)\n*Final Fantasy Resonance 전투 장면. 이미지 출처: Square Enix*\n" });
assert.equal(a.needsAction, false);

/* 동음이의 무관 이미지 = 부적절 */
a = assessImageFitness({ title, body: "본문\n\n![쇼크업소버 제품 사진](https://cdn.example.com/resonance-shock-absorber.jpg)\n*제품 사진. 이미지 출처: Example*\n" });
assert.equal(a.needsAction, true);
assert.ok(a.unfit[0].reasons.includes("off_topic"));
assert.ok(!stripUnfitImages("앞\n\n![쇼크업소버 제품 사진](https://cdn.example.com/resonance-shock-absorber.jpg)\n*제품 사진. 이미지 출처: Example*\n\n뒤", a).includes("shock-absorber"));

/* 캡션·출처 없음 = 부적절, 이미지 없음은 결함이 아니다 */
a = assessImageFitness({ title, body: "![Final Fantasy Resonance 화면](https://cdn.example.com/ff-resonance.jpg)\n" });
assert.ok(a.unfit[0].reasons.includes("caption_source_missing"));
assert.equal(assessImageFitness({ title, body: "글만 있는 본문" }).needsAction, true, "이미지 0장은 조치 대상이다(id=55)");

/* 공식 스팀 스크린샷은 주소에 게임명이 없어도 적합 */
a = assessImageFitness({ title, body: "![게임 플레이 화면 스크린샷](https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/123/ss_abc.jpg)\n*플레이 장면. 이미지 출처: Steam*\n" });
assert.equal(a.needsAction, false);

/* 실제 수치 표 → 로고 그래프 이미지 블록, 수치 없으면 null */
const table = "| 항목 | 값 |\n|---|---|\n| 긍정률 | 97% |\n| 최근 긍정률 | 75% |\n| 리뷰 수 | 5427개 |\n";
assert.equal(chartImageBlockFromBody(table, title), null, "단위가 섞이면 만들지 않음");
const sameUnit = "| 항목 | 긍정률 |\n|---|---|\n| 전체 | 97% |\n| 최근 30일 | 75% |\n| 한국어 | 88% |\n";
const block = chartImageBlockFromBody(sameUnit, title);
assert.ok(block.includes("/api/chart?d=") && block.includes("이미지 출처: 메타스펙 데이터"));
assert.equal(chartImageBlockFromBody("수치 없는 본문", title), null);

/* id=55: 한국어 제목 토큰(해리, 포터)과 영어 alt가 같은 규칙으로
   대조돼야 한다. 수리는 넣고 게이트는 차단하면 안 된다. */
const koTitle = "해리 포터 HBO 시리즈, 기존 영화와 무엇이 달라지나";
const koBody = "본문\n\n![Harry Potter Fans Wild Hbo](https://cdn.example.com/harry-potter-fans.jpg)\n*HBO 해리 포터 시리즈를 향한 팬들의 반응을 전한 보도 사진. 이미지 출처: Aol*\n";
assert.equal(assessImageFitness({ title: koTitle, body: koBody }).needsAction, false, "게이트 판정(제목만)");
assert.equal(assessImageFitness({ title: koTitle, topic: "HBO Harry Potter", body: koBody }).needsAction, false, "수리 판정(검색 주제)");

console.log("test_image_fitness ok");
