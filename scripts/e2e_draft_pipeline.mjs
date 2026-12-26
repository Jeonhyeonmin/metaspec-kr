/* 끝단 검증: 후보 1건 재료 → 작성 결과(모의) → 결정적 수리 →
   게이트 규칙 재검사까지를 한 번에 돌리고 통과율을 지표로 남긴다.
   실제 AI·네트워크 없이 시스템 규칙만 검증하므로 CI에서 반복 실행
   가능하다. 시나리오가 늘면 통과율 추이를 비교할 수 있다. */
import { assessImageFitness } from "../functions/api/admin/_image-fitness.js";
import { repairDraftBasics } from "../functions/api/admin/_draft-repair.js";
import { reconcileDataFeatures, dataFeatureBlockers } from "../functions/api/admin/_data-features.js";

const prose = (topic) => `${topic}에 대한 확인된 사실을 설명하는 문단이다. 수치와 배경, 이용자 반응을 함께 봐야 한다. `.repeat(8);
function scenario({ name, title, topic, imageCandidates, pollQuestion }) {
  const body = [
    "## 핵심 사실", "", prose(topic), "",
    "## 왜 이슈인가", "", prose(topic), "",
    "## 독자 판단", "", "다음 업데이트로 이용자를 붙잡을 수 있다고 보는가?", "",
    "## 출처", "", "- [SteamDB](https://steamdb.info/app/1808500/)", "",
  ].join("\n");
  const repaired = repairDraftBasics(
    { title, summary: "요약 문장이다. ".repeat(4), category: "게임 소식", tags: [topic], body_markdown: body },
    { title, topic, category: "게임 소식", tags: [topic], imageCandidates, sourceUrls: ["https://steamdb.info/app/1808500/"], sourceNames: { "https://steamdb.info/app/1808500/": "SteamDB" }, metrics: [], pollQuestion },
  );
  const meta = reconcileDataFeatures({ poll: { question: pollQuestion, options: ["그렇다", "아니다"] } }, repaired.body_markdown);
  const fitness = assessImageFitness({ title, topic, body: repaired.body_markdown });
  const blockers = dataFeatureBlockers(meta, { body_markdown: repaired.body_markdown }).map((b) => b.code);
  const images = fitness.images.length;
  const pass = images >= 1 && fitness.unfit.length === 0 && !blockers.includes("poll_question_mismatch");
  return { name, pass, images, unfit: fitness.unfit.map((i) => i.reasons), blockers };
}

const results = [
  scenario({ name: "정상 후보: 맞는 검색 이미지", title: "Arc Raiders 동접 분석", topic: "Arc Raiders",
    imageCandidates: [{ url: "https://cdn.example.com/arc-raiders-gameplay-combat.jpg", alt: "Arc Raiders gameplay combat scene", source: "IGN", page_url: "https://example.com/arc-raiders-gameplay" }],
    pollQuestion: "동접 하락이 계속될 것으로 보는가?" }),
  scenario({ name: "로고만 있는 후보: 차단 사유 명확", title: "Arc Raiders 동접 분석", topic: "Arc Raiders",
    imageCandidates: [{ url: "https://thumb.wikimedia.org/Harry_Potter_TV_series_logo.png", alt: "Harry Potter TV series 대표 이미지", source: "Wikipedia", hero: true }],
    pollQuestion: "동접 하락이 계속될 것으로 보는가?" }),
  scenario({ name: "후보 없음: 0장 진단 대상", title: "Arc Raiders 동접 분석", topic: "Arc Raiders",
    imageCandidates: [], pollQuestion: "동접 하락이 계속될 것으로 보는가?" }),
  scenario({ name: "검증된 대표 이미지", title: "일렉트로닉 아츠 분기 매출", topic: "일렉트로닉 아츠",
    imageCandidates: [{ url: "https://thumb.wikimedia.org/Electronic_Arts_Redwood_City.jpg", alt: "일렉트로닉 아츠 본사 건물 전경", source: "Wikipedia", hero: true, topicVerified: true }],
    pollQuestion: "매출 증가세가 이어질 것으로 보는가?" }),
];
/* 로고만/후보 없음은 "통과"가 아니라 명확히 차단되는 것이 기대값이다. */
const expected = [true, false, false, true];
const judged = results.map((r, i) => ({ ...r, expectedPass: expected[i], ok: r.pass === expected[i] }));
const passed = judged.filter((r) => r.ok).length;
console.log(JSON.stringify({ total: judged.length, passed, passRate: passed / judged.length, results: judged }, null, 2));
if (passed !== judged.length) process.exit(1);
