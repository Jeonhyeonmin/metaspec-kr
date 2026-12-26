import assert from "node:assert";
/* 초안 이미지·게이트 재발 회귀 테스트(id=55).
   매번 새 글마다 같은 차단이 반복되던 구조를 고정한다:
   이미지 0장, 로고만 있는 후보, 주제 불일치 이미지,
   투표 질문 불일치가 수리 후 통과하거나 명확한 사유로 차단된다. */
import { assessImageFitness, isMeaningfulImageCandidate, isNonSceneImage } from "../functions/api/admin/_image-fitness.js";
import { repairDraftBasics, selectImages } from "../functions/api/admin/_draft-repair.js";
import { reconcileDataFeatures, dataFeatureBlockers } from "../functions/api/admin/_data-features.js";
import { findHeroImage } from "../functions/api/admin/_hero-image.js";

const title = "Arc Raiders 동접 분석, 정점 대비 13%까지 하락";
const topic = "Arc Raiders";
const prose = "아크 레이더스의 스팀 동시 접속자는 정점 이후 크게 줄었다. 업데이트마다 반등했지만 유지율은 낮았다. ".repeat(6);
const baseBody = [
  "## 핵심 사실", "", prose, "",
  "## 왜 이슈인가", "", prose, "",
  "## 독자 판단", "", "다음 업데이트로 이용자를 붙잡을 수 있다고 보는가?", "",
  "## 출처", "", "- [SteamDB](https://steamdb.info/app/1808500/)", "",
].join("\n");
const draft = { title, summary: "동접 하락 분석", category: "게임 소식", tags: ["Arc Raiders"], body_markdown: baseBody };
const ctx = { title, topic, category: "게임 소식", tags: ["Arc Raiders"], sourceUrls: ["https://steamdb.info/app/1808500/"], sourceNames: { "https://steamdb.info/app/1808500/": "SteamDB" }, metrics: [] };
const imgCount = (body) => [...body.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+|\/api\/chart\?[^)\s]+)(?:\s+"[^"]*")?\)/g)].length;

/* 1. 이미지 0장은 조치 대상이고, 맞는 후보가 있으면 수리가 넣는다. */
assert.equal(assessImageFitness({ title, topic, body: baseBody }).needsAction, true, "0장은 조치 대상");
let repaired = repairDraftBasics(draft, { ...ctx, imageCandidates: [
  { url: "https://cdn.example.com/arc-raiders-gameplay-combat.jpg", alt: "Arc Raiders gameplay combat scene", source: "Example", page_url: "https://example.com/arc-raiders-gameplay" },
] });
assert.ok(imgCount(repaired.body_markdown) >= 1, "맞는 후보 삽입: " + repaired.body_markdown);
assert.ok(repaired.body_markdown.includes("이미지 출처:"), "캡션·출처 표기");

/* 2. 로고만 있는 후보는 어떤 경로로도 안 들어간다. */
const logo = { url: "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d4/Harry_Potter_TV_series_logo.png/960px-Harry_Potter_TV_series_logo.png", alt: "Harry Potter TV series 대표 이미지", source: "Wikipedia", hero: true };
assert.equal(isNonSceneImage(logo), true);
assert.equal(isMeaningfulImageCandidate(logo, { title, topic, body: baseBody }), false, "로고 hero 탈락");
assert.equal(selectImages([logo], 6).length, 0, "후보 선택에서 로고 제외");
repaired = repairDraftBasics(draft, { ...ctx, imageCandidates: [logo] });
assert.equal(imgCount(repaired.body_markdown), 0, "로고만 있으면 0장으로 남고 게이트가 사유를 남긴다");
assert.equal(assessImageFitness({ title, topic, body: repaired.body_markdown }).needsAction, true);

/* alt를 제목으로 지어 채운 무관한 hero도 주소 토큰이 없으면 탈락. */
const fabricated = { url: "https://cdn.example.com/unrelated-photo.jpg", alt: "Arc Raiders 동접 분석 대표 이미지", source: "Example", hero: true };
assert.equal(isMeaningfulImageCandidate(fabricated, { title, topic, body: baseBody }), false, "지어낸 alt로 통과 금지");
/* 주소에 주제 토큰이 있는 후보 hero는 통과. */
const verifiedByUrl = { url: "https://cdn.example.com/arc-raiders-key-art.jpg", alt: "Arc Raiders key art scene", source: "Example", hero: true };
assert.equal(isMeaningfulImageCandidate(verifiedByUrl, { title, topic, body: baseBody }), true, "주소 토큰 확인 시 통과");
/* 확보 단계에서 검증된 hero(엔티티 매핑)는 통과하되 로고면 탈락. */
assert.equal(isMeaningfulImageCandidate({ url: "https://thumb.wikimedia.org/Electronic_Arts_Redwood_City.jpg", alt: "일렉트로닉 아츠 본사 건물", source: "Wikipedia", hero: true, topicVerified: true }, { title: "일렉트로닉 아츠 분기 매출", body: baseBody }), true);
assert.equal(isMeaningfulImageCandidate({ url: "https://cdn.example.com/xbox-logo.png", alt: "엑스박스 로고", source: "Wikipedia", hero: true, topicVerified: true }, { title: "엑스박스 실적", body: baseBody }), false, "검증 hero도 로고는 탈락");

