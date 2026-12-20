// 공개 프로필 소개 저장. 본인만 바꿀 수 있고, 소개·링크·커버만 받는다.
// 이메일·연령 같은 개인정보는 이 경로로 저장하거나 내보내지 않는다.
import { clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin } from '../auth/_lib';
import {
  cleanText, ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable,
  PROFILE_COVER_STYLES, type PortalEnv,
} from './_lib';

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ error: '지원하지 않는 요청입니다.' }, 405);
  if (!portalOpen(env)) return json({ error: '회원 기능을 사용할 수 없습니다.' }, 503);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  if (!body) return json({ error: '요청을 확인하세요.' }, 400);

  const bio = cleanText(body.bio, 300);
  const linkLabel = cleanText(body.link_label, 30);
  let linkUrl = cleanText(body.link_url, 200);
  if (linkUrl) {
    let parsed: URL | null = null;
    try { parsed = new URL(linkUrl); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return json({ error: '링크는 https:// 주소만 넣을 수 있습니다.' }, 400);
    }
    linkUrl = parsed.toString();
  }
  const coverStyle = (PROFILE_COVER_STYLES as readonly string[]).includes(String(body.cover_style))
    ? String(body.cover_style)
    : 'charcoal';

  const userId = required.member.user.id;
  const rate = await consumeRateLimit(env, [
    { scope: 'member-profile-user', value: userId, limit: 30, windowSeconds: 3600 },
    { scope: 'member-profile-ip', value: clientIp(request), limit: 60, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '너무 자주 바꾸고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);

  const saved = await env.DB.prepare(
    `INSERT INTO member_public_profiles (user_id, bio, link_url, link_label, cover_style, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio, link_url=excluded.link_url,
       link_label=excluded.link_label, cover_style=excluded.cover_style, updated_at=datetime('now')`,
  ).bind(userId, bio, linkUrl, linkUrl ? linkLabel : '', coverStyle).run().catch(() => null);
  if (!saved) return portalUnavailable();
  return json(
    { ok: true, bio, link_url: linkUrl, link_label: linkUrl ? linkLabel : '', cover_style: coverStyle, message: '프로필을 저장했습니다.' },
    200,
    memberHeaders(required.member),
  );
}
