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
  // 게이머 3문 3답: 각 120자 플레인 텍스트. 비우면 지워진다.
  for (const key of ['qa_current_game', 'qa_waiting_game', 'qa_platform']) {
    if (String(body[key] ?? '').trim().length > 120) {
      return json({ error: '3문 3답 답변은 각각 120자까지 쓸 수 있습니다.' }, 400);
    }
  }
  const qaCurrentGame = cleanText(body.qa_current_game, 120);
  const qaWaitingGame = cleanText(body.qa_waiting_game, 120);
  const qaPlatform = cleanText(body.qa_platform, 120);
  // 게임 선택: DB에서 고른 게임의 슬러그와 공식 썸네일만 받는다.
  const cleanSlug = (value: unknown) => {
    const slug = cleanText(value, 120);
    return /^[a-z0-9][a-z0-9-]*$/.test(slug) ? slug : '';
  };
  const cleanThumb = (value: unknown) => {
    const thumb = cleanText(value, 500);
    try {
      const parsed = new URL(thumb);
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch { return ''; }
  };
  const qaCurrentSlug = qaCurrentGame ? cleanSlug(body.qa_current_slug) : '';
  const qaWaitingSlug = qaWaitingGame ? cleanSlug(body.qa_waiting_slug) : '';
  const qaCurrentThumb = qaCurrentSlug ? cleanThumb(body.qa_current_thumb) : '';
  const qaWaitingThumb = qaWaitingSlug ? cleanThumb(body.qa_waiting_thumb) : '';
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
    `INSERT INTO member_public_profiles
       (user_id, bio, link_url, link_label, cover_style, qa_current_game, qa_waiting_game, qa_platform,
        qa_current_slug, qa_waiting_slug, qa_current_thumb, qa_waiting_thumb, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio, link_url=excluded.link_url,
       link_label=excluded.link_label, cover_style=excluded.cover_style,
       qa_current_game=excluded.qa_current_game, qa_waiting_game=excluded.qa_waiting_game,
       qa_platform=excluded.qa_platform, qa_current_slug=excluded.qa_current_slug,
       qa_waiting_slug=excluded.qa_waiting_slug, qa_current_thumb=excluded.qa_current_thumb,
       qa_waiting_thumb=excluded.qa_waiting_thumb, updated_at=datetime('now')`,
  ).bind(userId, bio, linkUrl, linkUrl ? linkLabel : '', coverStyle, qaCurrentGame, qaWaitingGame, qaPlatform,
    qaCurrentSlug, qaWaitingSlug, qaCurrentThumb, qaWaitingThumb).run().catch(() => null);
  if (!saved) return portalUnavailable();
  return json(
    { ok: true, bio, link_url: linkUrl, link_label: linkUrl ? linkLabel : '', cover_style: coverStyle,
      qa_current_game: qaCurrentGame, qa_waiting_game: qaWaitingGame, qa_platform: qaPlatform,
      qa_current_slug: qaCurrentSlug, qa_waiting_slug: qaWaitingSlug,
      message: '프로필을 저장했습니다.' },
    200,
    memberHeaders(required.member),
  );
}