/* 위키 대표 이미지가 로고면 findHeroImage가 버리고 다음 경로로 간다. */
const logoWikiFetch = async (url) => {
  const u = String(url);
  if (u.includes("/page/summary/Xbox")) return { ok: true, status: 200, json: async () => ({ title: "Xbox", thumbnail: { source: "https://thumb.wikimedia.org/Xbox_logo.png" } }) };
  return { ok: false, status: 404, json: async () => ({}) };
};
assert.equal(await findHeroImage({ title: "엑스박스 분기 실적 발표" }, logoWikiFetch), null, "로고 hero는 확보 단계에서 제외");

/* 3. 주제 불일치 이미지가 본문에 있으면 게이트 판정이 잡고 수리가 걷어낸다. */
const offTopicBody = baseBody.replace("## 왜 이슈인가", "![Harry Potter TV series](https://thumb.wikimedia.org/Harry_Potter_TV_series_logo.png)\n*Harry Potter TV series. 이미지 출처: Wikipedia*\n\n## 왜 이슈인가");
const fitness = assessImageFitness({ title, topic, body: offTopicBody });
assert.ok(fitness.unfit[0].reasons.includes("non_scene_image"), "로고 판정: " + JSON.stringify(fitness.unfit));
assert.ok(fitness.unfit[0].reasons.includes("off_topic"), "주제 불일치 판정");
repaired = repairDraftBasics({ ...draft, body_markdown: offTopicBody }, { ...ctx, imageCandidates: [] });
assert.ok(!repaired.body_markdown.includes("Harry_Potter"), "수리가 로고·불일치 이미지 제거");

/* 중복·상한: 같은 이미지 반복은 하나로, 삽입은 최대 6장. */
const dupBody = baseBody + "\n![Arc Raiders gameplay combat](https://cdn.example.com/arc-raiders-gameplay.jpg)\n*Arc Raiders gameplay. 이미지 출처: Example*\n\n![Arc Raiders gameplay combat](https://cdn.example.com/arc-raiders-gameplay.jpg)\n*Arc Raiders gameplay. 이미지 출처: Example*\n";
repaired = repairDraftBasics({ ...draft, body_markdown: dupBody }, { ...ctx, imageCandidates: [] });
assert.equal(imgCount(repaired.body_markdown), 1, "중복 이미지 제거");

/* 4. 투표 질문 불일치는 수리 저장에서 본문 질문으로 동기화된다. */
const meta = { poll: { question: "동접 하락이 계속될 것으로 보는가?", options: ["그렇다", "아니다"] } };
const reconciled = reconcileDataFeatures(meta, baseBody);
assert.equal(reconciled.poll.question, "다음 업데이트로 이용자를 붙잡을 수 있다고 보는가?", "투표 질문 동기화");
const blockers = dataFeatureBlockers(reconciled, { body_markdown: baseBody });
assert.ok(!blockers.some((b) => b.code === "poll_question_mismatch"), "동기화 후 차단 없음: " + JSON.stringify(blockers));

/* 5. 게이트 재실행 화면은 수리 후 본문을 다시 불러오고 진단을 보여준다.
   수리만 하고 화면이 옛 본문을 보여주면 로고가 그대로인 것처럼 보인다(id=55). */
import { readFileSync } from "node:fs";
const reviewSrc = readFileSync(new URL("../src/pages/admin/review.astro", import.meta.url), "utf8");
const runQualitySrc = reviewSrc.slice(reviewSrc.indexOf("async function runQuality"), reviewSrc.indexOf("async function runRevise"));
assert.ok(runQualitySrc.includes("await load()"), "게이트 실행 후 본문 재로딩");
assert.ok(runQualitySrc.includes("imageDiagnostics"), "수리 진단 표시");
const repairSrc = readFileSync(new URL("../functions/api/admin/_deterministic-repair.ts", import.meta.url), "utf8");
assert.ok(repairSrc.includes("!unfitUrls.has(img.url) && !isNonSceneImage(img)"), "걷어낸 로고 후보 재유입 차단");

console.log("test_image_gate_regression ok");
