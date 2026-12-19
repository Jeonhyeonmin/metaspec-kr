import { sameOrigin, forbidden } from './_origin';
import { voterHash, type VoterEnv } from './_voter';

// 조회수 수집: 인기 순위는 실제 수집이 쌓인 뒤에만 연다. 가짜 순위를 만들지 않는다.
// 같은 독자의 같은 날 재방문은 1회로 세고, 원본 IP는 저장하지 않는다(솔트 해시만).
interface Env extends VoterEnv { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/;

async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS page_views (
    slug TEXT NOT NULL, day TEXT NOT NULL, ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (slug, day, ip_hash))`).run();
}
const kstDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  if (BOT.test(request.headers.get('user-agent') ?? '')) return json({ ok: true, counted: false });
  const body = await request.json().catch(() => null) as any;
  const slug = String(body?.slug ?? '');
  if (!SLUG.test(slug)) return json({ error: 'invalid slug' }, 400);
  if (!env.DB) return json({ ok: true, counted: false });
  await ensure(env.DB);
  const res = await env.DB.prepare('INSERT OR IGNORE INTO page_views (slug, day, ip_hash) VALUES (?, ?, ?)')
    .bind(slug, kstDay(), await voterHash(request, env)).run();
  return json({ ok: true, counted: (res.meta?.changes ?? 0) > 0 });
};

/** 최근 7일 많이 읽은 기사. 표본이 적으면 빈 목록을 돌려 화면이 섹션을 숨긴다. */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) return json({ items: [], total: 0 });
  await ensure(env.DB);
  const since = new Date(Date.now() - 6 * 86400000);
  const sinceDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(since);
  const { results } = await env.DB.prepare(
    'SELECT slug, COUNT(*) AS views FROM page_views WHERE day >= ? GROUP BY slug ORDER BY views DESC, slug ASC LIMIT 5',
  ).bind(sinceDay).all<{ slug: string; views: number }>();
  const totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM page_views WHERE day >= ?').bind(sinceDay).first<{ n: number }>();
  return json({ items: results, total: totalRow?.n ?? 0, since: sinceDay });
};
