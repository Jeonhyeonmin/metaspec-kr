import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  convertUtcToKst, decideArticleFormat, detectUnsupportedExpansion,
  isOpinionQuestion, repairRequiredEntities, repairUnsupportedExpansion, sourceWordCount,
  validateRequiredEntities,
} from "../functions/api/admin/_checklist.js";
import { checkRawPublish } from "../functions/api/admin/_raw-publish-check.js";
import { parseSteamNewsImages, pickHeroImage, validateImageGate } from "../functions/api/admin/_image-pipeline.js";
import { koreanCaption } from "../functions/api/admin/_caption-ko.js";
import { normalizeArticleOutput } from "../functions/api/admin/_article-contract.js";
import { readingMinutes, relatedArticles } from "../src/utils/articleExperience.mjs";

/* 1. 원문 분량 포맷 분기 */
const shortNotice = "War Thunder festive loading screen event is now live. Log in during the event period to see the special loading screen in game.";
assert.ok(sourceWordCount(shortNotice) < 150);
assert.equal(decideArticleFormat({ sourceText: shortNotice }), "brief");
assert.equal(decideArticleFormat({ sourceText: "word ".repeat(200) }), "longform");
assert.equal(decideArticleFormat({ sourceText: shortNotice, category: "게임 리뷰" }), "longform");

const entities = {
  gameKo: "워 썬더", gameEn: "War Thunder", developer: "Gaijin Entertainment",
  eventName: "축제 로딩 화면 이벤트", periodKst: "2026년 12월 30일부터 2027년 1월 5일까지(KST)", year: "2026",
};
const briefBody = [
  "워 썬더(War Thunder) 개발사 Gaijin Entertainment의 '축제 로딩 화면 이벤트'가 공개됐다. 기간은 2026년 12월 30일부터 2027년 1월 5일까지(KST)이다.",
  "공지 내용은 축제 분위기의 로딩 화면을 게임에서 볼 수 있다는 것이다. 참여 방법은 기간 중 게임에 접속하는 것이며, 공지는 그 밖의 보상이나 지급 조건을 밝히지 않았다. 접속 전에 클라이언트 업데이트가 필요한지 확인하는 편이 좋다. 기간이 지나면 로딩 화면이 어떻게 바뀌는지는 공지에 적혀 있지 않다. 이미 게임을 설치한 이용자는 별도 신청 없이 접속만 하면 되고, 처음 설치하는 이용자는 스토어 페이지에서 클라이언트를 내려받은 뒤 같은 기간에 접속하면 된다. 로딩 화면은 전투에 들어가기 전 대기 구간에 표시되므로, 접속 직후 메뉴 화면만 보고 적용 여부를 판단하면 안 된다.",
  "![워 썬더 전투기 편대 비행 장면](https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/236390/ss_abc.1920x1080.jpg)",
  "*워 썬더 전투기 편대 비행 장면. 이미지 출처: Steam 공식 뉴스*",
  "## 출처",
  "- [Steam 공식 뉴스](https://store.steampowered.com/news/app/236390/view/1)",
].join("\n\n");
const brief = checkRawPublish(
  {
    title: "워 썬더 축제 로딩 화면 이벤트, 기간과 접속 방법",
    summary: "워 썬더 축제 로딩 화면 이벤트의 기간과 접속 방법을 공지 범위 안에서 정리한 단신입니다.",
    body_markdown: briefBody, slug: "war-thunder-festive-loading-screen-2026",
    tags_json: JSON.stringify(["워 썬더", "War Thunder", "Gaijin Entertainment", "축제 로딩 화면 이벤트"]),
    metadata_json: JSON.stringify({ format: "brief", sourceWordCount: 24, ...entities, eventPeriodKst: entities.periodKst }),
  },
  [{ verification_status: "supported" }],
  "War Thunder festive loading screen",
  "",
  { sourceText: shortNotice, entities },
);
assert.equal(brief.format, "brief");
assert.equal(brief.ok, true, brief.blockers.join(" | "));
assert.ok(brief.prose >= 400 && brief.prose <= 700, `brief prose ${brief.prose}`);

