import { sameOrigin, forbidden } from './_origin';
// 실시간 서버 체감 레이더: 최근 30분 독자 신고 집계 (D1 DB, 테이블 자동 생성)
interface Env { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const GAMES = new Set(['pubg', 'lost-ark', 'poe2', 'wuthering-waves', 'valorant', 'cs2']);
const STATUSES = new Set(['ok', 'lag', 'down']);
async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS server_pulse (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok','lag','down')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_server_pulse_game_created ON server_pulse(game_id, created_at DESC)`).run();
}
async function countsFor(db: D1Database, gameId?: string) {
  const sql = `SELECT game_id, status, COUNT(*) AS n FROM server_pulse
    WHERE created_at >= datetime('now', '-30 minutes') ${gameId ? 'AND game_id = ?' : ''}
    GROUP BY game_id, status`;
  const stmt = gameId ? db.prepare(sql).bind(gameId) : db.prepare(sql);
  const { results } = await stmt.all<{ game_id: string; status: string; n: number }>();
  const games: Record<string, { ok: number; lag: number; down: number }> = {};
  for (const id of GAMES) games[id] = { ok: 0, lag: 0, down: 0 };
  for (const r of results) if (games[r.game_id] && STATUSES.has(r.status)) (games[r.game_id] as any)[r.status] = r.n;
  return games;
}
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  await ensure(env.DB);
  return json({ games: await countsFor(env.DB), windowMinutes: 30 });
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = (await request.json().catch(() => null)) as any;
  const gameId = String(body?.gameId ?? '');
  const status = String(body?.status ?? '');
  if (!GAMES.has(gameId) || !STATUSES.has(status)) return json({ error: 'invalid pulse report' }, 400);
  await ensure(env.DB);
  await env.DB.prepare('INSERT INTO server_pulse (game_id, status) VALUES (?, ?)').bind(gameId, status).run();
  const games = await countsFor(env.DB, gameId);
  return json({ ok: true, counts: games[gameId] });
};
