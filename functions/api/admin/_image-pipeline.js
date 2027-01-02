/* 기사 이미지 수집, 태깅, 배치의 단일 원천.
   Steam 기사는 appdetails 스크린샷과 Steam 뉴스 공식 이미지
   경로(아래 parseSteamNewsImages)만 후보로 쓰고, 비Steam 기사는
   공식 플랫폼과 프레스킷 허용 목록만 쓴다. 임의 HTML img
   크롤링은 여기서도, 호출하는 쪽에서도 하지 않는다. Steam
   뉴스 이미지는 공지 본문(BBCode [img]·공식 CDN img)만 읽고,
   일반 웹페이지 img 태그는 수집하지 않는다. */
import { isTemplateCaption } from "./_checklist.js";

import { quotaCooldownModels, recordAiUsage } from "./_ai-usage.js";

export const SCENE_TYPES = ["key_art", "combat", "ui_system", "cutscene", "environment", "character", "irrelevant"];
/* 공식 출처 허용 목록. 플랫폼 스토어(스팀, 에픽, 플레이스테이션,
   엑스박스, 닌텐도, GOG), 퍼블리셔 공식 사이트, 공식 프레스킷
   배포처만 넣는다. 해외 웹진과 임의 CDN은 넣지 않는다.
   scripts/image_pipeline.py와 같은 목록을 유지한다. */
export const OFFICIAL_IMAGE_HOSTS = [
  "steamstatic.com", "steampowered.com", "playstation.com", "xbox.com",
  "nintendo.com", "nintendo.co.jp", "epicgames.com", "ea.com", "ubisoft.com",
  "square-enix.com", "square-enix-games.com", "bandainamcoent.com",
  "bandainamco.co.jp", "capcom.com", "capcom-games.com", "sega.com",
  "bethesda.net", "riotgames.com", "blizzard.com", "activision.com",
  "take2games.com", "rockstargames.com", "cdprojektred.com",
  "krafton.com", "nexon.com", "netmarble.com", "ncsoft.com",
  "smilegate.com", "pearlabyss.com", "shiftup.co.kr", "hoyoverse.com",
  "mihoyo.com", "gog.com", "gog-statics.com", "microsoft.com",
  "s-microsoft.com", "xboxlive.com", "gamespress.com", "2k.com",
  "warnerbrosgames.com", "focus-entmt.com", "paradoxinteractive.com",
  "koeitecmo.co.jp", "fromsoftware.jp", "atlus.com", "pokemon.com",
  "minecraft.net", "mojang.com", "sonyinteractiveentertainment.com",
  "playstation.net", "valvesoftware.com", "gearboxsoftware.com",
  "devolverdigital.com", "annapurnainteractive.com", "supergiantgames.com",
  "larian.com", "warhorse-studios.com", "hellogames.co.uk",
  "bungie.net", "unity.com", "unrealengine.com",
];
/* 공용 CDN은 호스트만으로 허용하지 않고 공식 자산 경로일 때만 허용한다.
   유튜브 공식 트레일러 썸네일, 앱스토어와 구글플레이 공식 스크린샷이 여기다. */
