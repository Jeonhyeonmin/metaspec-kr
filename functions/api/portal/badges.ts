// 배지 도감 API. member 닉네임이 있으면 그 회원의 획득 여부와 진행도를,
// 없으면 카탈로그만 돌려준다. 획득 판정은 서버 집계로만 한다.
import { json, supabaseJson } from '../auth/_lib';
import {
  badgesFromStats, collectGrowthStats, emptyGrowthStats, ensurePortalSchema,
  portalOpen, portalUnavailable, syncMemberGrowth, type PortalEnv,
} from './_lib';

export async function onRequestGet(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (!portalOpen(env)) return json({ error: '회원 기능을 사용할 수 없습니다.' }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const url = new URL(request.url);
  const nickname = String(url.searchParams.get('member') ?? '').trim();
  if (!nickname) {
    const badges = badgesFromStats(emptyGrowthStats());
    return json({ ok: true, member: null, earnedCount: 0, total: badges.length, badges });
  }
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(nickname)) {
    return json({ error: '회원을 찾을 수 없습니다.' }, 404);
  }
  const result = await supabaseJson(
    env,
    `/rest/v1/profiles?nickname_key=eq.${encodeURIComponent(nickname.toLowerCase())}&select=id,nickname,status,created_at`,
    { serviceRole: true },
  ).catch(() => null);
  const profile = result && result.status < 300 && Array.isArray(result.data) ? result.data[0] : null;
  if (!profile || profile.status !== 'active') {
    return json({ error: '회원을 찾을 수 없습니다.' }, 404);
  }
  const userId = String(profile.id);
  const [publicProfile, avatarRow, coverRow] = await Promise.all([
    env.DB.prepare('SELECT bio, link_url, qa_current_game, qa_waiting_game, qa_platform FROM member_public_profiles WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare('SELECT public_token FROM member_profile_images WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare('SELECT public_token FROM member_profile_covers WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
  ]);
  const stats = await collectGrowthStats(
    env, userId, profile.created_at ?? null, publicProfile,
    Boolean(avatarRow?.public_token), Boolean(coverRow?.public_token),
  );
  const growth = await syncMemberGrowth(env, userId, stats);
  const badges = growth?.badges ?? badgesFromStats(stats);
  return json({
    ok: true,
    member: String(profile.nickname),
    earnedCount: badges.filter((badge) => badge.earned).length,
    badgeXp: growth?.badgeXp ?? badges.filter((b) => b.earned).reduce((sum, b) => sum + b.xp, 0),
    total: badges.length,
    badges,
  });
}