/* 단신을 장문으로 부풀리면 차단 */
const padded = checkRawPublish(
  { title: "워 썬더 축제 로딩 화면 이벤트 안내입니다", summary: "설명".repeat(30), body_markdown: "가".repeat(1200), slug: "war-thunder-event-2026", metadata_json: JSON.stringify({ format: "brief" }) },
  [{ verification_status: "supported" }], "War Thunder", "",
);
assert.ok(padded.blockers.some((b) => b.includes("700자")), padded.blockers.join(" | "));

/* 2. 필수 엔티티 검증과 자동 수리 */
const missing = validateRequiredEntities(
  { title: "축제 로딩 화면 이벤트 안내", body_markdown: "이벤트가 시작됐다.", tags: ["이벤트"], slug: "festive-event" },
  entities,
);
assert.ok(missing.length >= 5, missing.join(" | "));
const repaired = repairRequiredEntities(
  { title: "축제 로딩 화면 이벤트 안내", body_markdown: "이벤트가 시작됐다.", tags: ["이벤트"], slug: "festive-event" },
  entities,
);
assert.ok(repaired.article.tags.includes("워 썬더"));
assert.ok(repaired.article.slug.includes("war") && repaired.article.slug.includes("2026"));
assert.ok(repaired.article.body_markdown.includes("Gaijin Entertainment"));
assert.ok(repaired.repairs.length >= 3);

/* 3. 근거 없는 확장, KST 변환 */
assert.ok(detectUnsupportedExpansion("접속하면 보상을 받을 수 있다.", shortNotice).length === 1);
assert.equal(detectUnsupportedExpansion("로딩 화면을 볼 수 있다.", shortNotice).length, 0);
/* 일반 설명과 일반 언급은 오탐으로 막지 않는다 (기사 60번 사례). */
const patchNotice = "Marvel Rivals patch drops on December 31. New bundles arrive in store. Fixes and optimizations for heroes.";
assert.equal(detectUnsupportedExpansion("게임의 대표적인 메커니즘은 영웅 간의 상호작용을 살린 팀업 스킬이다.", patchNotice).length, 0);
assert.equal(detectUnsupportedExpansion("유저들은 앞으로 여러 세계관 내 요소들을 직접 경험할 수 있을 전망이다.", patchNotice).length, 0);
/* 실제 확장 주장은 잡고, 수리는 걸린 문장만 제거한다. */
assert.ok(detectUnsupportedExpansion("이번 패치로 밸런스에 영향이 생긴다.", patchNotice).length === 1);
assert.ok(detectUnsupportedExpansion("유저들은 이번 패치를 환영하는 반응을 보였다.", patchNotice).length === 1);
const expansionFixed = repairUnsupportedExpansion(
  "패치가 적용된다. 유저들은 이번 패치를 환영하는 반응을 보였다. 상점 번들이 추가된다.",
  patchNotice,
);
assert.ok(!expansionFixed.body.includes("환영하는 반응"));
assert.ok(expansionFixed.body.includes("패치가 적용된다"));
assert.equal(expansionFixed.repairs.length, 1);
assert.equal(detectUnsupportedExpansion(expansionFixed.body, patchNotice).length, 0);
assert.equal(convertUtcToKst(2026, 12, 30, 14, 0), "2026년 12월 30일 오후 11시(KST)");
const gmt = checkRawPublish(
  { title: "워 썬더 축제 로딩 화면 이벤트 안내입니다", summary: "설명".repeat(30), body_markdown: briefBody + "\n\n종료는 2027년 1월 5일 14:00 GMT다.", slug: "war-thunder-event-2026", metadata_json: JSON.stringify({ format: "longform" }) },
  [{ verification_status: "supported" }], "War Thunder", "",
);
// KST 표기가 본문에 이미 있어 GMT 단독 차단은 걸리지 않는다. 변환 표기 없는 경우만 본다.
const gmtOnly = checkRawPublish(
  { title: "워 썬더 축제 로딩 화면 이벤트 안내입니다", summary: "설명".repeat(30), body_markdown: "가".repeat(3100) + " 종료 14:00 GMT", slug: "war-thunder-event-2026" },
  [{ verification_status: "supported" }], "War Thunder", "",
);
assert.ok(gmtOnly.blockers.some((b) => b.includes("KST")), gmtOnly.blockers.join(" | "));

