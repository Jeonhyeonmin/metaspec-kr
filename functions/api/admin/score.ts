import { authorize, fail, isResponse, json, readJson, serverError } from './_lib';

// 메타스펙 스코어 활성화: 관리자가 누른 게임만 그때 다중 출처를 수집한다.
// 주요 500개는 크롤러가 기본 활성화로 나눠 수집한다. 제목이 정확히
// 일치하는 실제 점수만 평균 내고, 확인되지 않은 출처는 빼둔다.
const TABLE = `CREATE TABLE IF NOT EXISTS metaspec_score_games (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, steam_app_id INTEGER, app_store_id INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1, scores_json TEXT NOT NULL DEFAULT '[]',
  score REAL, sample INTEGER NOT NULL DEFAULT 0,
  collected_at TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`;

const norm = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/[^0-9a-z가-힣]+/g, '');
const slugify = (v: unknown) => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

interface GameInput {
  slug: string; name: string; englishName: string; koreanName: string;
  steamAppId: number | null; appStoreId: number | null;
  bundleId: string; releaseDate: string;
}
const names = (g: GameInput) => [g.englishName, g.koreanName, g.name].filter(Boolean);
function exact(g: GameInput, candidate: unknown): boolean {
  const c = norm(candidate);
  const ns = names(g);
  const variants = new Set(ns.map(norm));
  if (ns.length >= 2) { variants.add(norm(ns[0] + ns[1])); variants.add(norm(ns[1] + ns[0])); }
  return Boolean(c) && variants.has(c);
}
async function fetchText(url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(9000),
      headers: { 'User-Agent': 'Mozilla/5.0 MetaSpec score collector', 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8', ...(init.headers ?? {}) } });
    return { status: res.status, text: await res.text() };
  } catch { return { status: 0, text: '' }; }
}
async function fetchJson(url: string): Promise<any> {
  const { status, text } = await fetchText(url);
  if (status !== 200) return null;
  try { return JSON.parse(text); } catch { return null; }
}
function aggregate(html: string): { rating: number; count: number } | null {
  const block = html.match(/"aggregateRating"\s*:\s*\{([\s\S]{0,600}?)\}/)?.[1] ?? '';
  const rating = block.match(/"ratingValue"\s*:\s*"?([0-9.]+)"?/);
  const count = block.match(/"(?:ratingCount|reviewCount)"\s*:\s*"?([0-9]+)"?/);
  return rating && count ? { rating: Number(rating[1]), count: Number(count[1]) } : null;
}
function pageTitle(html: string): string {
  const m = html.match(/<meta property="og:title" content="([^"]+)"/) ?? html.match(/<title[^>]*>([^<]+)<\/title>/);
  return (m?.[1] ?? '').replace(/\s*(?:[-|]\s*)?(Google Play 앱|Galaxy Store|OpenCritic|Reviews - OpenCritic|Reviews)\s*$/, '').trim();
}

type Source = { key: string; label: string; score: number; raw: string; sample: number };
const five = (key: string, label: string, rating: number, count: number): Source =>
  ({ key, label, score: rating * 20, raw: `${rating.toFixed(1)} / 5`, sample: count });

async function collectSteam(g: GameInput): Promise<Source | null> {
  if (!g.steamAppId) return null;
  const data = await fetchJson(`https://store.steampowered.com/appreviews/${g.steamAppId}?json=1&language=all&purchase_type=all&num_per_page=0`);
  const s = data?.query_summary;
  const total = (s?.total_positive ?? 0) + (s?.total_negative ?? 0);
  if (total < 100) return null;
  const rate = Math.round((s.total_positive / total) * 100);
  return { key: 'steam', label: '스팀', score: rate, raw: `긍정률 ${rate}%`, sample: total };
}

async function collectApple(g: GameInput): Promise<{ source: Source | null; bundleId: string }> {
  const apply = (row: any) => row?.averageUserRating > 0 && (row.userRatingCount ?? 0) >= 100
    ? { source: five('apple', '애플 앱스토어', row.averageUserRating, row.userRatingCount ?? 0), bundleId: row.bundleId ?? g.bundleId }
    : { source: null, bundleId: g.bundleId };
  if (g.appStoreId) {
    const data = await fetchJson(`https://itunes.apple.com/lookup?id=${g.appStoreId}&country=KR`);
    return apply(data?.results?.[0]);
  }
  for (const term of names(g)) {
    const q = new URLSearchParams({ term, country: 'KR', media: 'software', entity: 'software', limit: '10' });
    const data = await fetchJson(`https://itunes.apple.com/search?${q}`);
    for (const row of data?.results ?? []) {
      if (!['Games', '게임'].includes(row.primaryGenreName)) continue;
      if (exact(g, row.trackName)) return apply(row);
    }
  }
  return { source: null, bundleId: g.bundleId };
}

