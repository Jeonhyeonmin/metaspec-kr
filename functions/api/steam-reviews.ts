export async function onRequestGet({ request }: any) {
  const appid = new URL(request.url).searchParams.get('appid') ?? '';
  if (!/^\d+$/.test(appid)) return Response.json({ ok: false }, { status: 400 });
  const cache = (caches as any).default;
  const cacheKey = new Request(`https://metaspecdaily.com/api/steam-reviews?appid=${appid}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try {
    const base = `https://store.steampowered.com/appreviews/${appid}?json=1&language=all&purchase_type=all`;
    const [allRes, recentRes] = await Promise.all([
      fetch(`${base}&num_per_page=100&filter=all`, { signal: AbortSignal.timeout(6000) }),
      fetch(`${base}&num_per_page=100&filter=recent&day_range=30`, { signal: AbortSignal.timeout(6000) }),
    ]);
    const all: any = await allRes.json();
    const recent: any = await recentRes.json();
    const pct = (s: any) => s?.total_reviews ? Math.round((s.total_positive / s.total_reviews) * 100) : null;
    const overallPositive = pct(all?.query_summary);
    const recentPositive = pct(recent?.query_summary);
    const negatives = (all?.reviews ?? []).filter((r: any) => !r.voted_up);
    const mins = negatives.map((r: any) => r.author?.playtime_at_review ?? r.author?.playtime_forever ?? 0);
    const share = (fn: (m: number) => boolean) => mins.length ? Math.round((mins.filter(fn).length / mins.length) * 100) : null;
    if (overallPositive == null) return Response.json({ ok: false });
    const response = Response.json({
      ok: true,
      overallPositive,
      recentPositive,
      negativeUnder2h: share((m) => m < 120),
      negativeOver50h: share((m) => m >= 3000),
      totalReviews: all.query_summary.total_reviews,
    }, { headers: { 'cache-control': 'public, max-age=21600' } });
    await cache.put(cacheKey, response.clone());
    return response;
  } catch {
    return Response.json({ ok: false });
  }
}
