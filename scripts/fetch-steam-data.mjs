#!/usr/bin/env node
// 스팀 긍정률·핫딜을 수집해 src/data/steam-live.json에 저장한다.
// API 실패 시 기존 JSON을 유지해 홈 위젯이 깨지지 않게 한다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { appendSnapshot, buildSnapshot } from '../src/utils/research-core.mjs';

const root = process.cwd();
const outPath = path.join(root, 'src/data/steam-live.json');
const existing = JSON.parse(await readFile(outPath, 'utf8').catch(() => '{"ratings":[],"deals":[]}'));
const fallback = JSON.parse(await readFile(path.join(root, 'src/data/hotdeals-fallback.json'), 'utf8').catch(() => '[]'));

async function getJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'MetaSpecBot/1.0 (+https://metaspecdaily.com)' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// 기사 프론트매터에서 appId/steamAppId + 게임명 수집
const games = new Map();
for (const file of (await readdir(path.join(root, 'src/content/posts'))).filter((f) => f.endsWith('.md'))) {
  const text = await readFile(path.join(root, 'src/content/posts', file), 'utf8');
  const appId = text.match(/^(?:steamAppId|appId):\s*(\d+)/m)?.[1];
  const title = text.match(/^gameTitle:\s*"?([^"\n]+)"?/m)?.[1]?.replace(/\s*\([^)]*\)\s*$/, '');
  if (appId && title && !games.has(appId)) games.set(appId, title);
}
for (const d of fallback) if (!games.has(String(d.steamAppID))) games.set(String(d.steamAppID), d.title);

const ratings = [];
const prevCcu = new Map((existing.ratings ?? []).map((r) => [String(r.steamAppID), r.ccu ?? null]));
async function fetchCcu(appId) {
  try {
    const data = await getJson(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`);
    const ccu = data.response?.player_count;
    if (typeof ccu !== 'number') return { ccu: prevCcu.get(appId) ?? null, ccuChangePercent: null };
    const prev = prevCcu.get(appId);
    const ccuChangePercent = prev ? Math.round(((ccu - prev) / prev) * 1000) / 10 : null;
    return { ccu, ccuChangePercent };
  } catch { return { ccu: prevCcu.get(appId) ?? null, ccuChangePercent: null }; }
}
for (const [appId, title] of games) {
  try {
    const data = await getJson(`https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?appid=${appId}&count=100`);
    const q = data.response?.query_summary;
    if (!q?.total_reviews || q.total_reviews < 500) continue; // 위젯 집계 기준: 리뷰 500개 이상
    const cutoff = Date.now() / 1000 - 30 * 24 * 3600;
    const recent = (data.response?.reviews ?? []).filter((r) => (r.timestamp_created ?? 0) >= cutoff);
    const recentPositive = recent.length >= 5 ? Math.round((recent.filter((r) => r.voted_up).length / recent.length) * 100) : null;
    const { ccu, ccuChangePercent } = await fetchCcu(appId);
    let aiDisclosure = null;
    try {
      const html = await fetch(`https://store.steampowered.com/app/${appId}/?l=english`, { headers: { 'user-agent': 'MetaSpecBot/1.0 (+https://metaspecdaily.com)' }, signal: AbortSignal.timeout(10000) }).then((r) => r.ok ? r.text() : '');
      if (/AI Generated Content Disclosure/i.test(html)) aiDisclosure = 'partial';
    } catch {}
    ratings.push({
      aiDisclosure,
      steamAppID: appId,
      ccu,
      ccuChangePercent,
      title,
      positivePercent: Math.round((q.total_positive / q.total_reviews) * 100),
      totalReviews: q.total_reviews,
      recentPositivePercent: recentPositive,
    });
  } catch (err) {
    console.warn(`긍정률 수집 실패 ${appId}: ${err.message}`);
  }
}
ratings.sort((a, b) => b.positivePercent - a.positivePercent || b.totalReviews - a.totalReviews);
// 서버 체감 레이더·동접 탭용 라이브 게임 동접도 함께 수집한다.
try {
  const liveGames = JSON.parse(await readFile(path.join(root, 'src/data/live-games.json'), 'utf8'));
  for (const g of liveGames) {
    if (!g.steamAppId || ratings.some((r) => r.steamAppID === String(g.steamAppId))) continue;
    const { ccu, ccuChangePercent } = await fetchCcu(String(g.steamAppId));
    if (ccu != null) ratings.push({ steamAppID: String(g.steamAppId), title: g.name, positivePercent: 0, totalReviews: 0, recentPositivePercent: null, ccu, ccuChangePercent });
  }
} catch (err) { console.warn(`라이브 게임 동접 수집 실패: ${err.message}`); }