async function collectPackageStore(g: GameInput, store: 'google' | 'galaxy', bundleId: string): Promise<Source | null> {
  const candidates = [bundleId];
  if (store === 'galaxy' && bundleId && !bundleId.endsWith('.samsung')) candidates.push(`${bundleId}.samsung`);
  if (store === 'google' && bundleId.endsWith('.samsung')) candidates.push(bundleId.slice(0, -8));
  for (const pkg of [...new Set(candidates.filter(Boolean))]) {
    const url = store === 'galaxy'
      ? `https://galaxystore.samsung.com/detail/${encodeURIComponent(pkg)}?cntyCd=KOR`
      : `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&hl=ko&gl=KR`;
    const { status, text } = await fetchText(url);
    if (status !== 200) continue;
    const agg = aggregate(text);
    if (!agg || !exact(g, pageTitle(text)) || agg.rating <= 0 || agg.rating > 5 || agg.count < 10) continue;
    return five(store === 'galaxy' ? 'galaxy' : 'googlePlay',
      store === 'galaxy' ? '갤럭시 스토어' : '구글 플레이', agg.rating, agg.count);
  }
  return null;
}

async function collectEpic(g: GameInput): Promise<Source | null> {
  for (const slug of [...new Set([slugify(g.englishName), g.slug].filter(Boolean))]) {
    const data = await fetchJson(`https://store-content-ipv4.ak.epicgames.com/api/ko/content/products/${encodeURIComponent(slug)}`);
    if (!data?.namespace || !exact(g, data.productName)) continue;
    const query = 'query getProductRatingsPolls($namespace: String!, $locale: String) { RatingsPolls { getProduct(namespace: $namespace, locale: $locale) { averageRating pollResult { id total } } } }';
    const { status, text } = await fetchText('https://store.epicgames.com/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { namespace: data.namespace, locale: 'ko' } }),
    });
    if (status !== 200) return null;
    try {
      const product = JSON.parse(text)?.data?.RatingsPolls?.getProduct;
      const rating = product?.averageRating;
      if (!rating || rating <= 0 || rating > 5) return null;
      const totals = (product.pollResult ?? []).map((p: any) => Number(p.total) || 0);
      return five('epic', '에픽게임즈', rating, totals.length ? Math.max(...totals) : 0);
    } catch { return null; }
  }
  return null;
}

async function collectMetacritic(g: GameInput): Promise<Source | null> {
  const data = await fetchJson(`https://backend.metacritic.com/finder/metacritic/search/${encodeURIComponent(g.englishName || g.name)}/web?limit=30`);
  const items = (data?.data?.items ?? []).filter((i: any) =>
    i.typeId === 13 && exact(g, i.title) && i.criticScoreSummary?.score);
  if (!items.length) return null;
  const year = Number(String(g.releaseDate).slice(0, 4)) || 0;
  if (year) items.sort((a: any, b: any) => Math.abs((a.premiereYear ?? year) - year) - Math.abs((b.premiereYear ?? year) - year));
  else if (new Set(items.map((i: any) => i.criticScoreSummary.score)).size > 1) return null;
  const score = Number(items[0].criticScoreSummary.score);
  return { key: 'metacritic', label: '메타크리틱', score, raw: `${Math.round(score)} / 100`, sample: 0 };
}

async function collectOpencritic(g: GameInput): Promise<Source | null> {
  const candidates = [...new Set([slugify(g.englishName), g.slug].filter(Boolean))];
  const maps = await Promise.all([1, 2, 3, 4, 5].map(async (page) => {
    const { status, text } = await fetchText(`https://opencritic.com/sitemap_games_${page}.xml`);
    return status === 200 ? text : '';
  }));
  for (const slug of candidates) {
    const m = maps.join('\n').match(new RegExp(`opencritic\\.com/game/(\\d+)/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`));
    if (!m) continue;
    const { status, text } = await fetchText(`https://opencritic.com/game/${m[1]}/${slug}`);
    if (status !== 200) return null;
    const agg = aggregate(text);
    if (!agg || !exact(g, pageTitle(text)) || agg.rating <= 0 || agg.rating > 100 || agg.count < 5) return null;
    return { key: 'opencritic', label: '오픈크리틱', score: agg.rating, raw: `${Math.round(agg.rating)} / 100`, sample: agg.count };
  }
  return null;
}

