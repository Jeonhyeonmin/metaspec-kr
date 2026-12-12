export async function onRequestGet({ request }: any) {
  const appId = new URL(request.url).searchParams.get('appId') ?? '';
  if (!/^\d+$/.test(appId)) return Response.json({ ok: false }, { status: 400 });
  const cache = (caches as any).default;
  const key = new Request(`https://metaspecdaily.com/api/steam-players?appId=${appId}`);
  const cached = await cache.match(key);
  if (cached) return cached;
  try {
    const res = await fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`, { signal: AbortSignal.timeout(5000) });
    const data: any = await res.json();
    const count = data?.response?.player_count;
    if (typeof count !== 'number') return Response.json({ ok: false });
    const response = Response.json({ ok: true, count }, { headers: { 'cache-control': 'public, max-age=1200' } });
    await cache.put(key, response.clone());
    return response;
  } catch { return Response.json({ ok: false }); }
}
