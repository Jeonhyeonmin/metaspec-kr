/* 조사 단계 웹 검색 취합.
   예전 재료 수집은 후보 기사와 교차 출처(최대 4곳)만 읽었다.
   인터뷰 기사 하나가 재료의 전부면 쓸 사실이 모자라 본문이
   1,495자에서 멈추고 분량 차단이 검수까지 따라왔다. 이제 주제를
   직접 검색해 공식 발표·개발사 자료·뉴스·인터넷 커뮤니티 글까지
   취합한다. 커뮤니티 글은 반응·여론 재료로 구분하고, 사실 주장은
   공식·교차 출처로 검증된 것만 쓴다(분류는 kind로 남긴다). */
import { extractText } from "./_draft-repair.js";

const COMMUNITY_HOSTS = [
  "reddit.com", "steamcommunity.com", "dcinside.com", "fmkorea.com",
  "ruliweb.com", "quasarzone.com", "inven.co.kr", "x.com", "twitter.com",
  "youtube.com", "youtu.be", "resetera.com", "neogaf.com", "4chan.org",
  "theqoo.net", "bobaedream.co.kr", "clien.net", "ppomppu.co.kr",
];
const OFFICIAL_HOSTS = [
  "steampowered.com", "steamstatic.com", "playstation.com", "xbox.com",
  "nintendo.com", "epicgames.com", "ea.com", "ubisoft.com", "bandainamcoent.com",
  "square-enix.com", "capcom.com", "sega.com", "konami.com", "nexon.com",
  "netmarble.com", "ncsoft.com", "krafton.com", "pearlabyss.com", "smilegate.com",
];
const REFERENCE_HOSTS = ["wikipedia.org", "fandom.com", "gamepedia.com", "wiki.gg"];

