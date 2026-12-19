import { sameOrigin, forbidden } from './_origin';
import { voterHash, ensureVoterColumn, type VoterEnv } from './_voter';
// 무로그인 독자 참여 API: 투표·배심원·GPU 한줄평. D1(DB) 사용, 테이블은 자동 생성.
interface Env extends VoterEnv { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function ensure(db: D1Database) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS engage_votes (kind TEXT NOT NULL, target TEXT NOT NULL, choice INTEGER NOT NULL, ip_hash TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS engage_gpu (target TEXT NOT NULL, gpu TEXT NOT NULL, state TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
  ]);
  await ensureVoterColumn(db, 'engage_votes', ['kind', 'target']);
}
async function voteState(db: D1Database, kind: string, target: string, ipHash: string) {
  const { results } = await db.prepare('SELECT choice, COUNT(*) AS n FROM engage_votes WHERE kind = ? AND target = ? GROUP BY choice').bind(kind, target).all<{ choice: number; n: number }>();
  const counts = [0, 0];
  for (const r of results) if (r.choice === 0 || r.choice === 1) counts[r.choice] = r.n;
  const mine = await db.prepare('SELECT choice FROM engage_votes WHERE kind = ? AND target = ? AND ip_hash = ?').bind(kind, target, ipHash).first<{ choice: number }>();
  return { counts, mine: mine && (mine.choice === 0 || mine.choice === 1) ? mine.choice : null };
}
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind') ?? '';
  const target = (url.searchParams.get('target') ?? '').slice(0, 200);
  if (!target) return json({ error: 'target required' }, 400);
  await ensure(env.DB);
  if (kind === 'gpu') {
    const { results } = await env.DB.prepare('SELECT gpu, state, text FROM engage_gpu WHERE target = ? ORDER BY created_at DESC LIMIT 50').bind(target).all();
    return json({ items: results });
  }
  if (!['poll', 'jury'].includes(kind)) return json({ error: 'invalid kind' }, 400);
  return json(await voteState(env.DB, kind, target, await voterHash(request, env)));
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = await request.json().catch(() => null) as any;
  if (!body?.target) return json({ error: 'target required' }, 400);
  await ensure(env.DB);
  const target = String(body.target).slice(0, 200);
  if (body.kind === 'gpu') {
    const text = String(body.text ?? '').trim().slice(0, 100);
    if (!text) return json({ error: 'text required' }, 400);
    const gpu = ['RTX 3060','RTX 4060','RTX 4070+','라데온','스팀덱/UMPC','콘솔'].includes(body.gpu) ? body.gpu : null;
    const state = ['쾌적','보통','프레임 드랍'].includes(body.state) ? body.state : null;
    if (!gpu || !state) return json({ error: 'gpu/state 값을 확인하세요' }, 400);
    await env.DB.prepare('INSERT INTO engage_gpu (target, gpu, state, text) VALUES (?, ?, ?, ?)').bind(target, gpu, state, text).run();
    return json({ ok: true });
  }
  if (!['poll', 'jury'].includes(body.kind) || ![0, 1].includes(body.choice)) return json({ error: 'invalid vote' }, 400);
  const ipHash = await voterHash(request, env);
  // 같은 IP 해시는 한 표만 유지한다. 다시 눌러도 다른 독자의 표를 지우거나 늘리지 않는다.
  await env.DB.prepare('INSERT OR IGNORE INTO engage_votes (kind, target, choice, ip_hash) VALUES (?, ?, ?, ?)')
    .bind(body.kind, target, body.choice, ipHash).run();
  return json({ ok: true, ...(await voteState(env.DB, body.kind, target, ipHash)) });
};
