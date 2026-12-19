// 스팀 플레이타임 인증 / 라이브러리 조회 API
// 개인정보는 저장하지 않는다. STEAM_API_KEY 미설정 시 안전 폴백 응답을 돌려준다.
interface Env { STEAM_API_KEY?: string }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function parseSteamIdInput(raw: string): { steamId64?: string; vanity?: string } {
  const v = String(raw ?? '').trim();
  if (/^\d{17}$/.test(v)) return { steamId64: v };
  const profiles = v.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (profiles) return { steamId64: profiles[1] };
  const id = v.match(/steamcommunity\.com\/id\/([^/?#]+)/);
  if (id) return { vanity: decodeURIComponent(id[1]) };
  if (/^[A-Za-z0-9_-]{2,64}$/.test(v)) return { vanity: v };
  return {};
}

export async function resolveSteamId(env: Env, raw: string): Promise<string | null> {
  const parsed = parseSteamIdInput(raw);
  if (parsed.steamId64) return parsed.steamId64;
  if (!parsed.vanity || !env.STEAM_API_KEY) return null;
  const res = await fetch(`https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?key=${env.STEAM_API_KEY}&vanityurl=${encodeURIComponent(parsed.vanity)}`);
  const data: any = await res.json().catch(() => null);
  return data?.response?.success === 1 ? String(data.response.steamid) : null;
}

export async function fetchOwnedGames(env: Env, steamId64: string) {
  const res = await fetch(`https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${env.STEAM_API_KEY}&steamid=${steamId64}&include_appinfo=1&include_played_free_games=1`);
  const data: any = await res.json().catch(() => null);
  const games = data?.response?.games;
  return Array.isArray(games) ? games : null;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const raw = url.searchParams.get('steamId') ?? '';
  const appId = Number(url.searchParams.get('appId') ?? 0);
  const mode = url.searchParams.get('mode') ?? '';
  if (!raw) return json({ ok: false, error: '스팀 ID 또는 프로필 URL을 입력하세요.' }, 400);
  if (!env.STEAM_API_KEY) {
    return json({ ok: false, fallback: true, message: '메타스펙 서버의 스팀 연동 설정이 아직 완료되지 않아 인증할 수 없습니다. 독자 프로필 설정 문제가 아닙니다.' });
  }
  try {
    const steamId64 = await resolveSteamId(env, raw);
    if (!steamId64) return json({ ok: false, error: '스팀 프로필을 찾지 못했습니다. ID와 공개 설정을 확인하세요.' }, 404);
    const games = await fetchOwnedGames(env, steamId64);
    if (!games) return json({ ok: false, error: '라이브러리가 비공개이거나 조회에 실패했습니다. 프로필 공개 설정을 확인하세요.' }, 403);
    const topGames = [...games]
      .sort((a, b) => (b.playtime_forever ?? 0) - (a.playtime_forever ?? 0))
      .slice(0, 5)
      .map((g) => ({ appId: g.appid, name: g.name ?? '', playtimeHours: Math.round((g.playtime_forever ?? 0) / 6) / 10 }));
    if (mode === 'library') return json({ ok: true, steamId64, gameCount: games.length, topGames });
    const target = games.find((g) => Number(g.appid) === appId);
    if (!target) return json({ ok: false, steamId64, error: '보유 라이브러리에서 이 게임을 찾지 못했습니다.', topGames }, 404);
    const playtimeHours = Math.round((target.playtime_forever ?? 0) / 6) / 10;
    return json({ ok: true, steamId64, appId, playtimeHours, topGames });
  } catch {
    return json({ ok: false, fallback: true, message: '메타스펙 서버에서 스팀 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.' }, 502);
  }
};
