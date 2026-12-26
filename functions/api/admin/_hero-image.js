/* 대표 이미지 보장 경로.
   자체 데이터 후보(SEC 재무 공시 등)는 수치만 있고 이미지 후보가
   0개라, 글쓰기 AI도 결정적 수리도 넣을 이미지가 없어 대표 이미지
   없음(image_count) 차단이 수정 요청을 반복해도 풀리지 않았다.
   장수를 채우려고 무관한 사진을 넣는 대신, 주제와 직접 연결된
   대표 이미지 1장만 결정적으로 확보한다:
   - 알려진 회사·플랫폼·게임은 위키피디아 대표 이미지(본사·기기·
     커버 아트)나 대표작 스팀 헤더 이미지를 쓴다.
   - 그 외에는 제목의 게임명으로 스팀 스토어를, 그래도 없으면
     위키피디아 검색으로 주제 문서 대표 이미지를 찾는다.
   찾지 못하면 null을 돌려주고, 없는 이미지를 지어내지 않는다. */

import { isNonSceneImage } from "./_image-fitness.js";

const UA = { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com; contact@metaspecdaily.com)" };

/* 순서가 중요하다: 구체적인 주제(GTA 6, 스위치 2)를 회사·플랫폼
   일반명보다 먼저 본다. label은 실제 장면 설명이어야 한다. */
export const HERO_ENTITIES = [
  { pattern: /GTA\s*6|그랜드\s*테프트\s*오토\s*6|grand\s+theft\s+auto\s+(vi|6)/i, wiki: "Grand_Theft_Auto_VI", label: "GTA 6 공식 커버 아트" },
  { pattern: /스위치\s*2|switch\s*2/i, wiki: "Nintendo_Switch_2", label: "닌텐도 스위치 2 로고" },
  { pattern: /일렉트로닉\s*아츠|electronic\s+arts/i, wiki: "Electronic_Arts", label: "미국 캘리포니아주 레드우드 시티의 일렉트로닉 아츠 본사" },
  { pattern: /테이크투|take-?two/i, wiki: "Take-Two_Interactive", label: "테이크투 인터랙티브 로고", steamAppId: 271590, steamAlt: "테이크투 산하 록스타게임즈의 GTA 5 키 아트" },
  { pattern: /로블록스|roblox/i, wiki: "Roblox_Corporation", label: "미국 캘리포니아주 샌머테이오의 로블록스 본사 건물" },
  { pattern: /유니티|unity\s+technologies/i, wiki: "Unity_Technologies", label: "유니티 로고" },
  { pattern: /플레이스테이션|playstation|\bPS5\b/i, wiki: "PlayStation_5", label: "플레이스테이션 5 본체와 듀얼센스 컨트롤러" },
  { pattern: /엑스박스|xbox/i, wiki: "Xbox", label: "엑스박스 로고" },
  { pattern: /에픽게임즈|epic\s+games/i, wiki: "Epic_Games", label: "에픽게임즈 로고" },
  { pattern: /밸브|valve/i, wiki: "Valve_Corporation", label: "밸브 본사 로비" },
  { pattern: /닌텐도|nintendo/i, wiki: "Nintendo", label: "일본 교토의 닌텐도 본사 건물" },
];

export function heroEntityFor(text) {
  const hay = String(text || "");
  return HERO_ENTITIES.find((e) => e.pattern.test(hay)) || null;
}

export function steamHeaderImage(appId, alt) {
  const id = Number(appId);
  if (!Number.isInteger(id) || id <= 0) return null;
  if (isNonSceneImage({ alt })) return null;
  return {
    url: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/" + id + "/header.jpg",
    alt: String(alt || "스팀 공식 키 아트"),
    source: "Steam 공식 스토어", hero: true, topicVerified: true,
  };
}

