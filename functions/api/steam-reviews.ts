export async function onRequestGet({ request }: any) {
  const appid = new URL(request.url).searchParams.get('appid') ?? '';
  if (!/^\d+$/.test(appid)) return Response.json({ ok: false }, { status: 400 });
  const cache = (caches as any).default;
  const cacheKey = new Request(`https://metaspecdaily.com/api/steam-reviews?appid=${appid}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(`https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?appid=${appid}&count=100`, { signal: AbortSignal.timeout(6000) });
    const data: any = await res.json();
    const summary = data?.response?.query_summary;
    const reviews: any[] = data?.response?.reviews ?? [];
    if (!summary?.total_reviews) return Response.json({ ok: false });
    const overallPositive = Math.round((summary.total_positive / summary.total_reviews) * 100);
    const cutoff = Date.now() / 1000 - 30 * 24 * 3600;
    const recent = reviews.filter((r) => (r.timestamp_created ?? 0) >= cutoff);
    const recentPositive = recent.length >= 5 ? Math.round((recent.filter((r) => r.voted_up).length / recent.length) * 100) : null;
    const negatives = reviews.filter((r) => !r.voted_up);
    const mins = negatives.map((r) => r.author?.playtime_at_review ?? r.author?.playtime_forever ?? 0);
    const share = (fn: (m: number) => boolean) => mins.length ? Math.round((mins.filter(fn).length / mins.length) * 100) : null;
    const response = Response.json({ ok: true, overallPositive, recentPositive, negativeUnder2h: share((m) => m < 120), negativeOver50h: share((m) => m >= 3000), totalReviews: summary.total_reviews }, { headers: { 'cache-control': 'public, max-age=21600' } });
    await cache.put(cacheKey, response.clone());
    return response;
  } catch { return Response.json({ ok: false }); }
}
