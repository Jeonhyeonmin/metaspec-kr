import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { cleanText, displayGameName, ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, type PortalEnv } from './_lib';
import { publicDraw } from './_winner';

// 공식 사전예약(게임사 페이지)과 메타스펙 신청을 구분한다.
// 휴대폰 번호는 받지 않는다. 연령 등급이 14세보다 높은 캠페인은
// 본인확인 연동 전에는 신청을 열지 않는다(자기 신고만으로 판정하지 않음).
function publicCampaign(row: any, entered: boolean) {
  const now = new Date().toISOString();
  const open = row.status === 'open'
    && (!row.starts_at || String(row.starts_at) <= now)
    && (!row.ends_at || String(row.ends_at) >= now);
  return {
    id: Number(row.id),
    slug: row.slug,
    kind: row.kind,
    title: row.title,
    game_slug: row.game_slug ?? null,
    game_name: displayGameName(row.game_slug, row.game_name),
    description: row.description ?? '',
    reward: row.reward ?? '',
    official_url: typeof row.official_url === 'string' && row.official_url.startsWith('https://') ? row.official_url : null,
    starts_at: row.starts_at ?? null,
    ends_at: row.ends_at ?? null,
    minimum_age: Number(row.minimum_age ?? 14),
    status: open ? 'open' : 'closed',
    entered,
    entry_count: Number(row.entry_count ?? 0),
    winner_count: Number(row.winner_count ?? 0),
    draw: row.draw ?? null,
    draw_history: row.draw_history ?? [],
  };
}

async function listCampaigns(env: PortalEnv, request: Request): Promise<Response> {
  const kind = new URL(request.url).searchParams.get('kind');
  // 회원 기능 개방 전은 장애가 아니다. 캠페인 데이터를 노출하지 않으면서
  // 화면이 오류 대신 준비 중 빈 상태를 정직하게 표시할 수 있게 한다.
  if (!portalOpen(env)) {
    return json({ campaigns: [], state: 'preparing', message: '진행 중인 캠페인이 없습니다.' });
  }
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  try {
    const rows = await env.DB.prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM campaign_entries e WHERE e.campaign_id = c.id AND e.status = 'entered') AS entry_count
       FROM campaigns c
       WHERE c.status IN ('open','closed') AND c.minimum_age <= 14 ${kind === 'preregistration' || kind === 'event' ? 'AND c.kind = ?' : ''}
       ORDER BY CASE WHEN c.status = 'open' THEN 0 ELSE 1 END, c.ends_at ASC, c.id DESC
       LIMIT 100`,
    ).bind(...(kind === 'preregistration' || kind === 'event' ? [kind] : [])).all();
    const campaigns = rows.results ?? [];
    // 추첨 이력(취소·대체·재추첨 사유 포함)을 공개해 조작을 드러낸다.
    if (campaigns.length) {
      const ids = campaigns.map((c: any) => Number(c.id));
      const marks = ids.map(() => '?').join(',');
      const draws = (await env.DB.prepare(
        `SELECT * FROM campaign_draws WHERE campaign_id IN (${marks}) ORDER BY campaign_id, attempt_no`,
      ).bind(...ids).all().catch(() => null))?.results ?? [];
      const drawnIds = draws.filter((d: any) => d.status === 'drawn').map((d: any) => Number(d.id));
      const winners = drawnIds.length
        ? (await env.DB.prepare(
            `SELECT * FROM campaign_winners WHERE draw_id IN (${drawnIds.map(() => '?').join(',')}) ORDER BY rank ASC`,
          ).bind(...drawnIds).all().catch(() => null))?.results ?? []
        : [];
      for (const campaign of campaigns) {
        const history = draws.filter((d: any) => Number(d.campaign_id) === Number(campaign.id));
        campaign.draw_history = history.map((d: any) => publicDraw(d, winners.filter((w: any) => Number(w.draw_id) === Number(d.id))));
        const current = [...history].reverse().find((d: any) => d.status === 'frozen' || d.status === 'drawn');
        campaign.draw = current
          ? publicDraw(current, winners.filter((w: any) => Number(w.draw_id) === Number(current.id)))
          : null;
      }
    }
    return json({ campaigns: campaigns.map((row: any) => publicCampaign(row, false)) });
  } catch {
    return portalUnavailable();
  }
}

async function campaignAction(env: PortalEnv, request: Request): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const body = await readJson(request);
  const slug = cleanText(body?.slug, 120);
  const action = body?.action === 'cancel' ? 'cancel' : 'enter';
  if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(slug)) return json({ error: '캠페인을 찾을 수 없습니다.' }, 404);
  const rate = await consumeRateLimit(env, [
    { scope: 'campaign-user', value: required.member.user.id, limit: 30, windowSeconds: 86400 },
    { scope: 'campaign-ip', value: clientIp(request), limit: 60, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '신청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    const campaign = await env.DB.prepare(
      "SELECT * FROM campaigns WHERE slug = ? AND status IN ('open','closed')",
    ).bind(slug).first();
    if (!campaign) return json({ error: '캠페인을 찾을 수 없습니다.' }, 404);
    if (action === 'cancel') {
      const draw = await env.DB.prepare(
        "SELECT id FROM campaign_draws WHERE campaign_id = ? AND status IN ('frozen','drawn') LIMIT 1",
      ).bind(campaign.id).first();
      if (draw) return json({ error: '추첨이 동결된 뒤에는 신청을 취소할 수 없습니다.' }, 409);
      await env.DB.prepare(
        "UPDATE campaign_entries SET status = 'cancelled', updated_at = datetime('now') WHERE campaign_id = ? AND user_id = ?",
      ).bind(campaign.id, required.member.user.id).run();
      return json({ message: '신청을 취소했습니다.', entered: false }, 200, memberHeaders(required.member));
    }
    const now = new Date().toISOString();
    if (campaign.status !== 'open'
      || (campaign.starts_at && String(campaign.starts_at) > now)
      || (campaign.ends_at && String(campaign.ends_at) < now)) {
      return json({ error: '신청 기간이 아닙니다.' }, 400);
    }
    if (Number(campaign.minimum_age ?? 14) > 14) {
      return json({
        error: '연령 확인 연동이 준비된 뒤 신청할 수 있습니다.',
        code: 'age_verification_unavailable',
      }, 503);
    }
    // 1계정 1신청. 취소했거나 제재로 무효가 된 신청은 제재가 풀린
    // 정상 회원이 다시 신청할 수 있다(requireMember가 정지 회원을 막는다).
    await env.DB.prepare(
      `INSERT INTO campaign_entries (campaign_id, user_id, nickname, status)
       VALUES (?, ?, ?, 'entered')
       ON CONFLICT(campaign_id, user_id) DO UPDATE
         SET status = 'entered', nickname = excluded.nickname, updated_at = datetime('now')
         WHERE campaign_entries.status IN ('cancelled', 'invalid')`,
    ).bind(campaign.id, required.member.user.id, required.member.profile!.nickname).run();
    const entry = await env.DB.prepare(
      'SELECT status FROM campaign_entries WHERE campaign_id = ? AND user_id = ?',
    ).bind(campaign.id, required.member.user.id).first();
    if (entry?.status !== 'entered') {
      return json({ error: '참여가 제한된 신청입니다. 운영자에게 문의하세요.' }, 403);
    }
    return json({ message: '신청했습니다.', entered: true }, 200, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  if (context.request.method === 'GET') return listCampaigns(context.env, context.request);
  if (context.request.method === 'POST') return campaignAction(context.env, context.request);
  return json({ error: '허용되지 않은 요청입니다.' }, 405);
}
