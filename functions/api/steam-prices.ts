// 스팀 한국 스토어 현재가. 할인 위젯이 달러 가격이나 할인율만 보여주지 않도록
// appdetails의 원화 price_overview만 골라 돌려준다. 확인되지 않은 가격은 만들지 않는다.
export async function onRequestGet({ request }: any) {
  const raw = new URL(request.url).searchParams.get('appids') ?? '';
  const appids = [...new Set(raw.split(',').map((v) => v.trim()).filter((v) => /^\d+$/.test(v)))].slice(0, 8);
  if (!appids.length) return Response.json({ ok: false, prices: {} }, { status: 400 });

  const cache = (caches as any).default;
  const cacheKey = new Request(`https://metaspecdaily.com/api/steam-prices?appids=${appids.join(',')}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(
      `https://store.steampowered.com/api/appdetails?appids=${appids.join(',')}&cc=KR&l=koreana&filters=price_overview`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (!res.ok) return Response.json({ ok: false, prices: {} });
    const data: any = await res.json();
    const prices: Record<string, { finalKrw: number; initialKrw: number | null; discountPercent: number | null }> = {};
    for (const appid of appids) {
      const overview = data?.[appid]?.data?.price_overview;
      const final = Number(overview?.final);
      if (!data?.[appid]?.success || !Number.isFinite(final) || final < 0) continue;
      const initial = Number(overview?.initial);
      const discount = Number(overview?.discount_percent);
      prices[appid] = {
        finalKrw: Math.round(final / 100),
        initialKrw: Number.isFinite(initial) && initial > 0 ? Math.round(initial / 100) : null,
        discountPercent: Number.isFinite(discount) ? Math.round(discount) : null,
      };
    }
    const response = Response.json(
      { ok: Object.keys(prices).length > 0, prices },
      { headers: { 'cache-control': 'public, max-age=3600' } },
    );
    if (Object.keys(prices).length) await cache.put(cacheKey, response.clone());
    return response;
  } catch {
    return Response.json({ ok: false, prices: {} });
  }
}