export const OFFICIAL_CDN_PATHS = [
  ["ytimg.com", /^\/vi\/[A-Za-z0-9_-]{6,}\//],
  ["mzstatic.com", /^\/image\/thumb\//],
  ["googleusercontent.com", /^\/play-lh\//],
];
const BLOCKED_TOKENS = new Set(["icon", "avatar", "badge", "ad", "ads", "logo", "sprite", "favicon"]);
const DECODABLE_FORMATS = new Set(["jpg", "jpeg", "png", "gif"]);

export function steamAppDetailsUrl(appId) {
  return `https://store.steampowered.com/api/appdetails?appids=${Number(appId)}&l=koreana&cc=KR`;
}

export function imageFormat(url) {
  try {
    const m = new URL(String(url)).pathname.toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : "";
  } catch { return ""; }
}

export function hostOfUrl(url) {
  try { return new URL(String(url)).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
}

export function isOfficialImageHost(url) {
  const host = hostOfUrl(url);
  if (OFFICIAL_IMAGE_HOSTS.some((h) => host === h || host.endsWith("." + h))) return true;
  let path = "";
  try { path = new URL(String(url)).pathname; } catch { return false; }
  return OFFICIAL_CDN_PATHS.some(([h, pattern]) => (host === h || host.endsWith("." + h)) && pattern.test(path));
}

/* 공식 스토어 썸네일 주소를 고해상도 원본 주소로 올린다. */
export function upgradeOfficialImageUrl(url) {
  try {
    const u = new URL(String(url));
    const host = u.hostname.toLowerCase();
    if (host.endsWith("nintendo.com")) {
      u.pathname = u.pathname.replace(/_image\d+w(?=\.(?:jpe?g|png)$)/i, "_image1600w");
    }
    if (host.endsWith("ytimg.com")) {
      u.pathname = u.pathname.replace(/\/(hqdefault|mqdefault|sddefault|default)\.jpg$/i, "/maxresdefault.jpg");
    }
    u.search = "";
    return u.href;
  } catch { return String(url || ""); }
}

export const STEAM_NEWS_IMAGE_KINDS = ["steam_news", "steam_news_hero"];
export function isSteamNewsImageUrl(url) {
  const host = hostOfUrl(url);
  if (!(host === "steamstatic.com" || host.endsWith(".steamstatic.com")
    || host === "steampowered.com" || host.endsWith(".steampowered.com"))) return false;
  try {
    const path = new URL(String(url)).pathname.toLowerCase();
    return /\/(clan|steam\/apps|store_item_assets|news)\//.test(path)
      || /\.(jpe?g|png|gif)$/.test(path);
  } catch { return false; }
}

/* Steam 뉴스 공지 이미지의 고해상도 원본 주소로 올린다.
   썸네일 크기 접미사와 축소 쿼리만 걷어내고 경로는 바꾸지 않는다. */
export function upgradeSteamImageUrl(url) {
  try {
    const u = new URL(String(url));
    u.pathname = u.pathname
      .replace(/\.\d{3,4}x\d{3,4}(?=\.\w+$)/, "")
      .replace(/_(small|medium|thumb\w*)(?=\.\w+$)/i, "")
      .replace(/capsule_231x87/i, "capsule_616x353")
      .replace(/capsule_184x69/i, "capsule_616x353");
    for (const key of ["w", "h", "width", "height", "imwidth", "impolicy"]) u.searchParams.delete(key);
    return u.href;
  } catch { return String(url || ""); }
}

/* Steam 뉴스 공식 이미지 허용 경로.
   입력은 Steam 뉴스 API contents(BBCode)나 공식 뉴스 페이지의
   공지 본문 HTML뿐이다. [img] 태그와 Steam CDN을 가리키는
   img src만 후보로 만들고, 첫 장을 공지 대표 이미지로 표시한다.
   다른 호스트 이미지는 버린다. */
export function parseSteamNewsImages(contents, appId = 0) {
  const text = String(contents || "");
  const urls = [];
  for (const m of text.matchAll(/\[img\](https?:\/\/[^\[\]\s]+)\[\/img\]/gi)) urls.push(m[1]);
  for (const m of text.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) urls.push(m[1]);
  const seen = new Set();
  const out = [];
  for (const raw of urls) {
    const url = upgradeSteamImageUrl(raw.replace(/&amp;/g, "&"));
    if (!isSteamNewsImageUrl(url) || hasBlockedImageToken(url)) continue;
    const key = normalizedCandidateKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      url,
      alt: "",
      source: "Steam 공식 뉴스",
      kind: out.length === 0 ? "steam_news_hero" : "steam_news",
      sourceKind: "steam",
      appId: Number(appId) || 0,
      order: out.length - 1,
      noticeHero: out.length === 0,
    });
  }
  return out;
}

export function isAllowedImageCandidate(cand) {
  if (!cand?.url) return false;
  const kind = String(cand.kind || cand.sourceKind || "");
  if (STEAM_NEWS_IMAGE_KINDS.includes(kind)) return isSteamNewsImageUrl(cand.url);
  // kind 표기만으로 임의 호스트를 허용하지 않는다. 이미지나
  // 출처 페이지 중 하나는 공식 허용 목록 호스트여야 한다.
  return isOfficialImageHost(cand.url) || isOfficialImageHost(cand.page_url || cand.pageUrl || "");
}

/* ad 같은 짧은 단어는 부분 문자열로 검사하면 shadow, download,
   해시 안의 ad까지 걸린다. 경로를 토큰으로 쪼개 정확히 일치할 때만 막는다.
   banner는 키아트일 수 있어 여기서 버리지 않고 VLM 판정에 맡긴다. */
export function urlPathTokens(url) {
  try {
    return new URL(String(url)).pathname.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  } catch { return []; }
}

export function hasBlockedImageToken(url) {
  return urlPathTokens(url).some((t) => BLOCKED_TOKENS.has(t));
}

export function dimensionsFromCandidate(cand) {
  const width = Number(cand?.width || 0);
  const height = Number(cand?.height || 0);
  if (width > 0) return { width, height: height || null };
  const url = String(cand?.url || "");
  const m = url.match(/\.(\d{3,4})x(\d{3,4})\./) || url.match(/[-_/](\d{3,4})x(\d{3,4})(?:[-_./]|$)/);
  if (m) return { width: Number(m[1]), height: Number(m[2]) };
  const nw = url.match(/_image(\d{3,4})w\./);
  if (nw) return { width: Number(nw[1]), height: null };
  if (url.includes("maxresdefault")) return { width: 1280, height: 720 };
  if (cand?.kind === "steam_header") return { width: 460, height: 215 };
  if (STEAM_NEWS_IMAGE_KINDS.includes(cand?.kind)) return { width: null, height: null };
  if (cand?.kind === "steam_screenshot") return { width: 1920, height: 1080 };
  return { width: null, height: null };
}

export function normalizedCandidateKey(url) {
  try {
    const u = new URL(String(url));
    const path = u.pathname.toLowerCase()
      .replace(/\.\d+x\d+(?=\.\w+$)/, "")
      .replace(/-\d{3,4}-\d{1,3}(?=\.(?:jpe?g|png|webp|avif)$)/, "")
      .replace(/_(small|medium|large|thumb\w*|capsule\w*|header\w*)(?=\.\w+$)/, "");
    return u.hostname.toLowerCase() + path;
  } catch { return String(url || "").toLowerCase(); }
}

/* 1차 필터. 가로 800px 미만, 차단 토큰, 하위 디코더가 못 여는
   AVIF와 WebP를 제외한다. header_image만 대표 이미지 최후 폴백으로
   남기되 본문과 카드 배경 후보에서는 제외한다. */
export function filterImageCandidates(candidates, { minWidth = 800 } = {}) {
  const kept = [];
  const rejected = [];
  const seen = new Set();
  for (const cand of candidates || []) {
    const url = upgradeOfficialImageUrl(String(cand?.url || ""));
    const reject = (reason) => rejected.push({ url, reason });
    if (!/^https?:\/\//.test(url)) { reject("invalid_url"); continue; }
    if (!isAllowedImageCandidate(cand)) { reject("not_official_source"); continue; }
    if (hasBlockedImageToken(url)) { reject("blocked_token"); continue; }
    const format = imageFormat(url);
    if (!DECODABLE_FORMATS.has(format)) { reject(`undecodable_format:${format || "unknown"}`); continue; }
    const dims = dimensionsFromCandidate({ ...cand, url });
    const isHeader = cand.kind === "steam_header";
    if (!isHeader && dims.width && dims.width < minWidth) { reject(`too_small:${dims.width}`); continue; }
    const key = normalizedCandidateKey(url);
    if (seen.has(key)) { reject("duplicate"); continue; }
    seen.add(key);
    kept.push({ ...cand, url, format, width: dims.width, height: dims.height, heroFallbackOnly: isHeader });
  }
  return { kept, rejected };
}


/* 공식 스토어 수집. 스팀 유무와 상관없이 같은 후보 풀에 넣는다.
   에픽게임즈 스토어, GOG, 닌텐도 공식 스토어에서 제목이 맞는
   게임의 공식 키아트와 스크린샷만 가져온다. 제목 대조를 통과하지
   못하면 버린다. 실패해도 빈 배열이라 발행 경로를 막지 않는다. */
function storeTitleMatches(query, name) {
  // 접두·부분 토큰 일치 금지(post_rules.py subject_title_matches와 동일).
  // 'Steam' 질의가 'Steam Prison' 이미지를 가져온 사건의 재발 방지다.
  const generic = new Set(["steam","valve","epic games","gog","nintendo","playstation","xbox"]);
  const edition = new Set(["deluxe","edition","ultimate","complete","gold","goty","definitive","enhanced","bundle","pack"]);
  const tokens = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const q = tokens(query), n = tokens(name);
  if (!q.length || !n.length || generic.has(q.join(" ")) || generic.has(n.join(" "))) return false;
  if (q.join(" ") === n.join(" ")) return true;
  if (n.slice(0, q.length).join(" ") === q.join(" ") && n.slice(q.length).every((t) => edition.has(t))) return true;
  if (q.slice(0, n.length).join(" ") === n.join(" ") && q.slice(n.length).every((t) => edition.has(t))) return true;
  return false;
}

export async function fetchOfficialStoreImages(title, fetchFn = fetch) {
  const query = String(title || "").trim();
  if (!query) return [];
  const out = [];
  const push = (url, source, kind = "official", subjectTitle = query) => {
    if (url) out.push({ url: upgradeOfficialImageUrl(url), alt: "", source, kind, sourceKind: "official", subjectTitle });
  };
  // GOG 공식 스토어 카탈로그
  try {
    const res = await fetchFn("https://catalog.gog.com/v1/catalog?limit=5&order=desc%3Ascore&productType=in%3Agame&query=like%3A" + encodeURIComponent(query), { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const data = await res.json();
      const product = (data?.products || []).find((p) => storeTitleMatches(query, p?.title));
      if (product) {
        for (const shot of (product.screenshots || []).slice(0, 6)) push(String(shot).replace("_{formatter}", ""), "GOG 공식 스토어", "official_screenshot", product.title || query);
        if (product.coverHorizontal) push(String(product.coverHorizontal).replace("_{formatter}", ""), "GOG 공식 스토어", "official", product.title || query);
      }
    }
  } catch { /* 폴백 실패는 무시한다 */ }
  // 닌텐도 공식 스토어 검색
  try {
    const tokens = query.replace(/[^A-Za-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 1);
    if (tokens.length) {
      const q = tokens.map((t) => "title:" + t).join(" AND ");
      const res = await fetchFn("https://search.nintendo-europe.com/en/select?" + new URLSearchParams({ q, fq: "type:GAME", rows: "5", wt: "json", fl: "title,url,image_url,image_url_h2x1_s" }), { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = await res.json();
        const doc = (data?.response?.docs || []).find((d) => storeTitleMatches(query, d?.title));
        if (doc) {
          push(doc.image_url_h2x1_s, "닌텐도 공식 스토어", "official", doc.title || query);
          push(doc.image_url, "닌텐도 공식 스토어", "official", doc.title || query);
        }
      }
    }
  } catch { /* 폴백 실패는 무시한다 */ }
  // 에픽게임즈 스토어 GraphQL
  try {
    const gql = "query searchStoreQuery($allowCountries:String,$category:String,$count:Int,$country:String!,$keywords:String,$locale:String,$sortBy:String,$sortDir:String){Catalog{searchStore(allowCountries:$allowCountries,category:$category,count:$count,country:$country,keywords:$keywords,locale:$locale,sortBy:$sortBy,sortDir:$sortDir){elements{title keyImages{type url}}}}}";
    const res = await fetchFn("https://store.epicgames.com/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: gql, variables: { allowCountries: "KR", category: "games/edition/base", count: 5, country: "KR", keywords: query, locale: "ko", sortBy: "relevancy", sortDir: "DESC" } }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = await res.json();
      const elements = data?.data?.Catalog?.searchStore?.elements || [];
      const product = elements.find((e) => storeTitleMatches(query, e?.title));
      if (product) {
        const wide = (product.keyImages || []).filter((k) => /wide|screenshot/i.test(k?.type || ""));
        for (const k of (wide.length ? wide : product.keyImages || []).slice(0, 6)) push(k?.url, "에픽게임즈 스토어 공식", "official", product.title || query);
      }
    }
  } catch { /* 폴백 실패는 무시한다 */ }
  return out;
}

export function parseSteamMedia(info, appId) {
  const id = Number(appId || info?.steam_appid || 0);
  const name = String(info?.name || "");
  const screenshots = (info?.screenshots || [])
    .filter((s) => s?.path_full)
    .map((s, i) => ({
      url: s.path_full,
      thumbnailUrl: s.path_thumbnail || "",
      alt: `${name} 공식 스크린샷 ${i + 1}`,
      source: "Steam 공식 스토어",
      kind: "steam_screenshot",
      sourceKind: "steam",
      appId: id,
      order: i,
    }));
  const header = info?.header_image ? [{
    url: info.header_image,
    alt: `${name} 공식 대표 이미지`,
    source: "Steam 공식 스토어",
    kind: "steam_header",
    sourceKind: "steam",
    appId: id,
    order: -1,
  }] : [];
  const movies = (info?.movies || []).map((m) => ({
    id: m?.id || null,
    name: String(m?.name || "공식 트레일러"),
    thumbnail: m?.thumbnail || "",
    mp4: m?.mp4?.max || m?.mp4?.["480"] || "",
    webm: m?.webm?.max || m?.webm?.["480"] || "",
    hls: m?.hls_h264 || "",
    highlight: Boolean(m?.highlight),
  })).filter((m) => m.mp4 || m.webm || m.hls);
  const trailer = movies.find((m) => m.highlight) || movies[0] || null;
  return {
    images: [...screenshots, ...header],
    screenshots,
    headerImage: header[0]?.url || "",
    trailer,
    movies,
    // 유튜브는 공식 채널 확인 전에는 채우지 않는다.
    youtubeTrailerUrl: "",
  };
}

/* 후보가 많을 때 처음 8장만 보면 같은 장면이 몰린다. 유사 해시가
   있으면 같은 묶음에서 하나만, 없으면 전체 순서에 고르게 퍼뜨려 고른다. */
export function selectVlmCandidates(candidates, limit = 8) {
  const pool = (candidates || []).filter((c) => !c.heroFallbackOnly);
  if (pool.length <= limit) return pool;
  const byHash = new Map();
  for (const cand of pool) {
    const hash = String(cand.perceptualHash || cand.phash || "");
    if (!hash) continue;
    if (!byHash.has(hash)) byHash.set(hash, cand);
  }
  const deduped = pool.filter((c) => {
    const hash = String(c.perceptualHash || c.phash || "");
    return !hash || byHash.get(hash) === c;
  });
  const source = deduped.length >= limit ? deduped : pool;
  /* 출처별로 번갈아 뽑아 스팀 스크린샷과 공식 프레스킷, 퍼블리셔
     이미지가 같은 풀에서 섞이게 한다. 한 출처 안에서는 순서
     전체에 걸쳐 고르게 뽑는다. */
  const groups = new Map();
  for (const cand of source) {
    const key = String(cand.source || cand.source_name || cand.kind || "");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(cand);
  }
  if (groups.size === 1) {
    const picked = [];
    const used = new Set();
    for (let i = 0; i < limit; i++) {
      const idx = Math.floor((i * source.length) / limit);
      let cand = source[idx];
      let step = 0;
      while (cand && used.has(normalizedCandidateKey(cand.url)) && step < source.length) {
        cand = source[(idx + ++step) % source.length];
      }
      if (!cand) break;
      used.add(normalizedCandidateKey(cand.url));
      picked.push(cand);
    }
    return picked;
  }
  const keys = [...groups.keys()];
  const quotas = new Map(keys.map((k) => [k, 0]));
  let turn = 0;
  while ([...quotas.values()].reduce((a, b) => a + b, 0) < limit && turn <= limit * keys.length + source.length) {
    const key = keys[turn % keys.length];
    if (quotas.get(key) < groups.get(key).length) quotas.set(key, quotas.get(key) + 1);
    turn += 1;
  }
  const perGroup = new Map();
  for (const key of keys) {
    const group = groups.get(key);
    const quota = quotas.get(key);
    if (quota >= group.length) perGroup.set(key, [...group]);
    else if (quota === 1) perGroup.set(key, [group[0]]);
    else perGroup.set(key, Array.from({ length: quota }, (_, i) => group[Math.round((i * (group.length - 1)) / (quota - 1))]));
  }
  const picked = [];
  while (picked.length < limit && [...perGroup.values()].some((g) => g.length)) {
    for (const key of keys) {
      const group = perGroup.get(key);
      if (group.length && picked.length < limit) picked.push(group.shift());
    }
  }
  return picked;
}

const clampScore = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : fallback;
};

export function normalizeVlmTag(raw, cand) {
  const scene = SCENE_TYPES.includes(raw?.scene_type) ? raw.scene_type : "irrelevant";
  const textOverlay = ["none", "low", "high"].includes(raw?.text_overlay) ? raw.text_overlay : "low";
  const suitability = raw?.suitability || {};
  const tag = {
    url: cand.url,
    scene_type: scene,
    caption_ko: String(raw?.caption_ko || "").trim().slice(0, 120),
    alt_ko: String(raw?.alt_ko || raw?.caption_ko || "").trim().slice(0, 120),
    quality_score: clampScore(raw?.quality_score),
    text_overlay: textOverlay,
    watermark: Boolean(raw?.watermark),
    focal_point: {
      x: Math.max(0, Math.min(1, Number(raw?.focal_point?.x ?? 0.5) || 0.5)),
      y: Math.max(0, Math.min(1, Number(raw?.focal_point?.y ?? 0.5) || 0.5)),
    },
    suitability: {
      article: clampScore(suitability.article, clampScore(raw?.quality_score)),
      hero: clampScore(suitability.hero),
      carousel: clampScore(suitability.carousel),
      reels: clampScore(suitability.reels),
    },
  };
  // UI 글자가 많으면 기사 본문에는 쓸 수 있어도 카드와 릴스 배경으로는 낮춘다.
  if (textOverlay === "high" || scene === "ui_system") {
    tag.suitability.carousel = Math.min(tag.suitability.carousel, 3);
    tag.suitability.reels = Math.min(tag.suitability.reels, 3);
  }
  if (tag.watermark) {
    tag.suitability.article = Math.min(tag.suitability.article, 2);
    tag.suitability.hero = Math.min(tag.suitability.hero, 2);
    tag.suitability.carousel = Math.min(tag.suitability.carousel, 2);
    tag.suitability.reels = Math.min(tag.suitability.reels, 2);
  }
  return { ...cand, ...tag, alt: tag.alt_ko || cand.alt || "", caption: tag.caption_ko };
}

/* 품질 6 이하와 irrelevant는 원칙적으로 제외하되, 전부 사라지면
   상대 순위 1장은 남긴다. 이미지가 0장이 되는 쪽이 더 나쁘다. */
export function applyQualityGate(tagged) {
  const usable = (tagged || []).filter((c) => c.scene_type !== "irrelevant" && !c.watermark);
  const passed = usable.filter((c) => c.quality_score > 6);
  if (passed.length) return passed;
  const ranked = [...usable].sort((a, b) =>
    (b.quality_score + b.suitability.article) - (a.quality_score + a.suitability.article));
  return ranked.slice(0, 1).map((c) => ({ ...c, qualityFallback: true }));
}

export function pickHeroImage(candidates, { excludeUrls = [] } = {}) {
  const excluded = new Set(excludeUrls.map(normalizedCandidateKey));
  const pool = (candidates || []).filter((c) => !excluded.has(normalizedCandidateKey(c.url)));
  const scored = pool.map((c) => ({
    c,
    score: (c.kind === "steam_news_hero" || c.noticeHero ? 60 : 0)
      + (c.kind === "steam_news" ? 40 : 0)
      + (c.scene_type === "key_art" ? 30 : 0)
      + (c.suitability?.hero || 0) * 3
      + (c.quality_score || 0)
      + ((c.width || 0) >= 1600 ? 10 : (c.width || 0) >= 1200 ? 5 : 0)
      - (c.heroFallbackOnly ? 100 : 0)
      - (c.text_overlay === "high" ? 8 : 0),
  })).sort((a, b) => b.score - a.score);
  return scored[0]?.c || null;
}

const SCENE_KEYWORDS = {
  combat: ["전투", "싸움", "공격", "보스", "행군", "군대", "병사", "전선", "습격", "방어", "combat", "battle", "boss"],
  ui_system: ["시스템", "연구", "전직", "편성", "성장", "관리", "건설", "배치", "자동화", "트리", "ui", "메뉴", "화면 구성"],
  cutscene: ["컷신", "연출", "이야기", "서사", "편지", "대화", "cutscene"],
  environment: ["지역", "왕국", "성", "마을", "던전", "탐험", "지도", "영토", "전초기지", "환경", "배경"],
  character: ["캐릭터", "종자", "검사", "궁수", "창병", "사제", "마법사", "주인공", "인물"],
  key_art: ["키아트", "표지", "대표", "출시", "공개"],
};

function tokensOf(text) {
  return [...new Set(String(text || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ")
    .split(/\s+/).filter((t) => t.length >= 2))];
}

export function sectionImageScore(sectionText, cand) {
  const section = String(sectionText || "").toLowerCase();
  const captionTokens = tokensOf(`${cand.caption_ko || ""} ${cand.alt_ko || ""} ${cand.alt || ""}`);
  let score = captionTokens.filter((t) => section.includes(t)).length * 2;
  if (!cand.scene_type && (cand.kind === "steam_screenshot" || cand.kind === "official")) score += 3;
  for (const kw of SCENE_KEYWORDS[cand.scene_type] || []) {
    if (section.includes(kw)) score += 3;
  }
  score += (cand.suitability?.article || cand.quality_score || 0) / 5;
  if (cand.scene_type === "irrelevant" || cand.watermark) score -= 100;
  return score;
}

export function parseSections(body) {
  const text = String(body || "");
  const parts = text.split(/\n(?=#{2,3}\s)/);
  const sections = [];
  for (const part of parts) {
    const m = part.match(/^#{2,3}\s+(.+)$/m);
    if (!m) continue;
    const heading = m[1].trim();
    if (/^(출처|원본 출처|참고 자료)$/.test(heading)) continue;
    sections.push({ heading, text: part });
  }
  return sections;
}

/* 섹션 순서대로 탐욕 배정하지 않는다. 전체 조합을 탐색해 총점이
   가장 높은 배정을 고르고, 같은 장면 종류가 연속되면 감점한다.
   임계값 미만인 섹션은 비워 둔다. */
export function assignImagesToSections(body, candidates, { threshold = 3, heroUrl = "" } = {}) {
  const sections = parseSections(body);
  const seen = new Set();
  const pool = (candidates || []).filter((c) => {
    if (!c?.url || c.heroFallbackOnly || c.scene_type === "irrelevant" || c.watermark) return false;
    const key = normalizedCandidateKey(c.url);
    if (key === normalizedCandidateKey(heroUrl || "") || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!pool.length) return [];
  const ranked = [...pool].sort((a, b) =>
    ((b.quality_score || 0) + (b.suitability?.article || 0))
    - ((a.quality_score || 0) + (a.suitability?.article || 0)));
  /* 근본 규칙(2027-01-02): 소제목이 없거나 섹션 점수가 임계값에
     못 미쳐도 통과 후보가 있으면 본문 이미지 1장은 배정한다.
     sectionIndex -1은 소제목 없는 본문의 문단 사이 삽입이다. */
  if (!sections.length) {
    return [{ sectionIndex: -1, heading: "", image: ranked[0], score: 0, fallback: true }];
  }
  const scores = sections.map((s) => pool.map((c) => sectionImageScore(`${s.heading}\n${s.text}`, c)));
  let best = { total: -Infinity, picks: [] };
  const search = (sectionIdx, used, picks, total, prevScene) => {
    if (sectionIdx >= sections.length) {
      if (total > best.total) best = { total, picks: [...picks] };
      return;
    }
    // 이 섹션을 비우는 선택지도 항상 둔다.
    search(sectionIdx + 1, used, picks, total, prevScene);
    for (let i = 0; i < pool.length; i++) {
      if (used.has(i)) continue;
      const raw = scores[sectionIdx][i];
      if (raw < threshold) continue;
      const diversityPenalty = prevScene && pool[i].scene_type === prevScene ? 4 : 0;
      used.add(i);
      picks.push({ sectionIndex: sectionIdx, heading: sections[sectionIdx].heading, image: pool[i], score: raw - diversityPenalty });
      search(sectionIdx + 1, used, picks, total + raw - diversityPenalty, pool[i].scene_type);
      picks.pop();
      used.delete(i);
    }
  };
  search(0, new Set(), [], 0, null);
  if (!best.picks.length) {
    return [{ sectionIndex: 0, heading: sections[0].heading, image: ranked[0], score: 0, fallback: true }];
  }
  return best.picks;
}

export function normalizeArticleStructure(body) {
  let text = String(body || "").trim();
  // H2가 하나도 없고 H3만 있으면 섹션 단계를 H2로 올린다.
  if (!/^##\s/m.test(text) && /^###\s/m.test(text)) {
    text = text.replace(/^###\s+/gm, "## ");
  }
  // 출처 줄이 본문 중간에 있으면 맨 끝으로 옮긴다.
  const lines = text.split("\n");
  const sourceLines = [];
  const kept = [];
  for (const line of lines) {
    if (/^\s*출처\s*[:：]/.test(line)) sourceLines.push(line.trim());
    else kept.push(line);
  }
  text = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (sourceLines.length && !/^##\s+(출처|원본 출처|참고 자료)\s*$/m.test(text)) {
    text += `\n\n${[...new Set(sourceLines)].join("\n")}`;
  }
  return text + "\n";
}

export function trailerEmbedMarkdown(trailer, youtubeTrailerUrl = "") {
  if (youtubeTrailerUrl) {
    const id = String(youtubeTrailerUrl).match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{6,})/)?.[1];
    if (id) {
      return `<div class="video-embed"><iframe src="https://www.youtube-nocookie.com/embed/${id}" title="공식 트레일러" loading="lazy" allowfullscreen></iframe></div>`;
    }
  }
  const src = trailer?.mp4 || trailer?.webm || trailer?.hls || "";
  if (!src) return "";
  const type = trailer.mp4 ? "video/mp4" : trailer.webm ? "video/webm" : "application/vnd.apple.mpegurl";
  return `<video controls preload="none" playsinline${trailer.thumbnail ? ` poster="${trailer.thumbnail}"` : ""}><source src="${src}" type="${type}"></video>`;
}

/* 트레일러는 마지막 섹션에 몰지 않는다. 소개 직후나 데모와 가격을
   말하는 섹션 뒤에 둔다. 이미 임베드가 있으면 중복 삽입하지 않는다. */
export function insertTrailerEmbed(body, trailer, youtubeTrailerUrl = "") {
  const embed = trailerEmbedMarkdown(trailer, youtubeTrailerUrl);
  if (!embed || /youtube-nocookie\.com\/embed|<video\b/.test(body)) return body;
  const blocks = String(body).split(/\n\s*\n/);
  let at = blocks.findIndex((b) => /^#{2,3}\s/.test(b.trim()));
  const demoIdx = blocks.findIndex((b) => /데모|트레일러|가격/.test(b) && !b.trim().startsWith("#"));
  if (demoIdx >= 0) at = demoIdx + 1;
  else if (at < 0) at = Math.min(1, blocks.length);
  blocks.splice(at, 0, embed);
  return blocks.join("\n\n");
}

export function validateImageGate({ body = "", coverImage = "", appId = 0 } = {}) {
  const blockers = [];
  const images = [...String(body).matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g)]
    .map((m) => ({ alt: m[1], url: m[2] }));
  const check = (url, label) => {
    if (!url) return;
    const format = imageFormat(url);
    if (!DECODABLE_FORMATS.has(format)) {
      blockers.push(`이미지: ${label} 형식이 하위 디코더와 호환되지 않습니다(${format || "unknown"}): ${url}`);
    }
    if (hasBlockedImageToken(url)) blockers.push(`이미지: ${label} 주소에 비장면 토큰이 있습니다: ${url}`);
    if (Number(appId) > 0 && /steamstatic\.com/.test(url) && /\/extras\//.test(url)) {
      blockers.push(`이미지: ${label}가 Steam 스크린샷이 아닌 extras 자산입니다: ${url}`);
    }
    if (!isOfficialImageHost(url)) {
      blockers.push(`이미지: ${label} 출처가 공식 허용 목록에 없습니다: ${url}`);
    }
  };
  /* 화면은 본문 첫 장을 대표로 올리고 본문 복사본을 지우므로
     본문 1장이면 화면에서 본문 이미지가 0장이 된다. */
  if (images.length < 2) {
    blockers.push(`이미지: 본문 이미지가 ${images.length}장입니다. 대표로 빠지는 첫 장을 빼고도 남도록 2장 이상 필요합니다.`);
  }
  check(coverImage, "대표 이미지");
  for (const img of images) check(img.url, "본문 이미지");
  // 주소에 박힌 해상도가 800px 미만인 본문 이미지는 저해상도다.
  // 대표 이미지는 header 폴백(460px)이 있어 616px 미만 명시
  // 해상도만 막고, 공지 대표·스크린샷이 있으면 그쪽을 우선한다.
  for (const img of images) {
    const dims = dimensionsFromCandidate({ url: img.url });
    if (dims.width && dims.width < 800) {
      blockers.push(`이미지: 본문 이미지가 저해상도입니다(${dims.width}px, 800px 이상 필요): ${img.url}`);
    }
    if (isTemplateCaption(img.alt)) {
      blockers.push(`이미지: 캡션·alt가 템플릿 문자열입니다. 실제 장면으로 바꾸거나 지우세요: ${img.alt}`);
    }
  }
  if (coverImage) {
    const dims = dimensionsFromCandidate({ url: coverImage });
    if (dims.width && dims.width < 616 && !/\/header\.jpg$/i.test(coverImage)) {
      blockers.push(`이미지: 대표 이미지가 저해상도입니다(${dims.width}px): ${coverImage}`);
    }
  }
  // 캡션 줄의 템플릿 문자열도 막는다.
  for (const line of String(body).split("\n")) {
    if (line.includes("이미지 출처") && isTemplateCaption(line)) {
      blockers.push(`이미지: 캡션이 템플릿 문자열입니다. 실제 장면으로 바꾸거나 캡션을 지우세요: ${line.trim()}`);
      break;
    }
  }
  if (coverImage && images.some((i) => normalizedCandidateKey(i.url) === normalizedCandidateKey(coverImage))) {
    blockers.push("이미지: 대표 이미지를 본문에서 재사용했습니다.");
  }
  const seen = new Set();
  for (const img of images) {
    const key = normalizedCandidateKey(img.url);
    if (seen.has(key)) blockers.push(`이미지: 본문 이미지가 중복됐습니다: ${img.url}`);
    seen.add(key);
  }
  return blockers;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

const VLM_PROMPT = `너는 게임 기사 이미지 검수자다. 첨부된 이미지들을 순서대로 보고 JSON 객체 하나만 반환하라.
형식: {"tags":[{"index":0,"scene_type":"key_art|combat|ui_system|cutscene|environment|character|irrelevant","caption_ko":"화면에 보이는 것만 한국어 한 문장","alt_ko":"화면에 보이는 것만 한국어 짧은 설명","quality_score":1,"text_overlay":"none|low|high","watermark":false,"focal_point":{"x":0.5,"y":0.5},"suitability":{"article":1,"hero":1,"carousel":1,"reels":1}}]}
규칙:
- caption_ko와 alt_ko는 화면에 실제로 보이는 것만 쓴다. 보이지 않는 고유명사, 시스템명, 지역명, 캐릭터명을 추측하지 않는다.
- 게임과 무관하거나 로고, 아이콘, 광고, 배너 글자만 있는 이미지는 irrelevant다.
- UI 글자와 메뉴가 화면을 많이 차지하면 text_overlay는 high이고 carousel과 reels 적합도는 낮게 준다.
- 워터마크나 다른 매체 로고가 보이면 watermark는 true다.
- quality_score와 suitability는 1부터 10까지 정수다.`;

/* VLM 태깅. 결과는 URL 해시로 D1에 캐시해 같은 이미지를 다시
   태깅하지 않는다. 실패하면 태그 없는 후보를 그대로 돌려주고
   호출자가 진단에 남긴다. */
export async function tagImagesWithGemini(env, candidates, { db = null, fetchFn = fetch } = {}) {
  const selected = selectVlmCandidates(candidates, 8);
  if (!selected.length) return { tagged: [], diagnostics: ["VLM 후보 0건"] };
  if (!env?.GEMINI_API_KEY) return { tagged: selected, diagnostics: ["GEMINI_API_KEY가 없어 VLM 태깅을 건너뜀"] };

  const hashes = await Promise.all(selected.map((c) => sha256Hex(normalizedCandidateKey(c.url))));
  const cached = new Map();
  if (db) {
    try {
      await db.prepare("CREATE TABLE IF NOT EXISTS image_vlm_cache (url_hash TEXT PRIMARY KEY, url TEXT NOT NULL, tags_json TEXT NOT NULL, model TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
      for (let i = 0; i < selected.length; i++) {
        const row = await db.prepare("SELECT tags_json FROM image_vlm_cache WHERE url_hash = ?").bind(hashes[i]).first().catch(() => null);
        if (row?.tags_json) {
          try { cached.set(i, JSON.parse(row.tags_json)); } catch { /* 캐시 손상은 무시 */ }
        }
      }
    } catch { /* 캐시 실패가 태깅을 막으면 안 된다 */ }
  }
  const missing = selected.map((c, i) => ({ c, i })).filter(({ i }) => !cached.has(i));
  const diagnostics = [];
  const fresh = new Map();
  if (missing.length) {
    const parts = [{ text: VLM_PROMPT }];
    const sent = [];
    for (const { c, i } of missing) {
      try {
        const res = await fetchFn(c.thumbnailUrl || c.url, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        const type = (res.headers.get("content-type") || "").split(";")[0].trim();
        if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(type)) continue;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!bytes.length || bytes.length > 2_000_000) continue;
        parts.push({ text: `이미지 index ${sent.length}` });
        parts.push({ inlineData: { mimeType: type, data: bytesToBase64(bytes) } });
        sent.push(i);
      } catch { /* 한 장 실패로 전체를 버리지 않는다 */ }
    }
    if (sent.length) {
      /* 이미지 태깅은 가벼운 작업이라 경량 모델로 고정하고,
         최근 429 모델은 다음 슬롯까지 쉰다. */
      const cooldown = await quotaCooldownModels(db);
      const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"].filter((m) => !cooldown.has(m));
      let lastError = "";
      for (const model of models) {
        try {
          const config = { responseMimeType: "application/json", maxOutputTokens: 4096 };
          config.thinkingConfig = { thinkingLevel: "LOW", includeThoughts: false };
          const res = await fetchFn(
            "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
            {
              method: "POST",
              headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
              signal: AbortSignal.timeout(60000),
              body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: config }),
            },
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            await recordAiUsage(db, { stage: "vlm_tagging", model, ok: false, httpStatus: res.status, usage: data?.usageMetadata, error: String(data?.error?.message || `HTTP ${res.status}`).slice(0, 300) });
            lastError = `${model} HTTP ${res.status}`; continue;
          }
          const text = data?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text || "").join("") || "";
          const parsed = JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
          for (const tag of parsed.tags || []) {
            const originalIndex = sent[Number(tag.index)];
            if (originalIndex === undefined) continue;
            fresh.set(originalIndex, tag);
            if (db) {
              await db.prepare("INSERT OR REPLACE INTO image_vlm_cache (url_hash, url, tags_json, model) VALUES (?, ?, ?, ?)")
                .bind(hashes[originalIndex], selected[originalIndex].url, JSON.stringify(tag), model).run().catch(() => null);
            }
          }
          await recordAiUsage(db, { stage: "vlm_tagging", model, ok: true, httpStatus: res.status, usage: data?.usageMetadata });
          diagnostics.push(`VLM 태깅 ${fresh.size}건, 캐시 ${cached.size}건, 모델 ${model}`);
          lastError = "";
          break;
        } catch (err) {
          await recordAiUsage(db, { stage: "vlm_tagging", model, ok: false, error: String(err?.message || err).slice(0, 300) });
          lastError = `${model}: ${String(err?.message || err).slice(0, 160)}`;
        }
      }
      if (lastError) diagnostics.push(`VLM 태깅 실패: ${lastError}`);
    } else {
      diagnostics.push("VLM에 보낼 이미지를 내려받지 못함");
    }
  } else {
    diagnostics.push(`VLM 캐시 ${cached.size}건 재사용`);
  }

  const tagged = selected.map((cand, i) => {
    const raw = fresh.get(i) || cached.get(i);
    return raw ? normalizeVlmTag(raw, cand) : cand;
  });
  return { tagged, diagnostics };
}
