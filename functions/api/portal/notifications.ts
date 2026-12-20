import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import {
  dateLabel, displayGameName, ensurePortalSchema, memberHeaders, notifyMember, portalUnavailable, type PortalEnv,
} from './_lib';

// 출시 알림은 조회 시점에 만든다. 별도 발송 서버가 없어도 사이트 안
// 알림은 동작하고, 같은 출시는 dedupe_key로 한 번만 남는다.
// 이미 오래전에 출시된 게임에 뒤늦게 알림을 켠 경우에는 만들지 않는다.
async function materializeReleaseAlerts(env: PortalEnv, userId: string): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT i.game_slug, i.game_name, g.release_date
     FROM member_interest_games i
     JOIN games g ON g.slug = i.game_slug
     WHERE i.user_id = ? AND i.release_alert = 1
       AND g.release_date IS NOT NULL
       AND g.release_date <= date('now', '+9 hours')
       AND g.release_date >= date(COALESCE(i.alert_enabled_at, i.created_at), '-1 day')
     LIMIT 50`,
  ).bind(userId).all().catch(() => null);
  for (const row of rows?.results ?? []) {
    await notifyMember(env, {
      userId,
      kind: 'release',
      title: `${displayGameName(row.game_slug, row.game_name) || row.game_slug} 출시`,
      body: `관심 게임의 출시일이 됐습니다. (${row.release_date})`,
      href: `/games/${row.game_slug}/`,
      dedupeKey: `release:${row.game_slug}:${row.release_date}`,
    });
  }
}

// 이미 출시한 게임은 새 기사가 나올 때 알려준다. 기사 색인은 정적 파일이라
// 조회 시점에 대조하고, 알림을 켠 뒤에 나온 기사만 만든다.
async function materializeNewsAlerts(env: PortalEnv, userId: string, request: Request): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT i.game_slug, i.game_name, COALESCE(i.alert_enabled_at, i.created_at) AS since
     FROM member_interest_games i
     JOIN games g ON g.slug = i.game_slug
     WHERE i.user_id = ? AND i.release_alert = 1
       AND g.release_date IS NOT NULL
       AND g.release_date <= date('now', '+9 hours')
     LIMIT 50`,
  ).bind(userId).all().catch(() => null);
  const interests = rows?.results ?? [];
  if (!interests.length) return;
  const index = await fetch(new URL('/search-index.json', request.url), {
    cf: { cacheTtl: 300, cacheEverything: true },
  } as RequestInit).then((res) => (res.ok ? res.json() : null)).catch(() => null);
  const posts = Array.isArray(index?.posts) ? index.posts : [];
  for (const interest of interests) {
    const since = Date.parse(String(interest.since ?? '').replace(' ', 'T') + 'Z');
    const fresh = posts.filter((post: any) =>
      post.gameSlug === interest.game_slug
      && Date.parse(post.date) > (Number.isFinite(since) ? since : 0)
      && Date.parse(post.date) <= Date.now()).slice(0, 5);
    for (const post of fresh) {
      await notifyMember(env, {
        userId,
        kind: 'news',
        title: `${displayGameName(interest.game_slug, interest.game_name) || interest.game_slug} 새 소식`,
        body: String(post.title ?? ''),
        href: `/posts/${post.id}/`,
        dedupeKey: `news:${interest.game_slug}:${post.id}`,
      });
    }
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'GET') {
    const required = await requireMember(env, request);
    if ('response' in required) return required.response;
    if (!(await ensurePortalSchema(env))) return portalUnavailable();
    const rate = await consumeRateLimit(env, [
      { scope: 'notification-get-user', value: required.member.user.id, limit: 240, windowSeconds: 3600 },
      { scope: 'notification-get-ip', value: clientIp(request), limit: 480, windowSeconds: 3600 },
    ]);
    if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
    try {
      await env.DB.prepare(
        `DELETE FROM member_notifications WHERE user_id = ?
           AND ((read_at IS NOT NULL AND created_at < datetime('now', '-90 days'))
             OR created_at < datetime('now', '-180 days'))`,
      ).bind(required.member.user.id).run().catch(() => null);
      await materializeReleaseAlerts(env, required.member.user.id);
      await materializeNewsAlerts(env, required.member.user.id, request);
      const rows = await env.DB.prepare(
        `SELECT id, kind, title, body, href, read_at, created_at
         FROM member_notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
      ).bind(required.member.user.id).all();
      const unread = await env.DB.prepare(
        'SELECT COUNT(*) AS total FROM member_notifications WHERE user_id = ? AND read_at IS NULL',
      ).bind(required.member.user.id).first();
      return json({
        notifications: (rows.results ?? []).map((row: any) => ({
          id: Number(row.id),
          kind: row.kind,
          title: row.title,
          body: row.body,
          href: row.href,
          read: Boolean(row.read_at),
          createdAt: row.created_at,
          dateLabel: dateLabel(row.created_at),
        })),
        unread: Number(unread?.total ?? 0),
      }, 200, memberHeaders(required.member));
    } catch {
      return portalUnavailable();
    }
  }
  if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);

  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request);
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const rate = await consumeRateLimit(env, [
    { scope: 'notification-user', value: required.member.user.id, limit: 120, windowSeconds: 3600 },
    { scope: 'notification-ip', value: clientIp(request), limit: 240, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    if (body.action === 'read-all') {
      await env.DB.prepare(
        "UPDATE member_notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL",
      ).bind(required.member.user.id).run();
    } else if (body.action === 'read') {
      const id = Number(body.id ?? 0);
      if (!Number.isInteger(id) || id <= 0) return json({ error: '알림을 다시 선택하세요.' }, 400);
      await env.DB.prepare(
        "UPDATE member_notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ? AND read_at IS NULL",
      ).bind(id, required.member.user.id).run();
    } else {
      return json({ error: '알 수 없는 요청입니다.' }, 400);
    }
    return json({ ok: true }, 200, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}
