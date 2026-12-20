// 당첨자 본인 확인·정보 제출. 본인 것만 조회·제출할 수 있고,
// 정보는 암호문으로만 저장한다. 주민등록번호는 받지 않는다.
import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin,
} from '../auth/_lib';
import { cleanText, ensurePortalSchema, memberHeaders, portalUnavailable, type PortalEnv } from './_lib';
import {
  PRIZE_TAX_THRESHOLD_KRW,
  WINNER_INFO_RETENTION_DAYS,
  encryptWinnerInfo,
  promoteReserve,
  purgeExpiredWinnerInfo,
  winnerInfoReady,
} from './_winner';

async function myWinners(env: PortalEnv, request: Request): Promise<Response> {
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  await purgeExpiredWinnerInfo(env);
  const rows = await env.DB.prepare(
    `SELECT w.id, w.campaign_id, w.rank, w.kind, w.status, w.info_deadline_at,
            c.slug, c.title, c.reward, c.prize_value_krw,
            (SELECT COUNT(*) FROM winner_info i WHERE i.winner_id = w.id AND i.ciphertext IS NOT NULL) AS info_submitted
     FROM campaign_winners w JOIN campaigns c ON c.id = w.campaign_id
     WHERE w.user_id = ? AND w.status IN ('selected','reserve','info_submitted','completed') AND EXISTS (SELECT 1 FROM campaign_draws d WHERE d.id = w.draw_id AND d.status = 'drawn')
     ORDER BY w.id DESC LIMIT 20`,
  ).bind(required.member.user.id).all();
  return json({
    winners: (rows.results ?? []).map((row: any) => ({
      id: Number(row.id),
      campaign_slug: row.slug,
      campaign_title: row.title,
      reward: row.reward ?? '',
      rank: Number(row.rank),
      kind: row.kind,
      status: row.status,
      info_deadline_at: row.info_deadline_at ?? null,
      info_submitted: Boolean(row.info_submitted),
    })),
  }, 200, memberHeaders(required.member));
}

async function submitInfo(env: PortalEnv, request: Request): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  if (!(await winnerInfoReady(env))) {
    return json({ error: '당첨자 정보 접수가 아직 열리지 않았습니다.', code: 'winner_info_unavailable' }, 503);
  }
  const body = await readJson(request);
  const winnerId = Number(body?.winnerId);
  if (!Number.isInteger(winnerId) || winnerId < 1) return json({ error: '당첨 내역을 선택하세요.' }, 400);
  if (body?.consent !== true) return json({ error: '당첨자 정보 수집·이용에 동의해야 제출할 수 있습니다.' }, 400);
  const name = cleanText(body?.name, 50);
  const phone = cleanText(body?.phone, 20).replace(/[^0-9]/g, '');
  const address = cleanText(body?.address, 300);
  const note = cleanText(body?.note, 300);
  if (name.length < 2) return json({ error: '이름을 입력하세요.' }, 400);
  if (!/^01[016789][0-9]{7,8}$/.test(phone)) return json({ error: '휴대폰 번호를 확인하세요.' }, 400);
  const rate = await consumeRateLimit(env, [
    { scope: 'winner-info-user', value: required.member.user.id, limit: 10, windowSeconds: 86400 },
    { scope: 'winner-info-ip', value: clientIp(request), limit: 20, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '제출이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    await purgeExpiredWinnerInfo(env);
    const winner = await env.DB.prepare(
      `SELECT w.*, c.prize_value_krw FROM campaign_winners w
       JOIN campaigns c ON c.id = w.campaign_id
       JOIN campaign_draws d ON d.id = w.draw_id AND d.status = 'drawn'
       WHERE w.id = ? AND w.user_id = ?`,
    ).bind(winnerId, required.member.user.id).first();
    if (!winner) return json({ error: '당첨 내역을 찾을 수 없습니다.' }, 404);
    if (winner.kind !== 'winner' || !['selected', 'info_submitted'].includes(winner.status)) {
      return json({ error: '지금 정보를 제출할 수 있는 당첨 내역이 아닙니다.' }, 409);
    }
    if (winner.info_deadline_at && Date.parse(winner.info_deadline_at) < Date.now()) {
      // 기한이 지난 당첨은 만료 처리하고 예비 당첨자를 승격한다.
      const expired = await env.DB.prepare(
        "UPDATE campaign_winners SET status = 'expired', updated_at = datetime('now') WHERE id = ? AND status = 'selected'",
      ).bind(winner.id).run();
      if (expired?.meta?.changes) await promoteReserve(env, winner.campaign_id, winner.draw_id);
      return json({ error: '정보 제출 기한이 지났습니다.' }, 410);
    }
    if (Number(winner.prize_value_krw ?? 0) > PRIZE_TAX_THRESHOLD_KRW) {
      return json({
        error: '이 경품은 세금·본인확인 절차가 준비된 뒤 안내합니다. 운영자 연락을 기다려 주세요.',
        code: 'prize_tax_process_unavailable',
      }, 503);
    }
    const encrypted = await encryptWinnerInfo(env, winner.id, winner.campaign_id, {
      name, phone, address, note,
    });
    if (!encrypted) return json({ error: '당첨자 정보 접수가 아직 열리지 않았습니다.' }, 503);
    // 상태 전이를 조건부로 확정한다. 그 사이 포기 처리됐다면 제출을 되돌린다.
    const claimed = await env.DB.prepare(
      `UPDATE campaign_winners SET status = 'info_submitted', updated_at = datetime('now')
       WHERE id = ? AND status IN ('selected','info_submitted')`,
    ).bind(winner.id).run();
    if (!claimed?.meta?.changes) {
      return json({ error: '지금 정보를 제출할 수 있는 당첨 내역이 아닙니다.' }, 409);
    }
    const purgeAfter = new Date(Date.now() + WINNER_INFO_RETENTION_DAYS * 86400000).toISOString();
    await env.DB.prepare(
      `INSERT INTO winner_info (winner_id, ciphertext, iv, consent_version, purge_after)
       VALUES (?, ?, ?, 'winner-info-v1', ?)
       ON CONFLICT(winner_id) DO UPDATE
         SET ciphertext = excluded.ciphertext, iv = excluded.iv,
             consent_version = excluded.consent_version,
             submitted_at = datetime('now'), purge_after = excluded.purge_after, purged_at = NULL`,
    ).bind(winner.id, encrypted.ciphertext, encrypted.iv, purgeAfter).run();
    return json({
      message: `당첨자 정보를 접수했습니다. 제출 뒤 ${WINNER_INFO_RETENTION_DAYS}일이 지나면 파기합니다.`,
    }, 200, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  if (context.request.method === 'GET') return myWinners(context.env, context.request);
  if (context.request.method === 'POST') return submitInfo(context.env, context.request);
  return json({ error: '허용되지 않은 요청입니다.' }, 405);
}
