// 팔로우·팔로워. 관계는 member_follows 한 쌍 한 행으로만 저장하고
// 수치는 항상 실제 집계로 낸다. 자기 자신 팔로우와 중복은 서버에서 막는다.
import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin, supabaseJson,
} from '../auth/_lib';
import {
  ensurePortalSchema, memberHeaders, notifyMember, portalOpen, portalUnavailable, type PortalEnv,
} from './_lib';

async function findMember(env: PortalEnv, nickname: string): Promise<{ id: string; nickname: string } | null> {
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(nickname)) return null;
  let result = await supabaseJson(
    env,
    `/rest/v1/profiles?nickname_key=eq.${encodeURIComponent(nickname.toLowerCase())}&select=id,nickname,status`,
    { serviceRole: true },
  ).catch(() => null);
  let profile = result && result.status < 300 && Array.isArray(result.data) ? result.data[0] : null;
  if (!profile) {
    // nickname_key가 비어 있는 옛 회원도 닉네임 원본으로 찾는다.
    result = await supabaseJson(
      env,
      `/rest/v1/profiles?nickname=eq.${encodeURIComponent(nickname)}&select=id,nickname,status`,
      { serviceRole: true },
    ).catch(() => null);
    profile = result && result.status < 300 && Array.isArray(result.data) ? result.data[0] : null;
  }
  if (!profile || profile.status !== 'active') return null;
  return { id: String(profile.id), nickname: String(profile.nickname) };
}

async function counts(env: PortalEnv, userId: string) {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM member_follows WHERE following_id = ?) AS followers,
       (SELECT COUNT(*) FROM member_follows WHERE follower_id = ?) AS following`,
  ).bind(userId, userId).first().catch(() => null);
  return { followers: Number(row?.followers ?? 0), following: Number(row?.following ?? 0) };
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (!portalOpen(env)) return json({ error: '회원 기능을 사용할 수 없습니다.' }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const target = await findMember(env, String(url.searchParams.get('nickname') ?? '').trim());
    if (!target) return json({ error: '회원을 찾을 수 없습니다.' }, 404);
    const type = url.searchParams.get('type') === 'following' ? 'following' : 'followers';
    const rows = await env.DB.prepare(
      type === 'followers'
        ? `SELECT follower_nickname AS nickname, created_at FROM member_follows
           WHERE following_id = ? ORDER BY created_at DESC LIMIT 100`
        : `SELECT following_nickname AS nickname, created_at FROM member_follows
           WHERE follower_id = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(target.id).all().catch(() => null);
    if (!rows) return portalUnavailable();
    // 로그인한 방문자면 팔로우 여부도 함께 알려 버튼 상태를 맞춘다.
    let viewerFollowing = false;
    const required = await requireMember(env, request, { emailVerified: false }).catch(() => null);
    if (required && !('response' in required)) {
      const mine = await env.DB.prepare(
        'SELECT 1 AS ok FROM member_follows WHERE follower_id = ? AND following_id = ?',
      ).bind(required.member.user.id, target.id).first().catch(() => null);
      viewerFollowing = Boolean(mine);
    }
    return json({
      ok: true,
      type,
      members: (rows.results ?? []).map((row: any) => ({
        nickname: String(row.nickname ?? ''),
        href: `/profile/${row.nickname}/`,
      })).filter((m: any) => /^[가-힣a-zA-Z0-9_]{2,12}$/.test(m.nickname)),
      counts: await counts(env, target.id),
      viewer_following: viewerFollowing,
    });
  }

  if (request.method !== 'POST') return json({ error: '지원하지 않는 요청입니다.' }, 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  const member = required.member;
  const body = await readJson(request);
  if (!body) return json({ error: '요청을 확인하세요.' }, 400);
  const target = await findMember(env, String(body.nickname ?? '').trim());
  if (!target) return json({ error: '회원을 찾을 수 없습니다.' }, 404);
  if (target.id === member.user.id) return json({ error: '자기 자신은 팔로우할 수 없습니다.' }, 400);

  const rate = await consumeRateLimit(env, [
    { scope: 'follow-user', value: member.user.id, limit: 60, windowSeconds: 3600 },
    { scope: 'follow-ip', value: clientIp(request), limit: 120, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '너무 자주 바꾸고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);

  if (body.action === 'unfollow') {
    await env.DB.prepare('DELETE FROM member_follows WHERE follower_id = ? AND following_id = ?')
      .bind(member.user.id, target.id).run().catch(() => null);
    return json({ ok: true, following: false, counts: await counts(env, target.id) }, 200, memberHeaders(member));
  }
  if (body.action !== 'follow') return json({ error: '요청을 확인하세요.' }, 400);
  const inserted = await env.DB.prepare(
    `INSERT INTO member_follows (follower_id, following_id, follower_nickname, following_nickname)
     VALUES (?, ?, ?, ?) ON CONFLICT(follower_id, following_id) DO NOTHING`,
  ).bind(member.user.id, target.id, member.profile!.nickname, target.nickname).run().catch(() => null);
  if (!inserted) return portalUnavailable();
  if (Number(inserted.meta?.changes ?? 0) > 0) {
    const day = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await notifyMember(env, {
      userId: target.id,
      kind: 'comment',
      title: `${member.profile!.nickname}님이 팔로우했습니다.`,
      href: `/profile/${member.profile!.nickname}/`,
      dedupeKey: `follow:${member.user.id}:${target.id}:${day}`,
    });
  }
  return json({ ok: true, following: true, counts: await counts(env, target.id) }, 200, memberHeaders(member));
}
