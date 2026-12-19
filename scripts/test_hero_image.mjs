import assert from "node:assert";
/* 대표 이미지 보장 회귀 테스트.
   SEC 재무 공시처럼 수치만 있는 자체 데이터 후보는 이미지 후보가
   0개라 대표 이미지 없음(image_count) 차단이 수정 요청을 반복해도
   풀리지 않았다. 주제와 연결된 대표 이미지 1장을 결정적으로
   확보하고, 수리가 본문에 넣어 차단이 사라지는지 고정한다. */
import { findHeroImage, heroEntityFor, steamHeaderImage } from "../functions/api/admin/_hero-image.js";
import { repairDraftBasics } from "../functions/api/admin/_draft-repair.js";

assert.equal(heroEntityFor("일렉트로닉 아츠(EA) 분기 매출 19.9억 달러")?.wiki, "Electronic_Arts");
assert.equal(heroEntityFor("GTA 6 출시일 전망")?.wiki, "Grand_Theft_Auto_VI", "구체 주제가 회사보다 먼저");
assert.equal(heroEntityFor("닌텐도 스위치 2 판매량")?.wiki, "Nintendo_Switch_2", "스위치 2가 닌텐도 일반보다 먼저");
assert.equal(heroEntityFor("무관한 동네 축제 소식"), null);
assert.ok(steamHeaderImage(271590, "GTA 5 키 아트").url.includes("/271590/header.jpg"));
assert.equal(steamHeaderImage(0, "x"), null);

const wikiFetch = async (url) => {
  const u = String(url);
  if (u.includes("en.wikipedia.org/api/rest_v1/page/summary/Electronic_Arts")) {
    return { ok: true, status: 200, json: async () => ({ title: "Electronic Arts", thumbnail: { source: "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/46/Electronic_Arts_Redwood_City_May_2011.jpg/330px-Electronic_Arts_Redwood_City_May_2011.jpg?utm_source=en.wikipedia.org" } }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const eaHero = await findHeroImage({ title: "일렉트로닉 아츠(EA) 분기 매출 19.9억 달러, 전년 동기 대비 +18.9%" }, wikiFetch);
assert.ok(eaHero?.url.includes("Electronic_Arts_Redwood_City"), "EA 본사 사진 확보: " + JSON.stringify(eaHero));
assert.ok(eaHero.url.includes("/800px-") && !eaHero.url.includes("utm_"), "대표 크기로 키우고 추적 파라미터 제거");
assert.equal(eaHero.source, "Wikipedia");
assert.ok(eaHero.alt.includes("일렉트로닉 아츠 본사"), "캡션이 실제 장면을 설명");

/* 테이크투는 로고 대신 대표작 스팀 헤더를 쓴다. 네트워크 없이 결정적이다. */
const takeTwoHero = await findHeroImage({ title: "테이크투 인터랙티브 분기 매출 15.0억 달러" }, async () => { throw new Error("네트워크 불필요"); });
assert.ok(takeTwoHero?.url.includes("steamstatic") && takeTwoHero.alt.includes("GTA 5"), "테이크투 대표작 이미지");

/* 스팀 검색은 이름이 맞는 게임만 쓴다. */
const steamFetch = async (url) => {
  const u = String(url);
  if (u.includes("storesearch")) {
    return { ok: true, status: 200, json: async () => ({ items: [{ id: 111, name: "Totally Different Game" }, { id: 1245620, name: "ELDEN RING" }] }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
const steamHero = await findHeroImage({ title: "ELDEN RING 스팀 동접 급증" }, steamFetch);
assert.ok(steamHero?.url.includes("/1245620/header.jpg"), "이름 맞는 게임 헤더만: " + JSON.stringify(steamHero));

/* 찾을 수 없으면 지어내지 않고 null이다. */
const none = await findHeroImage({ title: "동네 축제 개최 소식" }, async () => ({ ok: false, status: 404, json: async () => ({}) }));
assert.equal(none, null);

/* 수리 경로: 이미지 없는 본문에 대표 이미지 1장이 들어가
   image_count 차단이 사라진다. 수정 요청이 AI 재작성이 아니라
   결정적 수리로 풀리는 지점이다. */
const draft = {
  title: "일렉트로닉 아츠(EA) 분기 매출 19.9억 달러, 전년 동기 대비 +18.9%",
  summary: "SEC EDGAR 공시 기준 분기 매출이 전년 동기보다 늘었다.",
  category: "트렌드",
  tags: ["EA"],
  body_markdown: [
    "## 핵심 사실", "",
    "일렉트로닉 아츠의 분기 매출은 19.9억 달러로 전년 동기보다 18.9% 늘었다. 순이익은 3.0억 달러였다.", "",
    "## 데이터로 본 차이", "",
    "매출 증가율이 두 자릿수라는 점이 이번 분기의 핵심이다. 공시 수치만으로 성장 동력을 단정할 수는 없다.", "",
    "## 독자 판단", "",
    "이 증가세가 다음 분기에도 이어질 것으로 보는가?", "",
    "## 출처", "",
    "- [SEC EDGAR 재무 공시 데이터](https://www.sec.gov/Archives/edgar/data/712515/example-index.html)", "",
  ].join("\n"),
};
const repaired = repairDraftBasics(draft, {
  title: draft.title, summary: draft.summary, category: "트렌드", tags: ["EA"],
  imageCandidates: [eaHero],
  sourceUrls: ["https://www.sec.gov/Archives/edgar/data/712515/example-index.html"],
  sourceNames: { "https://www.sec.gov/Archives/edgar/data/712515/example-index.html": "SEC EDGAR 재무 공시 데이터" },
  metrics: [],
});
const images = [...repaired.body_markdown.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)];
assert.equal(images.length, 1, "대표 이미지 1장 삽입: " + repaired.body_markdown);
assert.ok(images[0][2].includes("Electronic_Arts_Redwood_City"), "EA 본사 사진이 본문에 들어간다");
assert.ok(repaired.body_markdown.includes("이미지 출처: Wikipedia"), "캡션 출처는 매체명");

console.log("test_hero_image ok");
