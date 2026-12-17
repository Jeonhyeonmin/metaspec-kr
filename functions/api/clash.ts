import { sameOrigin, forbidden } from './_origin';
// 실시간 2파전 밸런스 배틀 API: clash_id별 A/B 집계 (D1 DB, 테이블 자동 생성)
interface Env { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS clash_votes (id INTEGER PRIMARY KEY AUTOINCREMENT, clash_id TEXT NOT NULL, side TEXT NOT NULL CHECK (side IN ('A','B')), best_comment TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
}
async function bestComments(db: D1Database, clashId: string) {
  const out: Record<string, string> = {};
  for (const side of ['A', 'B']) {
    const row = await db.prepare("SELECT best_comment FROM clash_votes WHERE clash_id = ? AND side = ? AND best_comment IS NOT NULL AND TRIM(best_comment) <> '' ORDER BY id DESC LIMIT 1").bind(clashId, side).first<{ best_comment: string }>();
    if (row?.best_comment) out[side] = row.best_comment;
  }
  return out;
}
async function counts(db: D1Database, clashId: string) {
  const { results } = await db.prepare('SELECT side, COUNT(*) AS n FROM clash_votes WHERE clash_id = ? GROUP BY side').bind(clashId).all<{ side: string; n: number }>();
  const out = { A: 0, B: 0 };
  for (const r of results) if (r.side === 'A' || r.side === 'B') out[r.side] = r.n;
  return out;
}
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const clashId = (new URL(request.url).searchParams.get('id') ?? '').slice(0, 120);
  if (!clashId) return json({ error: 'id required' }, 400);
  if (!env.DB) return json({ counts: { A: 0, B: 0 }, fallback: true });
  await ensure(env.DB);
  return json({ counts: await counts(env.DB, clashId), bestComments: await bestComments(env.DB, clashId) });
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = await request.json().catch(() => null) as any;
  const clashId = String(body?.clashId ?? '').slice(0, 120);
  if (!clashId || !['A', 'B'].includes(body?.side)) return json({ error: 'invalid vote' }, 400);
  if (!env.DB) return json({ ok: true, fallback: true, counts: { A: 0, B: 0 } });
  await ensure(env.DB);
  if (['A', 'B'].includes(body?.prev) && body.prev !== body.side) {
    await env.DB.prepare('DELETE FROM clash_votes WHERE rowid = (SELECT rowid FROM clash_votes WHERE clash_id = ? AND side = ? LIMIT 1)').bind(clashId, body.prev).run();
  }
  if (body.prev !== body.side) {
    const comment = typeof body.bestComment === 'string' ? body.bestComment.slice(0, 200) : null;
    await env.DB.prepare('INSERT INTO clash_votes (clash_id, side, best_comment) VALUES (?, ?, ?)').bind(clashId, body.side, comment).run();
  }
  return json({ ok: true, counts: await counts(env.DB, clashId), bestComments: await bestComments(env.DB, clashId) });
};