async function collect(g: GameInput) {
  const apple = await collectApple(g);
  const found = await Promise.all([
    collectSteam(g), Promise.resolve(apple.source),
    collectPackageStore(g, 'google', apple.bundleId),
    collectPackageStore(g, 'galaxy', apple.bundleId),
    collectEpic(g), collectOpencritic(g), collectMetacritic(g),
  ]);
  const sources = found.filter(Boolean) as Source[];
  const score = sources.length ? sources.reduce((a, s) => a + s.score, 0) / sources.length : null;
  const sample = sources.reduce((a, s) => a + s.sample, 0);
  return { sources, score, sample };
}

export const onRequestGet = async (context: any) => {
  const auth = await authorize(context);
  if (isResponse(auth)) return auth;
  if (!context.env.DB) return fail(503, 'db_not_bound', 'DB 바인딩이 없습니다.');
  try {
    await context.env.DB.prepare(TABLE).run();
    const { results } = await context.env.DB.prepare(
      'SELECT slug, enabled, score, collected_at FROM metaspec_score_games').all();
    return json({ ok: true, games: results });
  } catch (e) { return serverError(e); }
};

export const onRequestPost = async (context: any) => {
  const auth = await authorize(context, { minRole: 'editor' });
  if (isResponse(auth)) return auth;
  if (!context.env.DB) return fail(503, 'db_not_bound', 'DB 바인딩이 없습니다.');
  const body = await readJson(context.request);
  const input: GameInput = {
    slug: String(body?.slug ?? '').trim().slice(0, 160),
    name: String(body?.name ?? '').trim().slice(0, 200),
    englishName: String(body?.englishName ?? '').trim().slice(0, 200),
    koreanName: String(body?.koreanName ?? '').trim().slice(0, 200),
    steamAppId: Number(body?.steamAppId) || null,
    appStoreId: Number(body?.appStoreId) || null,
    bundleId: String(body?.bundleId ?? '').trim().slice(0, 200),
    releaseDate: String(body?.releaseDate ?? '').trim().slice(0, 20),
  };
  if (!input.slug || !input.name) return fail(400, 'invalid_game', '게임 정보가 없습니다.');
  const enabled = body?.enabled === false ? 0 : 1;
  try {
    const db = context.env.DB;
    await db.prepare(TABLE).run();
    if (!enabled) {
      await db.prepare(`INSERT INTO metaspec_score_games (slug, name, enabled) VALUES (?, ?, 0)
        ON CONFLICT(slug) DO UPDATE SET enabled = 0, updated_at = datetime('now')`).bind(input.slug, input.name).run();
      return json({ ok: true, slug: input.slug, enabled: false });
    }
    const existing = await db.prepare(
      `SELECT score, collected_at FROM metaspec_score_games WHERE slug = ? AND collected_at > datetime('now', '-1 day')`).bind(input.slug).first();
    if (existing) {
      await db.prepare(`UPDATE metaspec_score_games SET enabled = 1, updated_at = datetime('now') WHERE slug = ?`).bind(input.slug).run();
      return json({ ok: true, slug: input.slug, enabled: true, score: existing.score, cached: true });
    }
    const { sources, score, sample } = await collect(input);
    await db.prepare(`INSERT INTO metaspec_score_games
        (slug, name, steam_app_id, app_store_id, enabled, scores_json, score, sample, collected_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, steam_app_id = excluded.steam_app_id,
        app_store_id = excluded.app_store_id, enabled = 1, scores_json = excluded.scores_json,
        score = excluded.score, sample = excluded.sample, collected_at = excluded.collected_at,
        updated_at = excluded.updated_at`)
      .bind(input.slug, input.name, input.steamAppId, input.appStoreId, JSON.stringify(sources), score, sample).run();
    return json({ ok: true, slug: input.slug, enabled: true, score, sources, sample });
  } catch (e) { return serverError(e); }
};