let deals = [];
try {
  const data = await getJson('https://www.cheapshark.com/api/1.0/deals?storeID=1&onSale=1&steamRating=80&minimumReviewCount=500&sortBy=DealRating&pageSize=4');
  deals = (Array.isArray(data) ? data : []).slice(0, 4).map((d) => ({
    title: d.title,
    steamAppID: String(d.steamAppID),
    salePrice: Number(d.salePrice),
    savings: Number(d.savings),
    steamRatingPercent: d.steamRatingPercent,
    dealRating: Number(d.dealRating),
    thumb: d.thumb ?? null,
  })).filter((d) => d.steamAppID && d.steamAppID !== 'null');
} catch (err) {
  console.warn(`핫딜 수집 실패: ${err.message}`);
}

// 에픽게임즈 무료/할인 프로모션 (실패 시 기존 데이터 유지)
let epicFreebies = existing.epicFreebies ?? [];
try {
  const data = await getJson('https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=ko&country=KR&allowCountries=KR');
  const elements = data?.data?.Catalog?.searchStore?.elements ?? [];
  const now = Date.now();
  const collected = [];
  for (const el of elements) {
    const offers = [
      ...(el.promotions?.promotionalOffers ?? []).flatMap((g) => g.promotionalOffers ?? []),
    ];
    for (const offer of offers) {
      const endsAt = offer.endDate;
      if (!endsAt || new Date(endsAt).getTime() <= now) continue;
      const pct = offer.discountSetting?.discountPercentage ?? 0;
      const discountPrice = el.price?.totalPrice?.discountPrice;
      const isFree = pct >= 100 || discountPrice === 0;
      if (!isFree && pct < 50) continue;
      const slug = el.catalogNs?.mappings?.find((m) => m.pageType === 'productHome')?.pageSlug
        ?? el.offerMappings?.find((m) => m.pageType === 'productHome')?.pageSlug
        ?? el.productSlug;
      collected.push({
        title: el.title,
        platform: isFree ? '에픽게임즈' : `에픽게임즈 할인 ${pct}%`,
        endsAt: new Date(endsAt).toISOString(),
        url: slug ? `https://store.epicgames.com/ko/p/${slug}` : 'https://store.epicgames.com/ko/free-games',
      });
      break;
    }
  }
  const seenTitles = new Set();
  const unique = collected.filter((f) => { const k = f.title.toLowerCase(); if (seenTitles.has(k)) return false; seenTitles.add(k); return true; });
  // 수집 성공 시 현재 진행분만 남긴다. 만료된 기존 항목을 계속 들고 있지 않는다.
  epicFreebies = unique.slice(0, 4);
} catch (err) {
  console.warn(`에픽게임즈 프로모션 수집 실패: ${err.message}`);
  epicFreebies = epicFreebies.filter((f) => new Date(f.endsAt).getTime() > Date.now());
}

