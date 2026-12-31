/* 조사 단계 웹 검색 취합.
   예전 재료 수집은 후보 기사와 교차 출처(최대 4곳)만 읽었다.
   인터뷰 기사 하나가 재료의 전부면 쓸 사실이 모자라 본문이
   1,495자에서 멈추고 분량 차단이 검수까지 따라왔다. 이제 주제를
   직접 검색해 공식 발표·개발사 자료·뉴스·인터넷 커뮤니티 글까지
   취합한다. 커뮤니티 글은 반응·여론 재료로 구분하고, 사실 주장은
   공식·교차 출처로 검증된 것만 쓴다(분류는 kind로 남긴다). */
import { extractText } from "./_draft-repair.js";
import { steamAppDetailsUrl } from "./_image-pipeline.js";
import { steamAppIdsFromUrls } from "./_article-sources.js";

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
/* 제목·요약 어디에든 있는 영어 고유명사 연속 구간(Harry Potter,
   Final Fantasy Resonance)을 찾는다. 한국어 topic만으로 검색하면
   영어 출처 주소·alt와 토큰이 겹치지 않아 이미지 후보가 전부
   탈락했다(id=55 HBO 해리 포터). 역할 단어에서 끊는다. */
/* 구간을 끊는 단어: 역할·일반 명사(부제)와 헤드라인 동사·전치사.
   예전에는 이 단어만 빼고 구간을 이어 붙인 뒤 가장 긴 구간을 골라,
   요약의 부제 구간("Philosopher's Stone Episodes")이 제목의 작품명
   ("HBO Harry Potter")을 이겨 핵심 토큰이 philosopher/stone/episodes가
   됐고 이미지 후보 112건이 전부 탈락했다(id=55). 작품명·브랜드가
   핵심이고 부제·일반 명사는 보조이므로, 구간은 이 단어에서 끊고
   길이가 아니라 등장 위치와 약어(HBO 같은 브랜드)를 우선한다. */
const SEQUENCE_BREAK = /^(Producer|Director|Developer|Designer|Writer|Creator|Studio|Team|Dev|CEO|President|Series|Seasons?|Episodes?|Chapters?|Parts?|Books?|Films?|Movies?|Official|Trailer|Interview|Announcement|Update|Release|Cast|Story|Will|Would|Can|Could|Has|Have|Had|Is|Are|Was|Were|Reveals?|Announces?|Confirms?|Explains?|Says|Said|Gets|Returns?|Launches|Drops|Shows|Brings|Takes|Makes|Goes|Comes|Adds|Sets|Aims|Plans|Wants|Needs|Talks|Discusses|Shares|Teases|Unveils|Introduces|Features|Includes|Offers|Avoids|Retells|Adapts|Across|With|From|Into|Over|After|Before|About|Against|Between|Through|During|Without|Within|Why|How|What|When|Where|Who|And|The|For|Eight|Seven|Six|Five|Four|Three|Two|One)$/i;
export function englishProperSequence(text) {
  const source = String(text || "");
  const segments = [...source.matchAll(/[A-Z][A-Za-z0-9:'’-]*(?:\s+(?:[A-Z][A-Za-z0-9:'’-]*|VS|II|III|IV|VI|\d+))+/g)];
  const candidates = [];
  for (const match of segments) {
    const words = [];
    for (const word of match[0].split(/\s+/)) {
      if (SEQUENCE_BREAK.test(word)) break;
      words.push(word);
      if (words.length >= 5) break;
    }
    if (words.length < 2) continue;
    const name = words.join(" ");
    if (name.length < 5) continue;
    /* 앞쪽 구간(제목 앞머리의 작품명)과 브랜드 약어를 우선하고,
       길이는 약하게만 반영한다. */
    const acronym = words.some((w) => /^[A-Z]{2,}$/.test(w)) ? 15 : 0;
    const score = 100 - match.index / 10 + acronym + Math.min(words.length, 4) * 5;
    candidates.push({ name, score, index: match.index });
  }
  candidates.sort((a, b) => b.score - a.score || a.index - b.index);
  return candidates[0]?.name || "";
}

/* 재료 본문에서 게임명 후보를 뽑는다. 제목에 게임명이 없는 낚시성
   후보("Hit Xbox, Steam Game Officially Being Delisted")는 제목·요약
   주제 추출이 엉뚱한 구간을 잡아 이미지 검색이 전부 0건이 됐고,
   정작 본문 재료에는 "New World: Aeternum"이 있었다(후보 370).
   이미지 0장일 때 이 후보들로 스팀을 다시 찾아 이미지를 확보한다. */
