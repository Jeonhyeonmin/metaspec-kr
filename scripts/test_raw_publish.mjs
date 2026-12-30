import assert from "node:assert";
import { checkRawPublish, resolveSlug } from "../functions/api/admin/_raw-publish-check.js";
import { readFileSync } from "node:fs";

const body = "가".repeat(3100) + "\n\n![해리 포터 마법 학교 전경 장면](https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_a.1920x1080.jpg)\n*해리 포터 마법 학교 전경 장면. 이미지 출처: Steam 공식 스토어*\n";
const ok = checkRawPublish(
  { title: "HBO 해리 포터 시리즈가 영화와 달라지는 지점", summary: "HBO 해리 포터 시리즈의 서사 전개를 기존 영화 시리즈와 비교해 정리한 기사입니다.", body_markdown: body, slug: "javascript-replace-all-characters" },
  [{ verification_status: "supported" }],
  "HBO Harry Potter",
);
assert.equal(ok.ok, true, ok.blockers.join(" "));
assert.equal(ok.slug, "hbo-harry-potter");
assert.equal(resolveSlug("arc-raiders-analysis", "Arc Raiders", ""), "arc-raiders-analysis");

const short = checkRawPublish({ title: "짧은 기사 제목입니다", summary: "설명".repeat(20), body_markdown: "짧다", slug: "short-article" }, [], "Short");
assert.equal(short.ok, false);
assert.ok(short.blockers.some((b) => b.includes("글자수")));
assert.ok(short.blockers.some((b) => b.includes("이미지")));
assert.ok(short.blockers.some((b) => b.includes("팩트체크")));

const falseClaim = checkRawPublish(
  { title: "HBO 해리 포터 시리즈가 영화와 달라지는 지점", summary: "HBO 해리 포터 시리즈의 서사 전개를 기존 영화 시리즈와 비교해 정리한 기사입니다.", body_markdown: body, slug: "hbo-harry-potter" },
  [{ verification_status: "false" }],
  "HBO Harry Potter",
);
assert.equal(falseClaim.ok, false);

const publish = readFileSync(new URL("../functions/api/admin/publishing/_publish.ts", import.meta.url), "utf8");
assert.ok(!publish.includes("verifyApproval"), "사람 승인 검사가 남아 있습니다");
assert.ok(!publish.includes("runQualityGate"), "품질 게이트가 발행 경로에 남아 있습니다");
assert.ok(!publish.includes("deterministicRepair"), "수리 단계가 발행 경로에 남아 있습니다");
assert.ok(!publish.includes(".catch(() => null)"), "조용한 실패가 남아 있습니다");
const draft = readFileSync(new URL("../functions/api/admin/_draft-system.ts", import.meta.url), "utf8");
assert.ok(draft.includes("publishArticle(env, db, state.articleId, actor)"), "작성 후 바로 발행 경로가 없습니다");
// 주제가 비어도 제목·태그 맥락으로 교정 (id=55 파일 복원 사고)
const noTopic = checkRawPublish(
  { title: "마법 세계의 새 기준: HBO 해리 포터 시리즈 분석", summary: "HBO 해리 포터 시리즈의 서사 전개를 기존 영화 시리즈와 비교해 정리한 기사입니다.", body_markdown: body, slug: "javascript-replace-all-characters", tags_json: JSON.stringify(["해리포터","HBO"]) },
  [{ verification_status: "supported" }], "",
);
assert.equal(noTopic.slug, "hbo-harry-potter", noTopic.slug);
console.log("test_raw_publish 통과");
