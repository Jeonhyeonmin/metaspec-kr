// 스팀 전체 카탈로그 검색. 정적 허브가 없는 게임도 여기서 찾아 SSR 허브로 연결한다.
// 카탈로그가 비어 있으면(아직 적재 전) 빈 결과를 정직하게 돌려준다.
interface Env { DB: D1Database }
const normalize = (v: string) => v.toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const q = normalize(url.searchParams.get('q') ?? '');
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit') ?? 12) || 12));
  if (q.length < 2) return Response.json({ games: [], catalog: 0 });
  try {
    const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM steam_catalog').first<{ n: number }>();
    const { results } = await env.DB.prepare(
      `SELECT app_id, name, slug, name_ko FROM steam_catalog
       WHERE search_key LIKE ?1
       ORDER BY (search_key LIKE ?2) DESC, length(name) ASC LIMIT ?3`,
    ).bind(`%${q}%`, `${q}%`, limit).all();
    return Response.json({
      catalog: total?.n ?? 0,
      games: (results ?? []).map((r: any) => ({
        appId: r.app_id, name: r.name, nameKo: r.name_ko ?? null,
        slug: r.slug, url: `/games/${r.slug}/`,
      })),
    }, { headers: { 'cache-control': 'public, max-age=300' } });
  } catch {
    // 테이블 미적용 등: 검색 자체를 깨지 않는다.
    return Response.json({ games: [], catalog: 0 });
  }
};
