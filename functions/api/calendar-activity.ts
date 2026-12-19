// 캘린더 HOT 순위용 사이트 내 활동 집계. 실제 D1 집계만 반환하고 없는 테이블은 0으로 둔다.
// previous는 지난주 시점까지 쌓인 활동으로, 순위 변동(상승·하락·NEW) 비교에 쓴다.
// 공식 사이트 클릭과 게임 허브 진입은 키·날짜별 카운터 한 행으로만 저장해 가볍게 유지한다.
import { sameOrigin, forbidden } from './_origin';

interface Env { DB: D1Database }
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
const noStore = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|uptime/i;

type Games = Record<string, { posts: number; gallery: number; likes: number; comments: number }>;
const empty = () => ({ votes: {}, reactions: {}, comments: {}, views: {}, clicks: {}, games: {} as Games });

async function groupCount(db: D1Database, sql: string): Promise<Record<string, number>> {
  try {
    const { results } = await db.prepare(sql).all<{ k: string; n: number }>();
    return Object.fromEntries(results.filter((r) => r.k).map((r) => [r.k, r.n]));
  } catch { return {}; }
}

// 게시판·갤러리 posts 테이블이 생기면 게임별 글·좋아요·댓글을 함께 집계한다.
// previous=true면 지난주 시점 이전 글만 센다. 시간 열이 없으면 비교할 수 없어 현재값을 그대로 둔다.
async function gameCounts(db: D1Database, previous: boolean): Promise<Games> {
  const games: Games = {};
  try {
    const cols = await db.prepare(`PRAGMA table_info(posts)`).all<{ name: string }>();
    const names = new Set(cols.results.map((c) => c.name));
    if (!names.has('game_slug')) return games;
    const like = names.has('like_count') ? 'COALESCE(SUM(like_count),0)' : '0';
    const comment = names.has('comment_count') ? 'COALESCE(SUM(comment_count),0)' : '0';
    const gallery = names.has('type') ? `SUM(CASE WHEN type='gallery' THEN 1 ELSE 0 END)` : '0';
    const when = previous && names.has('created_at') ? ` AND created_at < datetime('now', '-7 day')` : '';
    const { results } = await db.prepare(
      `SELECT game_slug AS slug, COUNT(*) AS posts, ${gallery} AS gallery, ${like} AS likes, ${comment} AS comments FROM posts WHERE game_slug IS NOT NULL${when} GROUP BY game_slug`,
    ).all<any>();
    for (const r of results) games[r.slug] = { posts: r.posts ?? 0, gallery: r.gallery ?? 0, likes: r.likes ?? 0, comments: r.comments ?? 0 };
  } catch { /* posts 테이블 없음: 활동 0으로 정직하게 둔다 */ }
  return games;
}

async function activity(db: D1Database, previous: boolean) {
  // 지난주 순위 재구성: 투표·반응·댓글은 지난주 이전 누적, 조회는 그 시점 기준 최근 30일.
  const before = previous ? ` WHERE created_at < datetime('now', '-7 day')` : '';
  const viewsWhere = previous
    ? `WHERE day >= date('now', '-37 day') AND day < date('now', '-7 day')`
    : `WHERE day >= date('now', '-30 day')`;
  const [votes, reactions, comments, views, clicks, games] = await Promise.all([
    groupCount(db, `SELECT target AS k, COUNT(*) AS n FROM engage_votes${before} GROUP BY target`),
    groupCount(db, `SELECT slug AS k, COUNT(*) AS n FROM reactions${before} GROUP BY slug`),
    groupCount(db, `SELECT post_slug AS k, COUNT(*) AS n FROM comments${before} GROUP BY post_slug`),
    groupCount(db, `SELECT slug AS k, COUNT(*) AS n FROM page_views ${viewsWhere} GROUP BY slug`),
    // 공식 클릭·허브 진입도 조회와 같은 최근 30일 창만 합산해 전체 활동 계산을 가볍게 유지한다.
    groupCount(db, `SELECT key AS k, SUM(n) AS n FROM calendar_clicks ${viewsWhere} GROUP BY key`),
    gameCounts(db, previous),
  ]);
  return { votes, reactions, comments, views, clicks, games };
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) return json({ ...empty(), previous: empty() });
  const [current, previous] = await Promise.all([activity(env.DB, false), activity(env.DB, true)]);
  return json({ ...current, previous });
};

// 공식 클릭·허브 진입 기록: 개인 식별자 없이 키·한국 날짜별 횟수만 올린다.
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  if (BOT.test(request.headers.get('user-agent') ?? '')) return noStore({ ok: true, counted: false });
  const body = await request.json().catch(() => null) as any;
  const key = String(body?.key ?? '').trim().toLocaleLowerCase('ko-KR');
  if (!/^(official|hub):/.test(key) || key.length > 170 || /[\u0000-\u001f\u007f]/.test(key)) return noStore({ error: 'invalid key' }, 400);
  if (!env.DB) return noStore({ ok: true, counted: false });
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS calendar_clicks (
    key TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key, day))`).run();
  await env.DB.prepare(
    `INSERT INTO calendar_clicks (key, day, n) VALUES (?, ?, 1)
     ON CONFLICT(key, day) DO UPDATE SET n = n + 1`,
  ).bind(key, day).run();
  return noStore({ ok: true, counted: true });
};
