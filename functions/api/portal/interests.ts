import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { cleanText, displayGameName, ensurePortalSchema, memberHeaders, portalUnavailable, type PortalEnv } from './_lib';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,119}$/;
const MAX_INTERESTS = 200;

async function listInterests(env: PortalEnv, userId: string) {
  // 게임 DB가 있으면 실제 이름과 썸네일을 함께 준다. 없으면 저장된 이름으로 둔다.
  const rows = await env.DB.prepare(
    `SELECT i.game_slug, i.game_name, i.release_alert, i.created_at, i.updated_at,
            g.name AS db_name, g.header_image AS thumbnail, g.release_date AS release_date
     FROM member_interest_games i
     LEFT JOIN games g ON g.slug = i.game_slug
     WHERE i.user_id = ? ORDER BY i.updated_at DESC, i.game_slug ASC`,
  ).bind(userId).all().catch(async () => env.DB.prepare(
    `SELECT game_slug, game_name, release_alert, created_at, updated_at
     FROM member_interest_games WHERE user_id = ? ORDER BY updated_at DESC, game_slug ASC`,
  ).bind(userId).all());
  return (rows.results ?? []).map((row: any) => ({
    slug: String(row.game_slug),
    name: displayGameName(row.game_slug, row.db_name || row.game_name) ?? String(row.game_slug),
    thumbnail: row.thumbnail ? String(row.thumbnail) : null,
    releaseAlert: Number(row.release_alert) === 1,
    releaseDate: row.release_date ? String(row.release_date) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

// 게임 DB가 적재된 운영 환경에서는 실제 게임만 받는다.
// 적재 전에는 주소 형식만 검사한다(게시글 게임 연결과 같은 기준).
async function resolveGame(env: PortalEnv, slug: string): Promise<string | null> {
  const game = await env.DB.prepare('SELECT name FROM games WHERE slug = ?')
    .bind(slug).first().catch(() => null);
  if (game?.name) return String(game.name);
  const seeded = await env.DB.prepare('SELECT COUNT(*) AS total FROM games')
    .first().catch(() => null);
  if (seeded && Number(seeded.total) > 0) return null;
  return slug;
}

async function upsertInterest(
  env: PortalEnv,
  userId: string,
  slug: string,
  releaseAlert: boolean | null,
): Promise<boolean> {
  const name = await resolveGame(env, slug);
  if (!name) return false;
  const result = await env.DB.prepare(
    `INSERT INTO member_interest_games (user_id, game_slug, game_name, release_alert, alert_enabled_at)
     SELECT ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END
     WHERE EXISTS (SELECT 1 FROM member_interest_games WHERE user_id = ? AND game_slug = ?)
        OR (SELECT COUNT(*) FROM member_interest_games WHERE user_id = ?) < ${MAX_INTERESTS}
     ON CONFLICT(user_id, game_slug) DO UPDATE SET
       game_name = excluded.game_name,
       release_alert = CASE WHEN ? IS NULL THEN member_interest_games.release_alert ELSE excluded.release_alert END,
       alert_enabled_at = CASE
         WHEN ? = 1 AND member_interest_games.release_alert = 0 THEN datetime('now')
         WHEN ? = 0 THEN NULL
         ELSE member_interest_games.alert_enabled_at END,
       updated_at = datetime('now')`,
  ).bind(
    userId, slug, name,
    releaseAlert === false ? 0 : 1, releaseAlert === false ? 0 : 1,
    userId, slug, userId,
    releaseAlert === null ? null : (releaseAlert ? 1 : 0),
    releaseAlert === null ? null : (releaseAlert ? 1 : 0),
    releaseAlert === null ? null : (releaseAlert ? 1 : 0),
  ).run();
  return Number(result?.meta?.changes ?? 0) > 0;
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'GET') {
    const required = await requireMember(env, request);
    if ('response' in required) return required.response;
    if (!(await ensurePortalSchema(env))) return portalUnavailable();
    const rate = await consumeRateLimit(env, [
      { scope: 'interest-get-user', value: required.member.user.id, limit: 240, windowSeconds: 3600 },
      { scope: 'interest-get-ip', value: clientIp(request), limit: 480, windowSeconds: 3600 },
    ]);
    if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
    try {
      return json({ interests: await listInterests(env, required.member.user.id) }, 200, memberHeaders(required.member));
    } catch {
      return portalUnavailable();
    }
  }
  if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);

  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const userId = required.member.user.id;
  const action = String(body.action ?? '');
  const rate = await consumeRateLimit(env, [
    { scope: 'interest-user', value: userId, limit: 120, windowSeconds: 3600 },
    { scope: 'interest-ip', value: clientIp(request), limit: 240, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);

  try {
    if (action === 'sync') {
      // 기기에만 있던 관심 게임을 계정으로 한 번 합친다.
      const slugs = Array.isArray(body.slugs)
        ? [...new Set(body.slugs.map((v: unknown) => cleanText(v, 120)).filter((v: string) => SLUG_RE.test(v)))].slice(0, 100)
        : [];
      for (const slug of slugs) await upsertInterest(env, userId, slug, null);
      return json({ interests: await listInterests(env, userId) }, 200, memberHeaders(required.member));
    }

    const slug = cleanText(body.slug, 120);
    if (!SLUG_RE.test(slug)) return json({ error: '게임을 다시 선택하세요.' }, 400);

    if (action === 'add' || action === 'set-alert') {
      const releaseAlert = action === 'set-alert' ? body.releaseAlert === true : true;
      if (!(await upsertInterest(env, userId, slug, releaseAlert))) {
        return json({ error: '게임을 다시 선택하거나 관심 게임 개수를 줄이세요.' }, 400);
      }
    } else if (action === 'remove') {
      await env.DB.prepare(
        'DELETE FROM member_interest_games WHERE user_id = ? AND game_slug = ?',
      ).bind(userId, slug).run();
    } else {
      return json({ error: '알 수 없는 요청입니다.' }, 400);
    }
    return json({ interests: await listInterests(env, userId) }, 200, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}
