/* 기사 출처(article_sources) 등록 공유 경로.
   article_sources.source_id는 NOT NULL인데, 직접 추가 후보는
   source_id가 비어 있어 INSERT OR IGNORE가 조용히 무시됐다.
   본문 출처 링크는 있는데 구조화 출처 목록이 비어 사실 점수와
   근거 점수가 함께 무너진 원인이다(아크 레이더스 id=43).
   이제 출처 URL마다 sources 행을 먼저 확보하고, 등록 실패를
   삼키지 않는다. 없는 신뢰도 점수는 만들지 않는다(null 유지). */

import { parseSteamMedia, steamAppDetailsUrl } from "./_image-pipeline.js";

const KNOWN_SOURCE_NAMES = {
  "prod.chosunbiz.com": "조선비즈",
  "chosunbiz.com": "조선비즈",
  "pinpointnews.co.kr": "핀포인트뉴스",
  "steamcharts.com": "SteamCharts",
  "store.steampowered.com": "Steam 공식 스토어",
  "steamcommunity.com": "Steam 커뮤니티",
};

export function sourceHost(url) {
  try { return new URL(url).host.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

export function sourceNameFor(url, provided) {
  const name = String(provided || "").trim();
  if (name) return name.slice(0, 100);
  const host = sourceHost(url);
  return KNOWN_SOURCE_NAMES[host] || host || "출처";
}

/* sources.canonical_url은 매체 단위 식별자다. 기사 URL 전체를
   넣으면 같은 매체가 기사마다 새 행으로 늘어나므로 origin으로
   맞춘다. 기존 피드 출처는 domain으로 먼저 찾는다. */
export async function ensureSourceId(db, { url, name } = {}) {
  const host = sourceHost(url);
  if (!host) return null;
  const origin = "https://" + host;
  const existing = await db.prepare(
    "SELECT id FROM sources WHERE canonical_url = ? OR domain = ? OR domain = ? ORDER BY id LIMIT 1",
  ).bind(origin, host, "www." + host).first().catch(() => null);
  if (existing?.id) return existing.id;
  const sourceName = sourceNameFor(url, name);
  const attempts = [
    ["INSERT OR IGNORE INTO sources (name, publisher, base_url, canonical_url, domain, feed_url, source_type, language, reliability_score, is_active) VALUES (?, ?, ?, ?, ?, NULL, 'website', 'ko', NULL, 1)",
      [sourceName, sourceName, origin, origin, host]],
    ["INSERT OR IGNORE INTO sources (name, publisher, base_url, canonical_url, source_type, language, reliability_score, is_active) VALUES (?, ?, ?, ?, 'website', 'ko', NULL, 1)",
      [sourceName, sourceName, origin, origin]],
  ];
  for (const [sql, binds] of attempts) {
    try {
      const inserted = await db.prepare(sql).bind(...binds).run();
      if (inserted?.meta?.last_row_id) return inserted.meta.last_row_id;
      const row = await db.prepare("SELECT id FROM sources WHERE canonical_url = ?").bind(origin).first().catch(() => null);
      if (row?.id) return row.id;
    } catch { /* domain/feed_url 열이 없는 옛 스키마면 다음 형태로 */ }
  }
  return null;
}

/* items: [{ url, title, source_name, source_id }]
   source_id가 있어도 URL 매체와 다르면(교차 출처에 후보 매체를
   붙이는 오류) URL 기준으로 다시 확보한다. */
export async function registerArticleSources(db, articleId, items, fallbackTitle = "") {
  let registered = 0;
  const seen = new Set();
  for (const item of items || []) {
    const url = typeof item === "string" ? item : item?.url;
    if (!/^https?:\/\//.test(url || "") || seen.has(url)) continue;
    seen.add(url);
    const sourceId = await ensureSourceId(db, { url, name: typeof item === "object" ? item.source_name : null });
    if (!sourceId) continue;
    const result = await db.prepare(
      "INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, 'supporting', ?, ?, ?)",
    ).bind(articleId, sourceId, url, url, (typeof item === "object" && item.title) || fallbackTitle || null).run();
    registered += Number(result?.meta?.changes || 0);
  }
  return registered;
}

/* 본문 출처 링크에서 구조화 출처를 복원한다.
   후보 연결이 끊겼거나(candidate_id 없음) 후보 교차 출처가 비어
   있으면 결정적 수리가 등록할 출처를 찾지 못해, 본문에 출처
   링크가 있어도 구조화 출처 0건으로 게이트가 반복 차단됐다
   (id=43 재실행). 이미지 링크와 내부 링크, 이미지 CDN은 제외하고
   본문이 실제로 인용한 외부 링크만 출처로 등록한다. */
const IMAGE_HOST_RE = /(^|\.)(cdn|images?|img|media|static|assets)\.|futurecdn\.net$|akamaihd\.net$|steamstatic\.com$/i;
export function bodySourceLinks(body) {
  const out = [];
  const seen = new Set();
  for (const match of String(body || "").matchAll(/(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = match[2].replace(/[.,;]+$/, "");
    const host = sourceHost(url);
    if (!host || host === "metaspecdaily.com" || host.endsWith(".metaspecdaily.com")) continue;
    if (IMAGE_HOST_RE.test(host) || /\.(?:jpe?g|png|webp|gif|svg)(?:\?|$)/i.test(url)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const label = String(match[1] || "").trim();
    out.push({ url, title: label && !/^(원본 출처|출처|참고 자료|링크|여기)\s*\d*$/.test(label) ? label : null, source_name: null });
    if (out.length >= 10) break;
  }
  return out;
}

/* 재료 출처 URL에 스팀 앱 ID가 박혀 있으면(steamcharts·스토어
   링크) 이름 검색 없이 그 앱의 실측을 가져온다. 한국어 제목
   "아크 레이더스"는 스팀 검색 결과명 "ARC Raiders"와 토큰이
   겹치지 않아 이름 대조에서 탈락했고, appId만 메타데이터에
   남아 긍정률·가격이 빈 채로 차단됐다.
   공식 뉴스 URL은 /news/app/{id}/view/... 형태라 /app/ 직행
   패턴만으로는 appId를 놓쳤다(후보 365 War Thunder: 제목이
   이벤트명이라 이름 검색도 실패해 이미지 후보 0장). */
export function steamAppIdsFromUrls(urls) {
  const ids = [];
  for (const url of urls || []) {
    const match = String(url || "").match(/(?:steamcharts\.com\/app|store\.steampowered\.com\/(?:app|news\/app)|steamcommunity\.com\/(?:app|news\/app))\/(\d+)/);
    if (match && !ids.includes(Number(match[1]))) ids.push(Number(match[1]));
  }
  return ids;
}

export async function fetchSteamDataByAppId(appId, fetchFn = fetch) {
  const id = Number(appId);
  if (!Number.isInteger(id) || id <= 0) return null;
  try {
    const detail = await fetchFn(steamAppDetailsUrl(id), { signal: AbortSignal.timeout(8000) });
    const detailData = await detail.json().catch(() => null);
    const info = detailData?.[id]?.data;
    if (!info) return null;
    const data = { game: info.name, appId: id, steamAppId: id };
    if (info.developers?.[0]) data.developer = info.developers[0];
    if (info.publishers?.[0]) data.publisher = info.publishers[0];
    if (info.is_free) data.priceKrw = 0;
    else if (info.price_overview?.final) data.priceKrw = Math.round(info.price_overview.final / 100);
    if (info.release_date?.date) data.releaseDate = info.release_date.date;
    if (info.supported_languages) data.koreanSupport = /한국어/.test(info.supported_languages) ? "한국어 지원" : "한국어 미지원";
    if (info.controller_support) data.gamepad = info.controller_support === "full" ? "게임패드 완전 지원" : "게임패드 부분 지원";
    if (info.drm_notice) data.drm = String(info.drm_notice).replace(/<[^>]+>/g, "").slice(0, 80);
    const media = parseSteamMedia(info, id);
    const images = media.images;
    if (media.trailer) data.trailer = media.trailer;
    if (media.youtubeTrailerUrl) data.youtubeTrailerUrl = media.youtubeTrailerUrl;
    try {
      const reviews = await fetchFn("https://store.steampowered.com/appreviews/" + id + "?json=1&language=all&purchase_type=all&num_per_page=0", { signal: AbortSignal.timeout(8000) });
      const reviewData = await reviews.json().catch(() => null);
      const summary = reviewData?.query_summary;
      if (summary?.total_reviews > 0) {
        const positive = Math.round((summary.total_positive / summary.total_reviews) * 100);
        data.steamPositiveRate = positive;
        data.steamReviewRadar = { overallPositive: positive, totalReviews: summary.total_reviews };
      }
    } catch { /* 리뷰 조회 실패는 가격·기본 정보까지 버리지 않는다 */ }
    return { data, images, trailer: media.trailer, youtubeTrailerUrl: media.youtubeTrailerUrl };
  } catch { return null; }
}
