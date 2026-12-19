import { authorize, fail, isResponse, json, readJson, serverError } from './_lib';

// 메타스코어 활성화: 관리자가 누른 게임만 그때 수집한다. 주요 500개는
// 크롤러가 기본 활성화로 나눠 수집하므로 여기서 전체를 돌리지 않는다.
const TABLE = `CREATE TABLE IF NOT EXISTS metaspec_score_games (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, steam_app_id INTEGER, app_store_id INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1, scores_json TEXT NOT NULL DEFAULT '[]',
  score REAL, sample INTEGER NOT NULL DEFAULT 0,
  collected_at TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`;

async function collect(steamAppId: number | null, appStoreId: number | null) {
  const sources: any[] = [];
  let sample = 0;
  if (steamAppId) {
    try {
      const res = await fetch(`https://store.steampowered.com/appreviews/${steamAppId}?json=1&language=all&purchase_type=all&num_per_page=0`, { signal: AbortSignal.timeout(8000) });
      const data: any = res.ok ? await res.json() : null;
      const s = data?.query_summary;
      const total = (s?.total_positive ?? 0) + (s?.total_negative ?? 0);
      if (total >= 100) {
        const rate = Math.round((s.total_positive / total) * 100);
        sources.push({ key: 'steam', label: '스팀', score: rate, raw: `긍정률 ${rate}%` });
        sample += total;
      }
    } catch { /* 수집 실패 출처는 빼고 나머지만 평균 낸다 */ }
  }
  if (appStoreId) {
    try {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${appStoreId}&country=KR`, { signal: AbortSignal.timeout(8000) });
      const data: any = res.ok ? await res.json() : null;
      const row = data?.results?.[0];
      if (row?.averageUserRating > 0) {
        sources.push({ key: 'apple', label: '애플 앱스토어', score: row.averageUserRating * 20, raw: `${row.averageUserRating.toFixed(1)} / 5` });
        sample += row.userRatingCount ?? 0;
      }
    } catch { /* 위와 같음 */ }
  }
  const score = sources.length ? sources.reduce((a, s) => a + s.score, 0) / sources.length : null;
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
  const slug = String(body?.slug ?? '').trim().slice(0, 160);
  const name = String(body?.name ?? '').trim().slice(0, 200);
  if (!slug || !name) return fail(400, 'invalid_game', '게임 정보가 없습니다.');
  const steamAppId = Number(body?.steamAppId) || null;
  const appStoreId = Number(body?.appStoreId) || null;
  const enabled = body?.enabled === false ? 0 : 1;
  try {
    const db = context.env.DB;
    await db.prepare(TABLE).run();
    if (!enabled) {
      await db.prepare(`INSERT INTO metaspec_score_games (slug, name, enabled) VALUES (?, ?, 0)
        ON CONFLICT(slug) DO UPDATE SET enabled = 0, updated_at = datetime('now')`).bind(slug, name).run();
      return json({ ok: true, slug, enabled: false });
    }
    // 24시간 안에 수집했으면 다시 부르지 않는다.
    const existing = await db.prepare(
      `SELECT score, collected_at FROM metaspec_score_games WHERE slug = ? AND collected_at > datetime('now', '-1 day')`).bind(slug).first();
    if (existing) {
      await db.prepare(`UPDATE metaspec_score_games SET enabled = 1, updated_at = datetime('now') WHERE slug = ?`).bind(slug).run();
      return json({ ok: true, slug, enabled: true, score: existing.score, cached: true });
    }
    const { sources, score, sample } = await collect(steamAppId, appStoreId);
    await db.prepare(`INSERT INTO metaspec_score_games
        (slug, name, steam_app_id, app_store_id, enabled, scores_json, score, sample, collected_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, steam_app_id = excluded.steam_app_id,
        app_store_id = excluded.app_store_id, enabled = 1, scores_json = excluded.scores_json,
        score = excluded.score, sample = excluded.sample, collected_at = excluded.collected_at,
        updated_at = excluded.updated_at`)
      .bind(slug, name, steamAppId, appStoreId, JSON.stringify(sources), score, sample).run();
    return json({ ok: true, slug, enabled: true, score, sources, sample });
  } catch (e) { return serverError(e); }
};
