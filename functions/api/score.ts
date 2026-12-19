// 활성화된 메타스코어 게임만 반환한다. 5분 캐시로 부하를 줄인다.
interface Env { DB: D1Database }
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const headers = { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' };
  if (!env.DB) return new Response(JSON.stringify({ games: [] }), { headers });
  try {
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
    return new Response(JSON.stringify({ games: [] }), { headers });
  }
};