const GENERIC_NAME_WORDS = new Set(["steam", "xbox", "playstation", "nintendo", "windows", "image", "release", "date", "platforms", "delisted", "officially", "being", "game", "games", "amazon", "studios", "entertainment", "interactive", "digital", "store", "news", "update", "season", "the", "and", "for", "with"]);
export function extractGameNameCandidates(text, limit = 6) {
  const source = String(text || "");
  const counts = new Map();
  const add = (name, bonus) => {
    let clean = String(name || "").replace(/\s+/g, " ").trim();
    /* "New World: Aeternum Image: Amazon..."처럼 뒤 라벨이 붙으면
       라벨 단어를 떼고, "Delisted: Jan." 같은 날짜 라벨은 버린다. */
    clean = clean.replace(/\s+(Image|Release|Platforms|Delisted|Source|Credit)$/i, "");
    if (/^(Delisted|Release date|Platforms|Image|Source|Credit):/i.test(clean)) return;
    if (/:\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?$/i.test(clean)) return;
    if (clean.length < 5 || clean.length > 60) return;
    const words = clean.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
    if (!words.length || words.every((w) => GENERIC_NAME_WORDS.has(w))) return;
    const cur = counts.get(clean) || { name: clean, score: 0 };
    cur.score += 1 + bonus;
    counts.set(clean, cur);
  };
  for (const m of source.matchAll(/[A-Z][A-Za-z0-9'&.-]*(?:\s+[A-Z][A-Za-z0-9'&.-]*){0,3}:\s+[A-Z][A-Za-z0-9'&.-]*(?:\s+[A-Z][A-Za-z0-9'&.-]*){0,2}/g)) add(m[0], 3);
  for (const m of source.matchAll(/[A-Z][A-Za-z0-9'’-]*(?:\s+(?:[A-Z][A-Za-z0-9'’-]*|VS|II|III|IV|VI|\d+))+/g)) {
    const words = [];
    for (const word of m[0].split(/\s+/)) {
      if (SEQUENCE_BREAK.test(word)) break;
      words.push(word);
      if (words.length >= 4) break;
    }
    if (words.length >= 2) add(words.join(" "), 0);
  }
  return [...counts.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((c) => c.name);
}