function hostOf(url) {
  try { return new URL(url).host.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}
function hostMatches(host, list) {
  return list.some((h) => host === h || host.endsWith("." + h));
}

/* 출처 종류 분류. 개발사 공식 사이트는 도메인 목록으로 다 못 잡으니
   주제 슬러그가 호스트에 들어 있으면 공식으로 본다(invinciblevs.com). */
export function classifySourceKind(url, topic = "") {
  const host = hostOf(url);
  if (!host) return "unknown";
  if (hostMatches(host, COMMUNITY_HOSTS)) return "community";
  if (hostMatches(host, OFFICIAL_HOSTS)) return "official";
  if (hostMatches(host, REFERENCE_HOSTS)) return "reference";
  const slug = String(topic || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (slug.length >= 5 && host.replace(/[^a-z0-9]/g, "").includes(slug)) return "official";
  return "news";
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/* Bing RSS 검색 결과 파싱. 키 없는 공개 검색 경로다. */
export function parseSearchRss(xml) {
  const items = [];
  for (const block of String(xml || "").split(/<item>/).slice(1)) {
    const title = decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const url = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    const snippet = decodeEntities((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1]);
    if (title && /^https?:\/\//.test(url)) items.push({ title, url, snippet });
  }
  return items;
}

/* 주제 토큰이 제목·요약에 실제로 들어 있는 결과만 남긴다.
   "Invincible VS" 검색에 드라마 Invincible가 섞이는 것을 거른다. */
export function isRelevantResult(result, topicTokens) {
  if (!topicTokens.length) return true;
  const hay = `${result.title} ${result.snippet}`.toLowerCase();
  const hits = topicTokens.filter((t) => hay.includes(t)).length;
  return hits >= Math.min(topicTokens.length, 2) || (topicTokens.length === 1 && hits === 1);
}

/* 검색 기준 이름. 수집 후보는 topic이 비어 있는 경우가 많고, 그때
   제목 문장 전체("Invincible VS developer isn't worried about...")
   를 검색어로 던지면 결과가 0건이 돼 재료가 후보 기사 1건(3,500자)
   에서 멈췄다(2026-12-25 라이브). topic이 없으면 제목 앞머리의
   고유명사 구간(대문자·숫자로 시작하는 라틴 토큰 연속)만 뽑는다. */
export function deriveSearchTopic(candidate) {
  const topic = String(candidate?.topic || "").trim();
  if (topic && topic.length <= 60) return topic;
  for (const raw of [candidate?.title, candidate?.title_ko]) {
    const title = String(raw || "").trim();
    if (!title) continue;
    const head = title.split(/[-:|·…]/)[0].trim();
    const words = head.split(/\s+/).filter(Boolean);
    const proper = [];
    for (const word of words) {
      const clean = word.replace(/[^A-Za-z0-9&'.-]/g, "");
      if (/^[A-Z0-9]/.test(clean) && /[A-Za-z0-9]/.test(clean)) { proper.push(clean); if (proper.length >= 4) break; }
      else break;
    }
    if (proper.length) return proper.join(" ");
    /* 한국어 제목이면 앞 두 어절까지만 검색 이름으로 쓴다. */
    const ko = words.filter((w) => /[가-힣]/.test(w)).slice(0, 2);
    if (ko.length) return ko.join(" ");
  }
  return topic;
}

export function topicTokensOf(candidate) {
  const raw = deriveSearchTopic(candidate);
  const tokens = raw.toLowerCase().replace(/[^a-z0-9가-힣 ]+/g, " ").split(/\s+/)
    .filter((t) => t.length >= 2 && !["the", "and", "for", "with", "game", "games"].includes(t));
  return [...new Set(tokens)].slice(0, 4);
}

/* 검색 쿼리 묶음: 일반·공식·커뮤니티·한국어·백과를 나눠 던진다. */
export function buildSearchQueries(candidate) {
  const title = String(candidate?.title || "").trim();
  const titleKo = String(candidate?.title_ko || "").trim();
  const base = deriveSearchTopic(candidate);
  const queries = [
    `${base} game`,
    `${base} official announcement developer`,
    `site:reddit.com ${base}`,
    `site:steamcommunity.com ${base}`,
    `${base} 커뮤니티 반응`,
    `site:en.wikipedia.org ${base}`,
  ];
  /* 제목 문장 전체를 쿼리로 던지면 결과가 0건이 된다. 한국어
     제목은 앞 어절만, 원제목은 검색 이름에 인터뷰·발표 맥락만 붙인다. */
  if (titleKo && /[가-힣]/.test(titleKo)) queries.push(`${base} ${titleKo.split(/\s+/).filter((w) => /[가-힣]/.test(w)).slice(0, 2).join(" ")}`.trim());
  if (title && title !== base) queries.push(`${base} interview announcement`);
  return [...new Set(queries.filter((q) => q && q.length > 3))].slice(0, 7);
}

const KIND_CAPS = { official: 3, news: 6, community: 4, reference: 2, unknown: 0 };

/* 검색 → 관련 결과 선별 → 본문 추출까지 한 번에.
   fetchImpl을 주입할 수 있어 테스트에서 네트워크 없이 검증한다.
   하위 요청 예산: 검색 7 + 페이지 최대 12 = 19건. 재료 단계는
   advance 요청 하나를 통째로 쓰므로 Cloudflare 한도(50) 안이다. */
export async function gatherWebMaterial(candidate, { fetchImpl = fetch, excludeUrls = [], officialOnly = false } = {}) {
  const tokens = topicTokensOf(candidate);
  const excluded = new Set(excludeUrls.map((u) => String(u).split("#")[0]));
  const queries = buildSearchQueries(candidate);
  const searchPages = await Promise.all(queries.map(async (q) => {
    try {
      const res = await fetchImpl("https://www.bing.com/search?format=rss&q=" + encodeURIComponent(q), {
        headers: { "user-agent": "Mozilla/5.0 (compatible; MetaSpecEditorialBot/1.0; +https://metaspecdaily.com)" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return [];
      return parseSearchRss(await res.text());
    } catch { return []; }
  }));
  const seen = new Set();
  const byKind = { official: [], news: [], community: [], reference: [] };
  for (const result of searchPages.flat()) {
    const cleanUrl = result.url.split("#")[0];
    if (seen.has(cleanUrl) || excluded.has(cleanUrl)) continue;
    if (!isRelevantResult(result, tokens)) continue;
    const kind = classifySourceKind(cleanUrl, deriveSearchTopic(candidate));
    if (!byKind[kind] || byKind[kind].length >= KIND_CAPS[kind]) continue;
    if (officialOnly && kind !== "official" && kind !== "reference") continue;
    seen.add(cleanUrl);
    byKind[kind].push({ ...result, url: cleanUrl, kind });
  }
  /* 커뮤니티는 레딧·스팀 커뮤니티 글을 유튜브보다 먼저 쓴다.
     영상 제목·설명만으로는 반응 재료를 얻을 수 없다. */
  byKind.community.sort((a, b) => {
    const rank = (u) => /reddit\.com|steamcommunity\.com|dcinside|fmkorea|ruliweb/.test(u) ? 0 : 1;
    return rank(a.url) - rank(b.url);
  });
  const picked = [...byKind.official, ...byKind.news, ...byKind.reference, ...byKind.community].slice(0, 12);
  const materials = await Promise.all(picked.map(async (result) => {
    let excerpt = "";
    try {
      const res = await fetchImpl(result.url, {
        headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) excerpt = extractText(await res.text()).slice(0, 3200);
    } catch { /* 본문 추출 실패 시 검색 요약으로 대체 */ }
    const snippetOnly = excerpt.length < 200;
    if (snippetOnly) excerpt = result.snippet.slice(0, 600);
    if (excerpt.length < 80) return null;
    return {
      url: result.url,
      host: hostOf(result.url),
      title: result.title,
      kind: result.kind,
      searched: true,
      snippet_only: snippetOnly || undefined,
      excerpt,
    };
  }));
  return materials.filter(Boolean);
}
