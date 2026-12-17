import { sameOrigin, forbidden } from './_origin';
// 무로그인 1클릭 쟁점 반응 API: 기사 슬러그별 3지선다 집계 (D1 DB, 테이블 자동 생성)
interface Env { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS reactions (slug TEXT NOT NULL, choice INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
}
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  await ensure(env.DB);
  const slugs = (url.searchParams.get('slugs') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 60);
  if (slugs.length) {
    const ph = slugs.map(() => '?').join(',');
    const votes = await env.DB.prepare(`SELECT slug, COUNT(*) AS n FROM reactions WHERE slug IN (${ph}) GROUP BY slug`).bind(...slugs).all<{ slug: string; n: number }>();
    let comments: { slug: string; n: number }[] = [];
    try {
      const r = await env.DB.prepare(`SELECT post_slug AS slug, COUNT(*) AS n FROM comments WHERE post_slug IN (${ph}) GROUP BY post_slug`).bind(...slugs).all<{ slug: string; n: number }>();
      comments = r.results;
    } catch { /* 댓글 테이블 없으면 0 */ }
    const out: Record<string, { votes: number; comments: number }> = {};
    for (const s of slugs) out[s] = { votes: 0, comments: 0 };
    for (const r of votes.results) out[r.slug].votes = r.n;
    for (const r of comments) if (out[r.slug]) out[r.slug].comments = r.n;
    return json({ totals: out });
  }
  const slug = (url.searchParams.get('slug') ?? '').slice(0, 200);
  if (!slug) return json({ error: 'slug required' }, 400);
  const { results } = await env.DB.prepare('SELECT choice, COUNT(*) AS n FROM reactions WHERE slug = ? GROUP BY choice').bind(slug).all<{ choice: number; n: number }>();
  const counts = [0, 0, 0];
  for (const r of results) if (r.choice >= 0 && r.choice <= 2) counts[r.choice] = r.n;
  return json({ counts });
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = await request.json().catch(() => null) as any;
  const slug = String(body?.slug ?? '').slice(0, 200);
  if (!slug || ![0, 1, 2].includes(body?.choice)) return json({ error: 'invalid reaction' }, 400);
  await ensure(env.DB);
  if ([0, 1, 2].includes(body?.prev) && body.prev !== body.choice) {
    await env.DB.prepare('DELETE FROM reactions WHERE rowid = (SELECT rowid FROM reactions WHERE slug = ? AND choice = ? LIMIT 1)').bind(slug, body.prev).run();
  }
  if (body.prev !== body.choice) {
    await env.DB.prepare('INSERT INTO reactions (slug, choice) VALUES (?, ?)').bind(slug, body.choice).run();
  }
  const { results } = await env.DB.prepare('SELECT choice, COUNT(*) AS n FROM reactions WHERE slug = ? GROUP BY choice').bind(slug).all<{ choice: number; n: number }>();
  const counts = [0, 0, 0];
  for (const r of results) if (r.choice >= 0 && r.choice <= 2) counts[r.choice] = r.n;
  return json({ ok: true, counts });
};
