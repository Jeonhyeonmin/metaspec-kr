// 활성화된 메타스코어 게임만 반환한다. slug 조회는 허브 표시 동기화용이다.
interface Env { DB: D1Database }
export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const slug = new URL(request.url).searchParams.get('slug');
  const headers = { 'content-type': 'application/json', 'cache-control': slug ? 'public, max-age=60' : 'public, max-age=300' };
  const empty = slug ? { registered: false, enabled: false, score: null } : { games: [] };
  if (!env.DB) return new Response(JSON.stringify(empty), { headers });
  try {
    if (slug) {
      const row = await env.DB.prepare(
        `SELECT slug, name, enabled, scores_json, score, sample, collected_at
         FROM metaspec_score_games WHERE slug = ?`).bind(slug).first<any>();
      if (!row) return new Response(JSON.stringify(empty), { headers });
      return new Response(JSON.stringify({
        registered: true, enabled: Boolean(row.enabled), slug: row.slug, name: row.name,
        score: row.score, sample: row.sample,
        sources: JSON.parse(row.scores_json || '[]'), collectedAt: row.collected_at,
      }), { headers });
    }
    const { results } = await env.DB.prepare(
      `SELECT slug, name, scores_json, score, sample, collected_at
       FROM metaspec_score_games WHERE enabled = 1 AND score IS NOT NULL
       ORDER BY score DESC LIMIT 100`).all<any>();
    const games = results.map((r) => ({
      slug: r.slug, name: r.name, score: r.score, sample: r.sample,
      sources: JSON.parse(r.scores_json || '[]'), collectedAt: r.collected_at,
    }));
    return new Response(JSON.stringify({ games }), { headers });
  } catch {
    return new Response(JSON.stringify(empty), { headers });
  }
};