/* 4. Steam 뉴스 이미지, 중복, 저해상도, 템플릿 캡션 */
const newsImages = parseSteamNewsImages(
  '[img]https://clan.cloudflare.steamstatic.com/images/123/hero.460x215.jpg[/img] <img src="https://example.com/x.jpg"> [img]https://clan.cloudflare.steamstatic.com/images/123/hero.jpg[/img]',
  236390,
);
assert.equal(newsImages.length, 1);
assert.equal(newsImages[0].kind, "steam_news_hero");
assert.equal(pickHeroImage([{ url: "https://shared.akamai.steamstatic.com/a/ss.1920x1080.jpg", width: 1920, quality_score: 10 }, newsImages[0]]).url, newsImages[0].url);
assert.equal(koreanCaption("War Thunder 관련 자료 사진", { title: "워 썬더" }), "");
assert.equal(koreanCaption("워 썬더 전투기 편대 비행 장면"), "워 썬더 전투기 편대 비행 장면");
const imageBlockers = validateImageGate({
  body: "![워 썬더 관련 자료 사진](https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_a.600x338.jpg)\n*워 썬더 관련 자료 사진. 이미지 출처: Steam*",
  coverImage: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_a.1920x1080.jpg",
});
assert.ok(imageBlockers.some((b) => b.includes("저해상도")));
assert.ok(imageBlockers.some((b) => b.includes("템플릿")));
assert.ok(imageBlockers.some((b) => b.includes("재사용")));

/* 5. 위젯 폴백: 독자 질문, 읽는 시간, 연관 기사 */
assert.equal(isOpinionQuestion("이번 이벤트에 참여하겠는가?"), true);
assert.equal(isOpinionQuestion("이벤트는 언제까지 진행되는가?"), false);
assert.equal(isOpinionQuestion("보상을 받을 수 있는가?"), false);
const factQuestion = normalizeArticleOutput({
  title: "워 썬더 이벤트",
  sections: [{ heading: "핵심 사실", paragraphs: ["워 썬더 이벤트가 공개됐다."] }],
  reader_question: "이벤트는 언제까지 진행되는가?",
  sources: [],
});
assert.ok(!factQuestion.output.body_markdown.includes("언제까지"), "사실 확인 질문 제거");

const briefMinutes = readingMinutes(briefBody + "\n\n[출처](https://example.com/" + "a".repeat(5000) + ")");
assert.equal(briefMinutes, 1, `brief reading ${briefMinutes}`);
assert.equal(readingMinutes("가".repeat(2400)), 3);

const post = (id, data) => ({ id, data: { title: id, tags: [], category: "게임 소식", pubDate: new Date(), ...data } });
const current = post("a", { gameTitle: "War Thunder", developer: "Gaijin Entertainment", tags: ["워 썬더", "War Thunder", "이벤트", "스팀"] });
const related = relatedArticles(current, [
  current,
  post("same-game", { gameTitle: "War Thunder", tags: ["이벤트"] }),
  post("generic-only", { gameTitle: "Other Game", tags: ["이벤트", "스팀"] }),
  post("same-category", { gameTitle: "Another Game", tags: [] }),
], { limit: 3 });
assert.deepEqual(related.map((r) => r.post.id), ["same-game"]);

/* 프롬프트와 SNS 중단 상태 고정 */
const definitions = readFileSync(new URL("../functions/api/admin/agents/_definitions.ts", import.meta.url), "utf8");
assert.ok(definitions.includes("CHECKLIST_PROMPT"));
assert.ok(definitions.includes("FACT_CHECK_CHECKLIST_PROMPT"));
const publish = readFileSync(new URL("../functions/api/admin/publishing/_publish.ts", import.meta.url), "utf8");
assert.ok(publish.includes("INSTAGRAM_PUBLISHING_ENABLED") && publish.includes("xQueued: false"), "인스타그램 재개와 X 중단 게이트 유지");

console.log("test_checklist 통과");
