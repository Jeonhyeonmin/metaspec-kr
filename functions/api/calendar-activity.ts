// 캘린더 HOT 순위용 사이트 내 활동 집계. 실제 D1 집계만 반환하고 없는 테이블은 0으로 둔다.
interface Env { DB: D1Database }
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });

async function groupCount(db: D1Database, sql: string): Promise<Record<string, number>> {
  try {
    const { results } = await db.prepare(sql).all<{ k: string; n: number }>();
    return Object.fromEntries(results.filter((r) => r.k).map((r) => [r.k, r.n]));
  } catch { return {}; }
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) return json({ votes: {}, reactions: {}, comments: {}, views: {}, games: {} });
  const [votes, reactions, comments, views] = await Promise.all([
    groupCount(env.DB, `SELECT target AS k, COUNT(*) AS n FROM engage_votes GROUP BY target`),
    groupCount(env.DB, `SELECT slug AS k, COUNT(*) AS n FROM reactions GROUP BY slug`),
    groupCount(env.DB, `SELECT post_slug AS k, COUNT(*) AS n FROM comments WHERE deleted_at IS NULL GROUP BY post_slug`),
    groupCount(env.DB, `SELECT slug AS k, COUNT(*) AS n FROM page_views WHERE day >= date('now', '-30 day') GROUP BY slug`),
  ]);
  // 게시판·갤러리 posts 테이블이 생기면 게임별 글·좋아요·댓글을 함께 집계한다.
  const games: Record<string, { posts: number; gallery: number; likes: number; comments: number }> = {};
  try {
    const cols = await env.DB.prepare(`PRAGMA table_info(posts)`).all<{ name: string }>();
    const names = new Set(cols.results.map((c) => c.name));
    if (names.has('game_slug')) {
      const like = names.has('like_count') ? 'COALESCE(SUM(like_count),0)' : '0';
      const comment = names.has('comment_count') ? 'COALESCE(SUM(comment_count),0)' : '0';
      const gallery = names.has('type') ? `SUM(CASE WHEN type='gallery' THEN 1 ELSE 0 END)` : '0';
      const { results } = await env.DB.prepare(
        `SELECT game_slug AS slug, COUNT(*) AS posts, ${gallery} AS gallery, ${like} AS likes, ${comment} AS comments FROM posts WHERE game_slug IS NOT NULL GROUP BY game_slug`,
      ).all<any>();
      for (const r of results) games[r.slug] = { posts: r.posts ?? 0, gallery: r.gallery ?? 0, likes: r.likes ?? 0, comments: r.comments ?? 0 };
    }
  } catch { /* posts 테이블 없음: 활동 0으로 정직하게 둔다 */ }
  return json({ votes, reactions, comments, views, games });
};