async function fetchJson(fetchFn, url, timeoutMs = 7000) {
  const res = await fetchFn(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

/* 위키피디아 문서 대표 이미지. 썸네일 330px는 기사 대표로 작아
   같은 파일의 960px 변형으로 키우고(위키미디어는 허용된 썸네일 크기만 연다) 추적 파라미터를 뗀다. */
export async function fetchWikipediaHero(wikiTitle, label, fetchFn = fetch) {
  if (!wikiTitle) return null;
  try {
    const data = await fetchJson(fetchFn,
      "https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(wikiTitle));
    let url = String(data?.thumbnail?.source || data?.originalimage?.source || "");
    if (!/^https?:\/\//.test(url) || /\.svg(\?|$)/i.test(url)) return null;
    url = url.split("?")[0].replace(/\/\d+px-/, "/960px-");
    const hero = { url, alt: String(label || data?.title || wikiTitle), source: "Wikipedia", hero: true, topicVerified: true };
    return isNonSceneImage(hero) ? null : hero;
  } catch { return null; }
}

function englishQuery(title) {
  const segments = String(title || "").match(/[A-Za-z][A-Za-z0-9:'’-]*(?:\s+[A-Za-z0-9][A-Za-z0-9:'’-]*)*/g) || [];
  const cleaned = segments.map((s) => s.trim()).filter((s) => s.length >= 3 && !/^(the|and|with|from|this|that)$/i.test(s));
  return cleaned.sort((a, b) => b.length - a.length)[0] || "";
}

function nameMatches(query, appName) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const q = norm(query), a = norm(appName);
  if (!q || !a) return false;
  if (q.includes(a) || a.includes(q)) return true;
  const qTokens = new Set(q.split(" ").filter((t) => t.length > 2));
  const aTokens = a.split(" ").filter((t) => t.length > 2);
  return aTokens.length > 0 && aTokens.filter((t) => qTokens.has(t)).length >= Math.ceil(aTokens.length / 2);
}

/* 제목 게임명으로 스팀 스토어에서 공식 헤더 이미지를 찾는다.
   이름이 실제로 맞는 게임만 쓴다. 첫 검색 결과를 무조건 붙이면
   다른 게임 사진이 대표 이미지가 된다. */
export async function fetchSteamHero(title, fetchFn = fetch) {
  const query = englishQuery(title);
  if (!query) return null;
  try {
    const data = await fetchJson(fetchFn,
      "https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(query) + "&l=koreana&cc=KR");
    const app = (data?.items || []).find((item) => item?.id && nameMatches(query, item?.name || ""));
    if (!app) return null;
    return steamHeaderImage(app.id, app.name + " 공식 키 아트");
  } catch { return null; }
}

/* 위키피디아 검색으로 주제 문서 대표 이미지를 찾는다. 검색 결과
   제목이 질의와 겹치는 문서만 쓴다. */
export async function fetchWikipediaSearchHero(title, fetchFn = fetch) {
  const query = englishQuery(title) || String(title || "").split(/[-:|]/)[0].trim();
  if (!query) return null;
  try {
    const params = new URLSearchParams({
      action: "query", format: "json", generator: "search",
      gsrsearch: query, gsrlimit: "5", prop: "pageimages",
      piprop: "thumbnail", pithumbsize: "800",
    });
    const data = await fetchJson(fetchFn, "https://en.wikipedia.org/w/api.php?" + params.toString());
    const pages = Object.values(data?.query?.pages || {})
      .sort((a, b) => (a.index || 99) - (b.index || 99));
    for (const page of pages) {
      const url = String(page?.thumbnail?.source || "").split("?")[0];
      if (!/^https?:\/\//.test(url) || /\.svg(\?|$)/i.test(url)) continue;
      if (!nameMatches(query, page?.title || "")) continue;
      const hero = { url, alt: page.title, source: "Wikipedia", hero: true, topicVerified: true };
      if (isNonSceneImage(hero)) continue;
      return hero;
    }
    return null;
  } catch { return null; }
}

/* 후보·기사 제목과 요약에서 대표 이미지 1장을 확보한다.
   알려진 주제는 결정적 매핑을 먼저 쓰고, 나머지는 스팀·위키
   검색 순서로 찾는다. 전부 실패하면 null이다. */
export async function findHeroImage(input, fetchFn = fetch) {
  const title = String(input?.title_ko || input?.title || "");
  const text = [title, input?.summary_ko, input?.summary, input?.topic].filter(Boolean).join(" ");
  const entity = heroEntityFor(text);
  if (entity?.steamAppId) {
    const steam = steamHeaderImage(entity.steamAppId, entity.steamAlt);
    if (steam) return steam;
  }
  if (entity?.wiki) {
    const wiki = await fetchWikipediaHero(entity.wiki, entity.label, fetchFn);
    if (wiki) return wiki;
  }
  const steam = await fetchSteamHero(title, fetchFn);
  if (steam) return steam;
  return fetchWikipediaSearchHero(title, fetchFn);
}