export function deriveSearchTopic(candidate) {
  const topic = String(candidate?.topic || "").trim();
  if (topic && topic.length <= 60 && !/[가-힣]/.test(topic)) return topic;
  /* 한국어 topic이어도 원제목·요약에 영어 고유명사가 있으면 그쪽이
     검색·이미지 대조에 맞는다. 영어 구간이 없을 때만 한국어 topic. */
  /* 제목의 작품명을 요약의 부제 구간보다 먼저 본다. 한 덩어리로
     합치면 요약 속 긴 부제가 제목 작품명을 밀어낸다(id=55). */
  for (const field of [candidate?.title, candidate?.summary, topic]) {
    const english = englishProperSequence(field);
    if (english) return english;
  }
  if (topic && topic.length <= 60) return topic;
  for (const raw of [candidate?.title, candidate?.title_ko]) {
    const title = String(raw || "").trim();
    if (!title) continue;
    const head = title.split(/[-:|·…]/)[0].trim();
    const words = head.split(/\s+/).filter(Boolean);
    const proper = [];
    for (const word of words) {
      const clean = word.replace(/[^A-Za-z0-9&'.-]/g, "");
      /* "Final Fantasy Resonance Producer..."처럼 역할 단어가
         검색 이름에 붙으면 스팀·위키피디아 이름 대조가 깨져
         검색 재료가 2곳으로 줄었다(2026-12-25). 역할·직함
         단어에서 멈춘다. */
      if (/^(Producer|Director|Developer|Designer|Writer|Creator|Studio|Team|Dev|CEO|President)$/i.test(clean)) break;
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
    .filter((t) => t.length >= 2 && !["the", "and", "for", "with", "game", "games", "producer", "director", "developer", "designer", "writer", "creator", "studio", "team", "series", "season", "seasons", "episode", "episodes", "will", "would", "across"].includes(t));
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

/* 라이브(Cloudflare)에서는 Bing RSS가 봇 UA·데이터센터 IP 조합으로
   빈 응답·차단을 돌려줘 검색 재료가 0건이 되고, 후보 기사 1건
   3,500자에서 재료가 멈췄다(2026-12-25, 세 번 재시도 동일).
   로컬에서는 같은 코드로 9곳 16,880자가 모였다. 그래서 검색
   경로를 하나로 두지 않는다: Bing RSS(브라우저 UA) → 결과가
   모자라면 Bing HTML → 위키피디아 API → 스팀 공식 설명까지
   겹쳐 모으고, 엔진별 응답·결과 수를 진단으로 남긴다. */
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BOT_UA = "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)";

export function parseBingHtml(html) {
  const items = [];
  for (const block of String(html || "").split(/<li class="b_algo"/).slice(1)) {
    const link = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    let url = decodeEntities(link[1]);
    /* Bing 리다이렉트(ck/a?u=a1...)는 실제 주소로 푼다. */
    const encoded = url.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
    if (encoded) {
      try { url = atob(encoded[1].replace(/-/g, "+").replace(/_/g, "/")); } catch { /* 원본 유지 */ }
    }
    const snippet = decodeEntities((block.match(/<p[^>]*>([\s\S]*?)<\/p>/) || [])[1]);
    const title = decodeEntities(link[2]);
    if (title && /^https?:\/\//.test(url)) items.push({ title, url, snippet });
  }
  return items;
}

async function fetchText(fetchImpl, url, ua) {
  const res = await fetchImpl(url, {
    headers: { "user-agent": ua, "accept-language": "en-US,en;q=0.9,ko;q=0.8" },
    signal: AbortSignal.timeout(8000),
  });
  return { ok: !!res.ok, status: res.status || (res.ok ? 200 : 0), text: res.ok ? await res.text() : "", finalUrl: res.url || url };
}

/* 위키피디아 API 검색. 데이터센터 IP에서도 막히지 않는 공개 API라
   검색 엔진이 전부 막혀도 백과 재료는 확보된다. */
async function wikipediaResults(fetchImpl, candidate, diag) {
  const topic = deriveSearchTopic(candidate);
  const langs = /[가-힣]/.test(String(candidate?.title_ko || "")) ? ["en", "ko"] : ["en"];
  const out = [];
  for (const lang of langs) {
    const q = lang === "ko" ? String(candidate.title_ko).split(/\s+/).slice(0, 2).join(" ") : topic;
    try {
      const { ok, status, text } = await fetchText(fetchImpl,
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=5&srsearch=${encodeURIComponent(q)}&format=json`, BOT_UA);
      const data = ok ? JSON.parse(text) : null;
      const wikiTokens = topicTokensOf(candidate);
      const hits = (data?.query?.search || [])
        .filter((h) => lang !== "en" || !wikiTokens.length || wikiTokens.filter((t) => String(h.title).toLowerCase().includes(t)).length >= Math.min(wikiTokens.length, 2))
        .map((h) => ({
        title: h.title,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
        snippet: decodeEntities(h.snippet || ""),
      }));
      diag.push({ engine: `wikipedia-${lang}`, ok, status, items: hits.length });
      out.push(...hits);
    } catch (e) {
      diag.push({ engine: `wikipedia-${lang}`, ok: false, status: 0, items: 0, error: String(e?.message || e).slice(0, 80) });
    }
  }
  return out;
}

/* 스팀 공식 설명을 재료로 직접 확보한다. 검색 엔진이 막혀도
   공식 출처 재료가 후보 기사 외에 최소 한 곳은 생긴다. */
async function steamOfficialMaterial(fetchImpl, candidate, diag) {
  const topic = deriveSearchTopic(candidate);
  /* 후보 URL에 appId가 있으면 이름 검색 없이 그 앱을 쓴다.
     공식 뉴스 제목은 이벤트명이라 게임명 검색이 실패한다
     (후보 365 War Thunder). */
  const directAppId = steamAppIdsFromUrls([candidate?.url, candidate?.canonical_url])[0];
  if (!directAppId && !/[A-Za-z]/.test(topic)) return null;
  try {
    let app = directAppId ? { id: directAppId } : null;
    if (!app) {
      const search = await fetchText(fetchImpl,
        "https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(topic) + "&l=koreana&cc=KR", BOT_UA);
      const items = search.ok ? (JSON.parse(search.text)?.items || []) : [];
      const tokens = topicTokensOf(candidate);
      app = items.find((item) => {
        const name = String(item?.name || "").toLowerCase();
        return tokens.length && name.includes(tokens[0]) && tokens.filter((t) => name.includes(t)).length >= Math.min(tokens.length, 2);
      });
      diag.push({ engine: "steam-search", ok: search.ok, status: search.status, items: items.length });
    } else {
      diag.push({ engine: "steam-search", ok: true, status: 200, items: 1 });
    }
    if (!app?.id) return null;
    const detail = await fetchText(fetchImpl,
      steamAppDetailsUrl(app.id), BOT_UA);
    const info = detail.ok ? JSON.parse(detail.text)?.[app.id]?.data : null;
    diag.push({ engine: "steam-detail", ok: detail.ok, status: detail.status, items: info ? 1 : 0 });
    if (!info) return null;
    const excerpt = extractText(`<div>${info.detailed_description || info.about_the_game || info.short_description || ""}</div>`).slice(0, 3200);
    if (excerpt.length < 200) return null;
    return {
      url: `https://store.steampowered.com/app/${app.id}/`,
      host: "store.steampowered.com",
      title: `${info.name} - Steam 공식 스토어`,
      kind: "official",
      searched: true,
      excerpt,
    };
  } catch (e) {
    diag.push({ engine: "steam-search", ok: false, status: 0, items: 0, error: String(e?.message || e).slice(0, 80) });
    return null;
  }
}

export function summarizeSearchDiagnostics(diag = []) {
  if (!diag.length) return "검색 진단 없음";
  return diag.map((d) => `${d.engine} ${d.ok ? "응답" : "실패" + (d.status ? " " + d.status : "")} 결과 ${d.items}건`).join(", ");
}

/* 검색 → 관련 결과 선별 → 본문 추출까지 한 번에.
   fetchImpl을 주입할 수 있어 테스트에서 네트워크 없이 검증한다.
   하위 요청 예산: 검색 최대 15 + 페이지 최대 12 = 27건. 재료
   단계는 advance 요청 하나를 통째로 쓰므로 한도(50) 안이다.
   반환 배열에 diagnostics(엔진별 응답·결과 수)를 붙인다. */
export async function gatherWebMaterial(candidate, { fetchImpl = fetch, excludeUrls = [], officialOnly = false } = {}) {
  const tokens = topicTokensOf(candidate);
  const excluded = new Set(excludeUrls.map((u) => String(u).split("#")[0]));
  const queries = buildSearchQueries(candidate);
  const diag = [];
  const bingPages = await Promise.all(queries.map(async (q) => {
    try {
      const { ok, status, text } = await fetchText(fetchImpl,
        "https://www.bing.com/search?format=rss&q=" + encodeURIComponent(q), BROWSER_UA);
      const items = ok ? parseSearchRss(text) : [];
      diag.push({ engine: "bing-rss", ok, status, items: items.length });
      return items;
    } catch (e) {
      diag.push({ engine: "bing-rss", ok: false, status: 0, items: 0, error: String(e?.message || e).slice(0, 80) });
      return [];
    }
  }));
  let results = bingPages.flat();
  /* RSS가 막히거나 비면 HTML 검색으로 다시 던진다. */
  if (results.length < 5) {
    const htmlPages = await Promise.all(queries.slice(0, 4).map(async (q) => {
      try {
        const { ok, status, text } = await fetchText(fetchImpl,
          "https://www.bing.com/search?q=" + encodeURIComponent(q) + "&count=10", BROWSER_UA);
        const items = ok ? parseBingHtml(text) : [];
        diag.push({ engine: "bing-html", ok, status, items: items.length });
        return items;
      } catch (e) {
        diag.push({ engine: "bing-html", ok: false, status: 0, items: 0, error: String(e?.message || e).slice(0, 80) });
        return [];
      }
    }));
    results.push(...htmlPages.flat());
  }
  const [wiki, steam] = await Promise.all([
    wikipediaResults(fetchImpl, candidate, diag),
    steamOfficialMaterial(fetchImpl, candidate, diag),
  ]);
  results.push(...wiki);
  const seen = new Set();
  const byKind = { official: [], news: [], community: [], reference: [] };
  for (const result of results) {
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
    let finalUrl = result.url;
    let images = [];
    try {
      const res = await fetchText(fetchImpl, result.url, BOT_UA);
      if (res.ok) {
        excerpt = extractText(res.text).slice(0, 3200);
        /* 이미지 후보는 HTML img 크롤링으로 만들지 않는다.
           Steam API와 공식 허용 목록 경로만 쓴다. */
        images = [];
        /* 리다이렉트 최종 주소를 출처로 남긴다. */
        if (/^https?:\/\//.test(res.finalUrl) && !/bing\.com|google\.com/.test(hostOf(res.finalUrl))) finalUrl = res.finalUrl.split("#")[0];
      }
    } catch { /* 본문 추출 실패 시 검색 요약으로 대체 */ }
    const snippetOnly = excerpt.length < 200;
    if (snippetOnly) excerpt = result.snippet.slice(0, 600);
    if (excerpt.length < 80) return null;
    return {
      url: finalUrl,
      host: hostOf(finalUrl),
      title: result.title,
      kind: result.kind,
      searched: true,
      snippet_only: snippetOnly || undefined,
      excerpt,
      images,
    };
  }));
  const out = materials.filter(Boolean);
  const steamAppId = (steam?.url.match(/\/app\/(\d+)/) || [])[1];
  if (steam && !excluded.has(steam.url) && !out.some((m) => steamAppId && m.url.includes(`/app/${steamAppId}/`))) out.unshift(steam);
  out.diagnostics = diag;
  return out;
}
