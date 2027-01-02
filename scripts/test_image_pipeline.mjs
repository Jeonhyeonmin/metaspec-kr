import assert from "node:assert/strict";
import {
  applyQualityGate,
  assignImagesToSections,
  filterImageCandidates,
  hasBlockedImageToken,
  insertTrailerEmbed,
  normalizeArticleStructure,
  parseSteamMedia,
  pickHeroImage,
  selectVlmCandidates,
  steamAppDetailsUrl,
  validateImageGate,
} from "../functions/api/admin/_image-pipeline.js";
import { extractImages, repairDraftBasics } from "../functions/api/admin/_draft-repair.js";
import { distinctImages } from "../src/lib/instagram-carousel.js";

// Steam API 파라미터
assert.equal(
  steamAppDetailsUrl(5587680),
  "https://store.steampowered.com/api/appdetails?appids=5587680&l=koreana&cc=KR",
);

// HTML img 크롤링 제거
assert.deepEqual(extractImages('<img src="https://example.com/a.jpg">'), []);

// 토큰 필터 오탐 방지와 banner 유지
assert.equal(hasBlockedImageToken("https://cdn.steamstatic.com/shadow-download.jpg"), false);
assert.equal(hasBlockedImageToken("https://cdn.steamstatic.com/ad/banner.jpg"), true);
assert.equal(hasBlockedImageToken("https://cdn.steamstatic.com/icon.png"), true);
const banner = filterImageCandidates([
  { url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/banner-keyart.jpg", kind: "steam_screenshot", sourceKind: "steam" },
]);
assert.equal(banner.kept.length, 1, "banner 키아트는 VLM 판정 전 버리면 안 된다");

// header 폴백, AVIF 차단, 800px 미만 제외
const media = parseSteamMedia({
  name: "Send More Squires",
  header_image: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/5587680/header.jpg",
  screenshots: [
    { path_full: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/5587680/ss_a.1920x1080.jpg", path_thumbnail: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/5587680/ss_a.600x338.jpg" },
    { path_full: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/5587680/extras/b.avif" },
  ],
  movies: [{ id: 1, name: "Trailer", thumbnail: "https://shared.akamai.steamstatic.com/t.jpg", mp4: { max: "https://video.akamai.steamstatic.com/t.mp4" }, highlight: true }],
}, 5587680);
assert.equal(media.trailer.mp4, "https://video.akamai.steamstatic.com/t.mp4");
assert.equal(media.youtubeTrailerUrl, "");
const hlsOnly = parseSteamMedia({ movies: [{ name: "Official Trailer", hls_h264: "https://video.akamai.steamstatic.com/t.m3u8", highlight: true }] }, 5587680);
assert.equal(hlsOnly.trailer.hls, "https://video.akamai.steamstatic.com/t.m3u8");
const filtered = filterImageCandidates([
  ...media.images,
  { url: "https://image.api.playstation.com/small.600x338.jpg", kind: "official" },
  { url: "https://example.com/press.jpg", kind: "search" },
]);
assert.equal(filtered.kept.filter((c) => !c.heroFallbackOnly).length, 1);
assert.ok(filtered.rejected.some((r) => r.reason.startsWith("undecodable_format")));
assert.ok(filtered.rejected.some((r) => r.reason.startsWith("too_small")));
assert.ok(filtered.rejected.some((r) => r.reason === "not_official_source"));
assert.equal(pickHeroImage(filtered.kept).url.includes("ss_a"), true, "header보다 고해상도 스크린샷이 대표 이미지여야 한다");

// 후보 선별은 처음 8장에 몰리지 않는다
const many = Array.from({ length: 24 }, (_, i) => ({
  url: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_${i}.1920x1080.jpg`,
  kind: "steam_screenshot",
  sourceKind: "steam",
}));
assert.deepEqual(selectVlmCandidates(many, 8).map((c) => c.url.match(/ss_(\d+)/)[1]),
  ["0", "3", "6", "9", "12", "15", "18", "21"]);

// 품질 전멸 폴백
const low = [
  { url: "https://a/1.jpg", scene_type: "combat", quality_score: 5, suitability: { article: 5 } },
  { url: "https://a/2.jpg", scene_type: "irrelevant", quality_score: 10, suitability: { article: 10 } },
];
assert.equal(applyQualityGate(low).length, 1);
assert.equal(applyQualityGate(low)[0].qualityFallback, true);

// 전역 배정과 장면 다양성, 대표 이미지 본문 재사용 금지
const body = `소개 문단입니다. 게임의 구조를 설명하는 충분히 긴 문장입니다.

## 전투와 행군

병사와 군대가 전선으로 행군하며 보스와 전투를 벌이는 장면을 설명하는 문단입니다.

## 연구와 성장

연구 트리와 전직, 편성 시스템을 설명하는 문단입니다.

## 왕국과 지역

왕국과 전초기지, 지역 탐험을 설명하는 문단입니다.
`;
const candidates = [
  { url: "https://shared.akamai.steamstatic.com/hero.jpg", scene_type: "key_art", caption_ko: "키아트", quality_score: 10, suitability: { article: 10, hero: 10 } },
  { url: "https://shared.akamai.steamstatic.com/combat.jpg", scene_type: "combat", caption_ko: "병사 행군 전투", quality_score: 9, suitability: { article: 9 } },
  { url: "https://shared.akamai.steamstatic.com/ui.jpg", scene_type: "ui_system", caption_ko: "연구 트리 전직 편성", quality_score: 9, suitability: { article: 9 } },
  { url: "https://shared.akamai.steamstatic.com/env.jpg", scene_type: "environment", caption_ko: "왕국 전초기지 지역", quality_score: 9, suitability: { article: 9 } },
];
const assignments = assignImagesToSections(body, candidates, { heroUrl: candidates[0].url });
assert.equal(assignments.length, 3);
assert.deepEqual(assignments.map((a) => a.image.scene_type), ["combat", "ui_system", "environment"]);
assert.ok(!assignments.some((a) => a.image.url === candidates[0].url));

// H3 정규화와 출처 줄 위치
const normalized = normalizeArticleStructure("소개\n\n### 첫 섹션\n\n본문\n\n출처: 공식 발표\n\n### 둘째 섹션\n\n본문\n");
assert.ok(normalized.includes("## 첫 섹션"));
assert.ok(normalized.trimEnd().endsWith("출처: 공식 발표"));

// 트레일러는 데모 문맥 뒤, 지연 로딩
const withTrailer = insertTrailerEmbed(
  "소개 문단입니다.\n\n## 가격과 데모\n\n무료 데모를 먼저 해 볼 수 있습니다.\n\n## 결론\n\n마무리입니다.",
  media.trailer,
);
assert.ok(withTrailer.indexOf("무료 데모") < withTrailer.indexOf("<video"));
assert.ok(withTrailer.includes('preload="none"'));

// 발행 게이트: AVIF extras와 대표 이미지 재사용 차단
const blockers = validateImageGate({
  appId: 5587680,
  coverImage: "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/5587680/extras/cover.avif",
  body: "![장면](https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/5587680/extras/cover.avif)",
});
assert.ok(blockers.some((b) => b.includes("호환되지")));
assert.ok(blockers.some((b) => b.includes("재사용")));

// 수리 경로가 섹션마다 다른 장면을 넣고 대표 이미지를 빼는지 확인
const repaired = repairDraftBasics(
  { title: "테스트 게임 출시와 데모 안내", category: "게임 소식", body_markdown: body },
  {
    title: "테스트 게임",
    topic: "테스트 게임",
    imageCandidates: candidates.map((c) => ({ ...c, alt: c.caption_ko, source: "Steam 공식 스토어", kind: "steam_screenshot", sourceKind: "steam" })),
    heroImage: candidates[0].url,
    trailer: media.trailer,
    sourceUrls: [],
  },
);
assert.ok(!repaired.body_markdown.includes("hero.jpg"));
assert.equal((repaired.body_markdown.match(/!\[/g) || []).length, 3);
assert.ok(repaired.body_markdown.includes("<video"));

// 캐러셀 배경은 AVIF를 빼고 서로 다르게 고른다
const carousel = distinctImages(
  "![전투](https://x/combat.jpg)\n![연구](https://x/ui.jpg)\n![왕국](https://x/env.jpg)\n![컷신](https://x/cut.jpg)",
  "https://x/cover.avif",
  5,
);
assert.equal(new Set(carousel).size, carousel.length);
assert.ok(!carousel.some((u) => u.endsWith(".avif")));

console.log("test_image_pipeline ok");

// 공식 스토어 폴백 허용 목록: 에픽, 플레이스테이션, 엑스박스,
// 닌텐도, GOG, 공식 유튜브 썸네일은 통과하고 웹진 이미지는 막힌다
const officialFallback = filterImageCandidates([
  { url: "https://cdn1.epicgames.com/offer/x/landscape.jpg", kind: "official", source: "에픽게임즈 스토어 공식" },
  { url: "https://image.api.playstation.com/vulcan/ap/rnd/x.jpg", kind: "official", source: "플레이스테이션 공식 스토어" },
  { url: "https://store-images.s-microsoft.com/image/apps.123.jpg", kind: "official", source: "엑스박스 공식 스토어" },
  { url: "https://www.nintendo.com/eu/media/images/assets/x/2x1_Game_image500w.jpg", kind: "official", source: "닌텐도 공식 스토어" },
  { url: "https://images.gog-statics.com/abc.jpg", kind: "official_screenshot", source: "GOG 공식 스토어" },
  { url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg", kind: "official", source: "공식 유튜브 트레일러" },
  { url: "https://i0.wp.com/blog.playstation.com/x.jpg", kind: "official", page_url: "https://blog.playstation.com/2027/01/02/x/" },
  { url: "https://images.eurogamer.net/x.jpg", kind: "official", page_url: "https://www.eurogamer.net/x" },
  { url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.webp", kind: "official" },
]);
assert.equal(officialFallback.kept.length, 7, "공식 스토어 폴백 7장이 통과해야 한다");
assert.ok(officialFallback.kept.some((c) => c.url.includes("_image1600w")), "닌텐도 썸네일은 고해상도로 올려야 한다");
assert.ok(officialFallback.kept.some((c) => c.url.includes("maxresdefault")), "유튜브 썸네일은 maxres로 올려야 한다");
assert.ok(officialFallback.rejected.some((r) => r.reason === "not_official_source"), "웹진 이미지는 막혀야 한다");
assert.ok(officialFallback.rejected.some((r) => r.reason.startsWith("undecodable_format")), "WebP는 막혀야 한다");
console.log("test_official_fallback ok");

// 본문 이미지 0장 근본 수정: 소제목 없음, 임계값 미달, 단신에서도 배정
const noHeading = assignImagesToSections("첫 문단이다.\n\n둘째 문단이다.", candidates, { heroUrl: candidates[0].url });
assert.equal(noHeading.length, 1, "소제목 없는 본문도 본문 이미지 1장이 배정돼야 한다");
assert.equal(noHeading[0].sectionIndex, -1);
const belowThreshold = assignImagesToSections(
  "## 무관한 소제목\n\n짧은 문단.",
  [{ url: "https://shared.akamai.steamstatic.com/x.jpg", scene_type: "environment", caption_ko: "전혀 다른 캡션", quality_score: 1, suitability: { article: 1 } }],
);
assert.equal(belowThreshold.length, 1, "임계값 미달이어도 본문 이미지 1장이 배정돼야 한다");
const briefRepaired = repairDraftBasics(
  { title: "테스트 게임 단신 안내", category: "게임 소식", body_markdown: "테스트 게임 이벤트가 열린다. 기간은 2027년 1월 8일까지다." },
  {
    title: "테스트 게임",
    topic: "테스트 게임",
    imageCandidates: candidates.map((c) => ({ ...c, alt: c.caption_ko, source: "Steam 공식 스토어", kind: "steam_screenshot", sourceKind: "steam" })),
    heroImage: candidates[0].url,
    sourceUrls: [],
  },
);
assert.ok((briefRepaired.body_markdown.match(/!\[/g) || []).length >= 1, "단신 수리 후 본문 이미지가 있어야 한다");
assert.ok(!briefRepaired.body_markdown.includes("hero.jpg"), "대표 이미지를 본문에 재사용하면 안 된다");
const zeroBlockers = validateImageGate({
  coverImage: "https://shared.akamai.steamstatic.com/hero.jpg",
  body: "이미지 없는 본문이다.",
});
assert.ok(zeroBlockers.some((b) => b.includes("본문 이미지가 0장")), "대표만 있는 기사는 게이트에서 막혀야 한다");
console.log("test_body_image_guarantee_js ok");