// 언어권 민심 비대칭: 스팀 상점 리뷰 API는 브라우저 CORS가 막히므로 수집 스크립트에서만 호출한다.
// 언어별 표본 30건 미만은 컴포넌트에서 표본 부족으로 처리하고, 실패한 언어/게임은 기존 캐시를 보존한다.
const regionalPath = path.join(root, 'src/data/steam-regional.json');
const regionalExisting = JSON.parse(await readFile(regionalPath, 'utf8').catch(() => '{"updatedAt":null,"games":{}}'));
const regionalGames = { ...(regionalExisting.games ?? {}) };
const REGIONAL_LANGS = ['korean', 'english', 'japanese', 'schinese'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let regionalUpdated = false;
let regionalRateLimited = false;
for (const [appId] of games) {
  if (regionalRateLimited) break; // 429를 받으면 이번 실행에서는 더 요청하지 않는다
  const entry = { ...(regionalGames[appId] ?? {}) };
  let changed = false;
  for (const lang of REGIONAL_LANGS) {
    try {
      const res = await fetch(`https://store.steampowered.com/appreviews/${appId}?json=1&language=${lang}&filter=all&num_per_page=0`, {
        headers: { 'user-agent': 'MetaSpecBot/1.0 (+https://metaspecdaily.com)', cookie: 'birthtime=0; mature_content=1; lastagecheckage=1-January-1990' },
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429) { regionalRateLimited = true; throw new Error('429 rate limited, 이번 실행 중단'); }
      if (!res.ok) throw new Error(`${res.status} appreviews ${appId} ${lang}`);
      const data = await res.json();
      const q = data.query_summary;
      if (data.success && q && typeof q.total_reviews === 'number') {
        entry[lang] = {
          totalPositive: q.total_positive ?? 0,
          totalNegative: q.total_negative ?? 0,
          totalReviews: q.total_reviews,
        };
        changed = true;
      }
    } catch (err) {
      console.warn(`언어권 리뷰 수집 실패 ${appId} ${lang}: ${err.message} (기존 캐시 유지)`);
    }
    await sleep(1200); // 스팀 요청 제한 회피용 지연
    if (regionalRateLimited) break;
  }
  if (changed) { regionalGames[appId] = entry; regionalUpdated = true; }
}
if (regionalUpdated) {
  const regionalNext = { updatedAt: new Date().toISOString(), games: regionalGames };
  const stripRegional = ({ updatedAt, ...rest }) => JSON.stringify(rest);
  if (stripRegional(regionalNext) !== stripRegional(regionalExisting)) {
    await writeFile(regionalPath, JSON.stringify(regionalNext, null, 2) + '\n');
    console.log(`steam-regional.json 갱신: ${Object.keys(regionalGames).length}개 게임 언어권 집계`);
  } else {
    console.log('언어권 집계 변경 없음 — steam-regional.json 유지');
  }
} else {
  console.log('언어권 수집 전건 실패 또는 변경 없음 — 기존 steam-regional.json 유지');
}

// 도전과제 전역 달성률: 브라우저 CORS가 막히므로 수집 스크립트에서만 호출한다.
// STEAM_API_KEY가 있을 때만 한글 도전과제명을 매칭하고, 없으면 내부 이름과 달성률만 캐시한다.
const achievements = { ...(existing.achievements ?? {}) };
for (const [appId] of games) {
  try {
    const data = await getJson(`https://api.steampowered.com/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${appId}`);
    const list = data.achievementpercentages?.achievements ?? [];
    if (!list.length) continue;
    let names = new Map();
    if (process.env.STEAM_API_KEY) {
      try {
        const schema = await getJson(`https://api.steampowered.com/ISteamUserStats/GetSchemaForGame/v2/?key=${process.env.STEAM_API_KEY}&appid=${appId}&l=korean`);
        for (const a of schema.game?.availableGameStats?.achievements ?? []) {
          if (!a.hidden) names.set(a.name, a.displayName || a.name);
        }
      } catch (err) { console.warn(`도전과제 이름 수집 실패 ${appId}: ${err.message}`); }
    }
    achievements[appId] = list
      .filter((a) => !names.size || names.has(a.name))
      .map((a) => ({ name: names.get(a.name) ?? a.name, percent: Math.round(a.percent * 10) / 10 }))
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 20);
  } catch (err) {
    console.warn(`도전과제 달성률 수집 실패 ${appId}: ${err.message}`);
  }
}

const next = {
  updatedAt: new Date().toISOString(),
  achievements,
  ratings: ratings.length ? ratings.slice(0, 10) : existing.ratings ?? [],
  deals: deals.length ? deals : existing.deals ?? [],
  epicFreebies,
};
const strip = ({ updatedAt, ...rest }) => JSON.stringify(rest);
if (strip(next) === strip(existing)) {
  console.log('변경 없음 — steam-live.json 유지');
} else {
  await writeFile(outPath, JSON.stringify(next, null, 2) + '\n');
  console.log(`steam-live.json 갱신: 긍정률 ${next.ratings.length}건, 핫딜 ${next.deals.length}건, 에픽 ${next.epicFreebies.length}건`);
}

// 자체 데이터 연구: 스냅샷을 시계열로 누적한다. 같은 값이면 추가하지 않고,
// 실패해도 기존 이력을 보존한다. 출처·방법론·한계는 research-core의 메타데이터가 함께 저장된다.
try {
  const historyPath = path.join(root, 'src/data/research/steam-history.json');
  const history = JSON.parse(await readFile(historyPath, 'utf8').catch(() => 'null'));
  const snapshot = buildSnapshot(next.ratings, next.updatedAt);
  const result = appendSnapshot(history, snapshot);
  if (result.added) {
    await mkdir(path.dirname(historyPath), { recursive: true });
    await writeFile(historyPath, JSON.stringify(result.history, null, 2) + '\n');
    console.log(`steam-history.json 누적: 스냅샷 ${result.history.snapshots.length}개`);
  } else {
    console.log('steam-history.json 변경 없음 — 스냅샷 추가 생략');
  }
} catch (err) {
  console.warn(`연구 시계열 누적 실패: ${err.message} (기존 이력 유지)`);
}

// 목표가 알림 대조: 핫딜이 목표 할인율에 닿은 등록 건은 로그로 남긴다.
// 실제 발송은 /api/price-alerts 등록 웹훅과 브라우저 배너(localStorage)가 담당한다.
for (const deal of next.deals ?? []) {
  if (Number(deal.savings) >= 50) console.log(`목표가 후보: ${deal.title} -${Math.round(deal.savings)}% (appId ${deal.steamAppID})`);
}
