import { sameOrigin, forbidden } from './_origin';
import { voterHash, ensureVoterColumn, type VoterEnv } from './_voter';
// 실시간 2파전 밸런스 배틀 API: clash_id별 A/B 집계 (D1 DB, 테이블 자동 생성)
interface Env extends VoterEnv { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS clash_votes (id INTEGER PRIMARY KEY AUTOINCREMENT, clash_id TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('A','B')), best_comment TEXT, ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await ensureVoterColumn(db, 'clash_votes', ['clash_id']);
}
async function bestComments(db: D1Database, clashId: string) {
  const out: Record<string, string> = {};
  for (const side of ['A', 'B']) {
    const row = await db.prepare("SELECT best_comment FROM clash_votes WHERE clash_id = ? AND side = ? AND best_comment IS NOT NULL AND TRIM(best_comment) <> '' ORDER BY id DESC LIMIT 1").bind(clashId, side).first<{ best_comment: string }>();
    if (row?.best_comment) out[side] = row.best_comment;
  }
  return out;
}
async function clashState(db: D1Database, clashId: string, ipHash: string) {
  const { results } = await db.prepare('SELECT side, COUNT(*) AS n FROM clash_votes WHERE clash_id = ? GROUP BY side').bind(clashId).all<{ side: string; n: number }>();
  const counts = { A: 0, B: 0 };
  for (const r of results) if (r.side === 'A' || r.side === 'B') counts[r.side] = r.n;
  const mine = await db.prepare('SELECT side FROM clash_votes WHERE clash_id = ? AND ip_hash = ?').bind(clashId, ipHash).first<{ side: string }>();
  return { counts, mine: mine && (mine.side === 'A' || mine.side === 'B') ? mine.side : null, bestComments: await bestComments(db, clashId) };
}
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const clashId = (new URL(request.url).searchParams.get('id') ?? '').slice(0, 120);
  if (!clashId) return json({ error: 'id required' }, 400);
  if (!env.DB) return json({ counts: { A: 0, B: 0 }, mine: null, fallback: true });
  await ensure(env.DB);
  return json(await clashState(env.DB, clashId, await voterHash(request, env)));
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = await request.json().catch(() => null) as any;
  const clashId = String(body?.clashId ?? '').slice(0, 120);
  if (!clashId || !['A', 'B'].includes(body?.side)) return json({ error: 'invalid vote' }, 400);
  if (!env.DB) return json({ error: '투표 DB가 아직 연결되지 않았습니다.' }, 503);
  await ensure(env.DB);
  const ipHash = await voterHash(request, env);
  const comment = typeof body.bestComment === 'string' ? body.bestComment.slice(0, 200) : null;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM clash_votes WHERE clash_id = ? AND ip_hash = ?').bind(clashId, ipHash),
    env.DB.prepare('INSERT INTO clash_votes (clash_id, side, best_comment, ip_hash) VALUES (?, ?, ?, ?)').bind(clashId, body.side, comment, ipHash),
  ]);
  return json({ ok: true, ...(await clashState(env.DB, clashId, ipHash)) });
};
