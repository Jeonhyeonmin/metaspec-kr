/* 본문 이미지 풍성 회귀 (2026-12-25 지시).
   장수 강제를 없애면 썸네일 한 장으로 끝난다는 지적 대응:
   - 영어 alt 검색 장면 이미지가 한국어 본문에서도 의미 판정 통과
   - 공식 스크린샷 여러 장 + 검색 이미지가 본문 곳곳에 분산 삽입
   - 의미 없는 이미지는 여전히 제외 */
import assert from "node:assert";
import { isMeaningfulImageCandidate } from "../functions/api/admin/_image-fitness.js";
import { repairDraftBasics } from "../functions/api/admin/_draft-repair.js";

const title = "Final Fantasy Resonance 프로듀서, 3D 액션 트렌드를 피한 이유를 설명하다";
const paras = [
  "Final Fantasy Resonance의 프로듀서는 액션 중심 흐름과 다른 방향을 택했다고 밝혔다. 턴제 전투의 판단 속도가 이 작품의 핵심이라는 설명이다.",
  "원작 모바일 게임의 자산을 다듬어 콘솔과 PC로 옮기는 과정도 공개됐다. 화면 구성과 캐릭터 표현이 어떻게 달라졌는지가 관건이다.",
  "개발진은 신규 이용자가 진입 장벽을 느끼지 않도록 난이도와 성장 구조를 조정했다고 말했다. 기존 팬의 기대와 새 이용자의 접근성이 함께 거론된다.",
  "출시 일정과 플랫폼이 확정되면서 가격과 한국어 지원 여부도 확인됐다. 예약 판매와 체험판 계획은 아직 발표되지 않았다.",
  "결국 이 작품의 성패는 고전적인 전투 감각을 지금 이용자에게 어떻게 설득하느냐에 달렸다. 공개된 정보만으로는 판단이 이르다.",
];
const body = paras.map((p, i) => `## 소제목 ${i + 1}\n\n${p}`).join("\n\n");

const searchShot = { url: "https://www.square-enix.com/images/ffr-battle.jpg", alt: "Final Fantasy Resonance Battle Screenshot", source: "Square Enix 공식", page_url: "https://www.square-enix.com/final-fantasy-resonance-battle-screenshot/", kind: "official" };
assert.equal(isMeaningfulImageCandidate(searchShot, { title, body }), true, "장면 증거 있는 검색 이미지는 통과해야 한다");
assert.equal(isMeaningfulImageCandidate(
  { url: "https://cdn.example.com/x.jpg", alt: "Resonance Shock Absorber Product", page_url: "https://example.com/resonance-shock/" },
  { title, body }), false, "동음이의 사진은 제외");
assert.equal(isMeaningfulImageCandidate(
  { url: "https://cdn.example.com/y.jpg", alt: "Final Fantasy Resonance 관련 보도 사진", page_url: "https://example.com/final-fantasy-resonance/" },
  { title, body }), false, "장면을 말하지 않는 alt는 제외");

const candidates = [
  { url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_a.jpg", alt: "Final Fantasy Resonance 공식 스크린샷 1", source: "Steam 공식 스토어" },
  { url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_b.jpg", alt: "Final Fantasy Resonance 공식 스크린샷 2", source: "Steam 공식 스토어" },
  { url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_c.jpg", alt: "Final Fantasy Resonance 공식 스크린샷 3", source: "Steam 공식 스토어" },
  searchShot,
  { url: "https://cdn.example.com/z.jpg", alt: "Resonance Shock Absorber Product", page_url: "https://example.com/resonance-shock/" },
];
const out = repairDraftBasics(
  { title, category: "게임 소식", body_markdown: body, summary: "요약 문장이다. ".repeat(6) },
  { title, category: "게임 소식", imageCandidates: candidates, sourceUrls: [], metrics: [] },
);
const imgs = [...out.body_markdown.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g)].map((m) => m[1]);
assert.ok(imgs.length >= 2, `의미 있는 이미지가 여러 장 들어가야 한다 (실제 ${imgs.length}장)`);
assert.ok(!imgs.some((u) => u.includes("example.com")), "의미 없는 이미지가 들어갔다");
const positions = imgs.map((u) => out.body_markdown.indexOf(u));
assert.ok(positions[positions.length - 1] - positions[0] > body.length / 3, "이미지가 한곳에 몰리면 안 된다");
console.log("test_rich_body_images ok", imgs.length, "images");
