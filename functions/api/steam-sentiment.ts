export async function onRequestGet({ request }: any) {
  const appId = new URL(request.url).searchParams.get('appId') ?? '';
  if (!/^\d+$/.test(appId)) return Response.json({ ok: false }, { status: 400 });
  const cache = (caches as any).default;
  const cacheKey = new Request(`https://metaspecdaily.com/api/steam-sentiment?appId=${appId}&v=2`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(`https://store.steampowered.com/appreviews/${appId}?json=1&filter=summary&language=all&purchase_type=all&num_per_page=0`, {
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 (compatible; MetaSpec/1.0; +https://metaspecdaily.com)',
      },
    });
    const data: any = await res.json();
    const summary = data?.query_summary;
    if (!summary?.total_reviews) return Response.json({ ok: false });
    const approval = Math.round((summary.total_positive / summary.total_reviews) * 100);
    const response = Response.json({ ok: true, approval, totalReviews: summary.total_reviews }, {
      headers: { 'cache-control': 'public, max-age=21600' },
    });
    await cache.put(cacheKey, response.clone());
    return response;
  } catch {
    return Response.json({ ok: false });
  }
}
