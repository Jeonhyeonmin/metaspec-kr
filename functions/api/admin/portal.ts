// 관리자 포털 운영: 캠페인 등록·수정·종료, 신고 처리, 회원 제재.
// 기존 관리자 세션(admin 권한)과 CSRF를 그대로 쓴다. 회원 역할만으로는
// 이 API에 닿을 수 없고, 이메일·비밀번호·연령 원본은 응답에 넣지 않는다.
import { authorize, cleanString, fail, isResponse, json, readJson, serverError, type AdminEnv } from './_lib';
import {
  auditLog,
  authSiteOrigin,
  consumeRateLimit,
  supabaseAdminConfigured,
  supabaseJson,
  suspensionActive,
  withdrawMember,
  type AuthEnv,
} from '../auth/_lib';
import { validateNickname } from '../../../src/lib/auth-policy.js';
import { cleanText, ensurePortalSchema, type PortalEnv } from '../portal/_lib';
import {
  decryptWinnerInfo, executeDraw, freezeDraw, maskNickname, promoteReserve, purgeExpiredWinnerInfo,
} from '../portal/_winner';
import {
  cancelQueuedMail, enqueueMail, flushMailOutbox, mailConfigured, mailOutboxCounts, renderMail, type MailEnv,
} from '../_mail';
import { launchReadiness, type ReadinessEnv } from '../_readiness';

type Env = AdminEnv & AuthEnv & PortalEnv & MailEnv & ReadinessEnv;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,119}$/;

function positiveId(value: unknown): number {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

async function recordAction(
  env: Env,
  adminSub: string,
  action: string,
  targetType: string,
  targetId: string | number,
  detail = '',
): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO portal_admin_actions (admin_sub, action, target_type, target_id, detail) VALUES (?, ?, ?, ?, ?)',
  ).bind(adminSub, action, targetType, String(targetId), detail.slice(0, 1000)).run();
}

// 본작업이 끝난 뒤 이력 기록만 실패하면 500으로 되돌리지 않는다.
// 재시도하면 제재 기간이 다시 계산되는 등 작업이 중복 적용될 수 있다.
async function recordActionSafe(
  env: Env,
  adminSub: string,
  action: string,
  targetType: string,
  targetId: string | number,
  detail = '',
): Promise<boolean> {
  try {
    await recordAction(env, adminSub, action, targetType, targetId, detail);
    return true;
  } catch {
    return false;
  }
}

function auditWarning(recorded: boolean): Record<string, string> {
  return recorded ? {} : { auditWarning: '조치는 적용됐지만 이력 기록에 실패했습니다.' };
}

function parseCampaignDate(value: unknown): string | null | undefined {
  const text = cleanString(value, 40);
  if (!text) return null;
  // 관리자 화면의 datetime-local은 한국 시간으로 해석한다.
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(text)
    ? `${text}${text.length === 16 ? ':00' : ''}+09:00`
    : text;
  const time = Date.parse(normalized);
  if (!Number.isFinite(time)) return undefined;
  return new Date(time).toISOString();
}

function validateCampaign(body: any): { value?: any; error?: string } {
  const slug = cleanString(body?.slug, 120).toLowerCase();
  const kind = body?.kind === 'event' ? 'event' : body?.kind === 'preregistration' ? 'preregistration' : '';
  const title = cleanText(body?.title, 120);
  const gameSlug = cleanString(body?.gameSlug, 120).toLowerCase();
  const gameName = cleanText(body?.gameName, 120);
  const description = cleanText(body?.description, 2000);
  const reward = cleanText(body?.reward, 500);
  const officialUrl = cleanString(body?.officialUrl, 500);
  const minimumAge = Number(body?.minimumAge ?? 14);
  const winnerCount = Number(body?.winnerCount ?? 0);
  const reserveCount = Number(body?.reserveCount ?? 0);
  const prizeValueKrw = Number(body?.prizeValueKrw ?? 0);
  const status = ['draft', 'open', 'closed'].includes(body?.status) ? body.status : '';
  const startsAt = parseCampaignDate(body?.startsAt);
  const endsAt = parseCampaignDate(body?.endsAt);

  if (!SLUG_RE.test(slug)) return { error: '주소는 영문 소문자·숫자·하이픈으로 2자 이상 입력하세요.' };
  if (!kind) return { error: '캠페인 종류를 선택하세요.' };
  if (title.length < 2) return { error: '제목을 입력하세요.' };
  if (gameSlug && !SLUG_RE.test(gameSlug)) return { error: '게임 주소를 확인하세요.' };
  if (!Number.isInteger(minimumAge) || minimumAge < 14 || minimumAge > 19) {
    return { error: '최소 연령은 만 14세에서 19세 사이여야 합니다.' };
  }
  if (!status) return { error: '상태를 선택하세요.' };
  if (!Number.isInteger(winnerCount) || winnerCount < 0 || winnerCount > 1000) return { error: '당첨자 수를 확인하세요.' };
  if (!Number.isInteger(reserveCount) || reserveCount < 0 || reserveCount > 1000) return { error: '예비 당첨자 수를 확인하세요.' };
  if (!Number.isInteger(prizeValueKrw) || prizeValueKrw < 0 || prizeValueKrw > 100000000) return { error: '경품 가액을 확인하세요.' };
  if (kind === 'preregistration' && (winnerCount > 0 || reserveCount > 0)) return { error: '사전예약에는 추첨 당첨자 수를 둘 수 없습니다.' };
  if (winnerCount > 0 && prizeValueKrw < 1) return { error: '추첨 이벤트는 경품 가액을 입력하세요. 5만 원 초과 여부에 따라 세금·본인확인 절차가 갈립니다.' };
  if (startsAt === undefined || endsAt === undefined) return { error: '시작·마감 시각을 확인하세요.' };
  if (startsAt && endsAt && endsAt <= startsAt) return { error: '마감 시각은 시작 시각보다 뒤여야 합니다.' };
  if (status === 'open' && minimumAge > 14) {
    return { error: '연령 확인 연동 전에는 만 15세 이상 캠페인을 열 수 없습니다. 초안으로 저장하세요.' };
  }
  if (status === 'open' && endsAt && Date.parse(endsAt) <= Date.now()) {
    return { error: '이미 지난 마감 시각으로는 캠페인을 열 수 없습니다.' };
  }
  let normalizedOfficialUrl = '';
  if (officialUrl) {
    try {
      const url = new URL(officialUrl);
      if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) {
        return { error: '공식 페이지는 인증 정보가 없는 https 주소만 입력할 수 있습니다.' };
      }
      normalizedOfficialUrl = url.href;
    } catch {
      return { error: '공식 페이지 주소를 확인하세요.' };
    }
  }
  return {
    value: {
      slug,
      kind,
      title,
      gameSlug: gameSlug || null,
      gameName: gameName || null,
      description,
      reward,
      officialUrl: normalizedOfficialUrl || null,
      startsAt,
      endsAt,
      minimumAge,
      status,
      winnerCount,
      reserveCount,
      prizeValueKrw,
    },
  };
}

async function listMembers(env: Env, request: Request) {
  if (!supabaseAdminConfigured(env)) {
    return { configured: false, members: [] as any[] };
  }
  const rawQuery = cleanText(new URL(request.url).searchParams.get('memberQuery'), 254).trim();
  const query = rawQuery.replace(/[%_*,()]/g, '').trim();
  let filter = query ? `&nickname=ilike.*${encodeURIComponent(query)}*` : '';
  // 이메일로 검색할 때도 주소 자체는 화면에 내려주지 않는다.
  // 인증 원본에서 찾은 회원 ID로만 프로필을 좁힌다.
  if (rawQuery.includes('@')) {
    const found = await supabaseJson(
      env,
      `/auth/v1/admin/users?filter=${encodeURIComponent(rawQuery)}&per_page=20`,
      { serviceRole: true },
    ).catch(() => null);
    const ids = (Array.isArray(found?.data?.users) ? found.data.users : [])
      .map((user: any) => String(user?.id ?? ''))
      .filter((id: string) => UUID_RE.test(id));
    if (!found || found.status >= 300) {
      return { configured: true, members: [] as any[], error: '회원 목록을 불러오지 못했습니다.' };
    }
    filter = ids.length ? `&id=in.(${ids.join(',')})` : '&id=eq.00000000-0000-4000-8000-000000000000';
  }
  const result = await supabaseJson(
    env,
    `/rest/v1/profiles?select=id,nickname,status,suspended_until,suspension_reason,created_at,updated_at&order=created_at.desc&limit=100${filter}`,
    { serviceRole: true },
  );
  if (result.status >= 300 || !Array.isArray(result.data)) {
    return { configured: true, members: [] as any[], error: '회원 목록을 불러오지 못했습니다.' };
  }
  return {
    configured: true,
    members: result.data.map((row: any) => {
      const expired = row.status === 'suspended' && !suspensionActive(row.status, row.suspended_until);
      return {
        id: String(row.id),
        nickname: String(row.nickname ?? ''),
        status: expired ? 'active' : String(row.status ?? ''),
        suspendedUntil: expired ? null : row.suspended_until ?? null,
        suspensionReason: expired ? '' : row.suspension_reason ?? '',
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
      };
    }),
  };
}

export async function onRequestGet(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  const env = context.env as Env;
  try {
    if (!env.DB || !(await ensurePortalSchema(env))) {
      return fail(503, 'portal_db_unavailable', '커뮤니티 데이터베이스를 사용할 수 없습니다.');
    }
    const campaigns = await env.DB.prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM campaign_entries e WHERE e.campaign_id = c.id AND e.status = 'entered') AS entry_count,
        (SELECT COUNT(*) FROM campaign_entries e WHERE e.campaign_id = c.id AND e.status = 'invalid') AS invalid_count
       FROM campaigns c ORDER BY c.id DESC LIMIT 200`,
    ).all();
    const reportSelect = `
      SELECT r.id, r.target_type, r.target_id, r.reason, r.status,
             r.created_at, r.resolved_at, r.resolution,
             CASE WHEN r.target_type = 'post' THEN p.title ELSE '' END AS target_title,
             CASE WHEN r.target_type = 'post' THEN p.body ELSE c.body END AS target_body,
             CASE WHEN r.target_type = 'post' THEN p.author_id ELSE c.author_id END AS author_id,
             CASE WHEN r.target_type = 'post' THEN p.author_nickname ELSE c.author_nickname END AS author_nickname,
             CASE WHEN r.target_type = 'post' THEN p.status ELSE c.status END AS target_status,
             CASE WHEN r.target_type = 'comment' THEN c.post_id ELSE p.id END AS post_id
      FROM portal_reports r
      LEFT JOIN portal_posts p ON r.target_type = 'post' AND p.id = r.target_id
      LEFT JOIN portal_comments c ON r.target_type = 'comment' AND c.id = r.target_id`;
    // 열린 신고는 오래된 것부터 처리 큐에 남기고, 처리 완료는 최근 것만 본다.
    const openReports = await env.DB.prepare(
      `${reportSelect} WHERE r.status = 'open' ORDER BY r.id ASC LIMIT 200`,
    ).all();
    const closedReports = await env.DB.prepare(
      `${reportSelect} WHERE r.status != 'open' ORDER BY r.id DESC LIMIT 50`,
    ).all();
    const reports = [...(openReports.results ?? []), ...(closedReports.results ?? [])];
    // 감사 기록 조회: 작업 이름 부분 일치와 id 커서로 오래된 기록까지 본다.
    const auditQuery = cleanText(new URL(context.request.url).searchParams.get('auditQuery'), 60)
      .replace(/[%_\\]/g, '');
    const auditBefore = positiveId(new URL(context.request.url).searchParams.get('auditBefore'));
    const actions = await env.DB.prepare(
      `SELECT id, action, target_type, target_id, detail, created_at FROM portal_admin_actions
       WHERE (? = '' OR action LIKE '%' || ? || '%') AND (? = 0 OR id < ?)
       ORDER BY id DESC LIMIT 51`,
    ).bind(auditQuery, auditQuery, auditBefore, auditBefore).all();
    const actionRows = actions.results ?? [];
    const nextAuditBefore = actionRows.length > 50 ? Number(actionRows[49].id) : null;
    // 개인정보 요구: 열린 요구는 기한 순, 처리 완료는 최근 것만 본다.
    const openPrivacy = await env.DB.prepare(
      `SELECT id, user_id, nickname, type, detail, status, admin_note, due_at, created_at, updated_at, resolved_at
       FROM privacy_requests WHERE status IN ('received','in_progress')
       ORDER BY due_at ASC, id ASC LIMIT 200`,
    ).all();
    const closedPrivacy = await env.DB.prepare(
      `SELECT id, user_id, nickname, type, detail, status, admin_note, due_at, created_at, updated_at, resolved_at
       FROM privacy_requests WHERE status NOT IN ('received','in_progress')
       ORDER BY id DESC LIMIT 50`,
    ).all();
    // 인증 감사 기록(Supabase audit_logs). 연결 전에는 빈 목록으로 정직하게 둔다.
    let authAudit: any[] = [];
    if (supabaseAdminConfigured(env)) {
      const auditResult = await supabaseJson(
        env,
        '/rest/v1/audit_logs?select=action,result,created_at&order=created_at.desc&limit=50',
        { serviceRole: true },
      ).catch(() => null);
      if (auditResult && auditResult.status < 300 && Array.isArray(auditResult.data)) {
        authAudit = auditResult.data;
      }
    }
    await purgeExpiredWinnerInfo(env);
    const draws = await env.DB.prepare(
      `SELECT d.*, c.title AS campaign_title, c.slug AS campaign_slug
       FROM campaign_draws d JOIN campaigns c ON c.id = d.campaign_id
       ORDER BY d.id DESC LIMIT 50`,
    ).all();
    const winners = await env.DB.prepare(
      `SELECT w.id, w.draw_id, w.campaign_id, w.nickname, w.rank, w.kind, w.status,
              w.info_deadline_at, c.title AS campaign_title,
              (SELECT COUNT(*) FROM winner_info i WHERE i.winner_id = w.id AND i.ciphertext IS NOT NULL) AS info_submitted,
              (SELECT i.purge_after FROM winner_info i WHERE i.winner_id = w.id) AS info_purge_after
       FROM campaign_winners w JOIN campaigns c ON c.id = w.campaign_id
       ORDER BY w.id DESC LIMIT 200`,
    ).all();
    const members = await listMembers(env, context.request);
    return json({
      ok: true,
      campaigns: campaigns.results ?? [],
      reports: reports.map((row: any) => ({
        ...row,
        target_body: String(row.target_body ?? '').slice(0, 500),
      })),
      members,
      // 시드는 실행 뒤에만 관리자 화면에도 보여준다. 동결 중에는 해시만 본다.
      draws: (draws.results ?? []).map((row: any) => ({
        ...row, seed: row.status === 'drawn' ? row.seed : null,
      })),
      winners: (winners.results ?? []).map((row: any) => ({
        ...row, nickname: maskNickname(row.nickname), info_submitted: Boolean(row.info_submitted),
      })),
      actions: actionRows.slice(0, 50),
      nextAuditBefore,
      privacyRequests: [...(openPrivacy.results ?? []), ...(closedPrivacy.results ?? [])],
      authAudit,
      mail: { configured: mailConfigured(env), counts: await mailOutboxCounts(env) },
      readiness: await launchReadiness(env),
    });
  } catch (error) {
    return serverError(error);
  }
}

async function saveCampaign(env: Env, adminSub: string, body: any): Promise<Response> {
  const checked = validateCampaign(body);
  if (!checked.value) return fail(400, 'invalid_campaign', checked.error);
  const value = checked.value;
  const id = positiveId(body?.id);
  try {
    if (id) {
      const existing = await env.DB.prepare(
        `SELECT c.*,
          (SELECT COUNT(*) FROM campaign_entries e WHERE e.campaign_id = c.id) AS entry_total
         FROM campaigns c WHERE c.id = ?`,
      ).bind(id).first();
      if (!existing) return fail(404, 'campaign_not_found', '캠페인을 찾을 수 없습니다.');
      if (value.status === 'open' && existing.status !== 'open') {
        const draw = await env.DB.prepare(
          "SELECT id FROM campaign_draws WHERE campaign_id = ? AND status IN ('frozen','drawn') LIMIT 1",
        ).bind(id).first();
        if (draw) return fail(409, 'campaign_drawn_reopen', '추첨이 동결된 캠페인은 다시 열 수 없습니다.');
      }
      if (existing.slug !== value.slug) {
        return fail(400, 'campaign_slug_immutable', '등록한 캠페인의 주소는 바꿀 수 없습니다.');
      }
      if (Number(existing.entry_total ?? 0) > 0) {
        const coreChanged = existing.kind !== value.kind
          || String(existing.reward ?? '') !== value.reward
          || String(existing.official_url ?? '') !== String(value.officialUrl ?? '')
          || Number(existing.minimum_age ?? 14) !== value.minimumAge
          || String(existing.starts_at ?? '') !== String(value.startsAt ?? '')
          || String(existing.ends_at ?? '') !== String(value.endsAt ?? '')
          || Number(existing.winner_count ?? 0) !== value.winnerCount
          || Number(existing.reserve_count ?? 0) !== value.reserveCount
          || Number(existing.prize_value_krw ?? 0) !== value.prizeValueKrw;
        if (coreChanged) {
          return fail(409, 'campaign_terms_locked', '신청자가 있는 캠페인은 종류·보상·공식 페이지·연령·기간·당첨자 수를 바꿀 수 없습니다.');
        }
      }
      await env.DB.prepare(
        `UPDATE campaigns SET kind = ?, title = ?, game_slug = ?, game_name = ?,
          description = ?, reward = ?, official_url = ?, starts_at = ?, ends_at = ?,
          minimum_age = ?, status = ?, winner_count = ?, reserve_count = ?,
          prize_value_krw = ?, updated_at = datetime('now') WHERE id = ?`,
      ).bind(
        value.kind, value.title, value.gameSlug, value.gameName, value.description,
        value.reward, value.officialUrl, value.startsAt, value.endsAt,
        value.minimumAge, value.status, value.winnerCount, value.reserveCount,
        value.prizeValueKrw, id,
      ).run();
      const recorded = await recordActionSafe(env, adminSub, 'campaign_update', 'campaign', id, `${value.kind}:${value.status}`);
      return json({ ok: true, id, message: '캠페인을 수정했습니다.', ...auditWarning(recorded) });
    }
    const row = await env.DB.prepare(
      `INSERT INTO campaigns
        (slug, kind, title, game_slug, game_name, description, reward, official_url,
         starts_at, ends_at, minimum_age, status, winner_count, reserve_count, prize_value_krw, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
    ).bind(
      value.slug, value.kind, value.title, value.gameSlug, value.gameName,
      value.description, value.reward, value.officialUrl, value.startsAt,
      value.endsAt, value.minimumAge, value.status, value.winnerCount, value.reserveCount,
      value.prizeValueKrw,
    ).first();
    const recorded = await recordActionSafe(env, adminSub, 'campaign_create', 'campaign', row.id, `${value.kind}:${value.status}`);
    return json({ ok: true, id: Number(row.id), message: '캠페인을 등록했습니다.', ...auditWarning(recorded) }, 201);
  } catch (error: any) {
    if (/unique|constraint/i.test(String(error?.message ?? error))) {
      return fail(409, 'campaign_slug_conflict', '이미 쓰는 캠페인 주소입니다.');
    }
    throw error;
  }
}

async function closeCampaign(env: Env, adminSub: string, body: any): Promise<Response> {
  const id = positiveId(body?.id);
  if (!id) return fail(400, 'invalid_campaign', '캠페인을 선택하세요.');
  const result = await env.DB.prepare(
    "UPDATE campaigns SET status = 'closed', updated_at = datetime('now') WHERE id = ? AND status != 'closed'",
  ).bind(id).run();
  if (!result?.meta?.changes) return fail(404, 'campaign_not_found', '종료할 캠페인을 찾을 수 없습니다.');
  const recorded = await recordActionSafe(env, adminSub, 'campaign_close', 'campaign', id);
  return json({ ok: true, id, message: '캠페인을 종료했습니다.', ...auditWarning(recorded) });
}

async function handleReport(env: Env, adminSub: string, body: any): Promise<Response> {
  const targetType = body?.targetType === 'comment' ? 'comment' : body?.targetType === 'post' ? 'post' : '';
  const targetId = positiveId(body?.targetId);
  const decision = cleanString(body?.decision, 20);
  const note = cleanText(body?.note, 500);
  if (!targetType || !targetId) return fail(400, 'invalid_report', '신고 대상을 선택하세요.');
  if (!['hide', 'restore', 'reject', 'delete'].includes(decision)) {
    return fail(400, 'invalid_report_decision', '처리 방식을 선택하세요.');
  }
  const table = targetType === 'post' ? 'portal_posts' : 'portal_comments';
  const target = await env.DB.prepare(`SELECT id, author_id, status, hidden_by FROM ${table} WHERE id = ?`)
    .bind(targetId).first();
  if (!target) return fail(404, 'report_target_not_found', '신고 대상을 찾을 수 없습니다.');
  const openCount = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM portal_reports WHERE target_type = ? AND target_id = ? AND status = 'open'",
  ).bind(targetType, targetId).first();
  const hasOpenReports = Number(openCount?.total ?? 0) > 0;
  // 처리 완료 뒤에는 숨김 복원만 허용한다. 신고 없는 임의 숨김·삭제는 막는다.
  if (!hasOpenReports && !(decision === 'restore' && target.status === 'hidden')) {
    return fail(409, 'report_already_handled', '이미 처리한 신고입니다.');
  }
  if (target.status === 'deleted' && decision !== 'reject') {
    return fail(409, 'report_target_deleted', '삭제된 글은 이 방식으로 처리할 수 없습니다.');
  }

  const updatedAt = targetType === 'post' ? ", updated_at = datetime('now')" : '';
  if (decision === 'hide') {
    await env.DB.prepare(`UPDATE ${table} SET status = 'hidden', hidden_by = 'admin'${updatedAt} WHERE id = ?`)
      .bind(targetId).run();
  } else if (decision === 'restore') {
    if (target.status !== 'hidden') return fail(409, 'report_target_not_hidden', '숨김 상태인 글만 복원할 수 있습니다.');
    await env.DB.prepare(`UPDATE ${table} SET status = 'published', hidden_by = NULL${updatedAt} WHERE id = ?`)
      .bind(targetId).run();
  } else if (decision === 'reject') {
    // 신고를 기각하면 자동 숨김은 되돌린다. 관리자가 직접 숨긴 글은 유지한다.
    if (target.status === 'hidden' && target.hidden_by === 'auto_report') {
      await env.DB.prepare(`UPDATE ${table} SET status = 'published', hidden_by = NULL${updatedAt} WHERE id = ?`)
        .bind(targetId).run();
    }
  } else if (decision === 'delete') {
    await env.DB.prepare(`UPDATE ${table} SET status = 'deleted', hidden_by = NULL${updatedAt} WHERE id = ?`)
      .bind(targetId).run();
  }

  const reportStatus = decision === 'reject' ? 'rejected' : 'resolved';
  await env.DB.prepare(
    `UPDATE portal_reports
     SET status = ?, resolution = ?, resolved_by = ?, resolved_at = datetime('now')
     WHERE target_type = ? AND target_id = ? AND status = 'open'`,
  ).bind(reportStatus, decision, adminSub, targetType, targetId).run();
  const recorded = await recordActionSafe(env, adminSub, `report_${decision}`, targetType, targetId, note);
  return json({ ok: true, message: '신고를 처리했습니다.', ...auditWarning(recorded) });
}

async function setAuthBan(env: Env, userId: string, banDuration: string): Promise<boolean> {
  const result = await supabaseJson(env, `/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    serviceRole: true,
    body: JSON.stringify({ ban_duration: banDuration }),
  }).catch(() => null);
  return Boolean(result && result.status < 300);
}

async function patchProfile(env: Env, userId: string, values: Record<string, unknown>): Promise<boolean> {
  const result = await supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    serviceRole: true,
    headers: { prefer: 'return=representation' },
    body: JSON.stringify({ ...values, updated_at: new Date().toISOString() }),
  }).catch(() => null);
  return Boolean(result && result.status < 300 && Array.isArray(result.data) && result.data.length === 1);
}

async function handleMember(env: Env, adminSub: string, body: any): Promise<Response> {
  if (!supabaseAdminConfigured(env)) {
    return fail(503, 'member_admin_unavailable', 'Supabase 연결 뒤 회원 관리를 사용할 수 있습니다.');
  }
  const userId = cleanString(body?.userId, 80);
  const decision = cleanString(body?.decision, 20);
  const reason = cleanText(body?.reason, 500);
  const days = Number(body?.days ?? 0);
  if (!UUID_RE.test(userId)) return fail(400, 'invalid_member', '회원을 선택하세요.');
  if (!['suspend', 'unsuspend', 'rename', 'reset_password', 'withdraw'].includes(decision)) return fail(400, 'invalid_member_decision', '처리 방식을 선택하세요.');

  const profileResult = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,nickname,status,suspended_until,suspension_reason`,
    { serviceRole: true },
  );
  const profile = Array.isArray(profileResult.data) ? profileResult.data[0] : null;
  if (profileResult.status >= 300 || !profile) return fail(404, 'member_not_found', '회원을 찾을 수 없습니다.');
  if (profile.status === 'withdrawn' && decision !== 'withdraw') {
    return fail(409, 'member_withdrawn', '탈퇴한 회원은 처리할 수 없습니다.');
  }

  const roleResult = await supabaseJson(
    env,
    `/rest/v1/user_roles?user_id=eq.${encodeURIComponent(userId)}&select=role`,
    { serviceRole: true },
  );
  const role = Array.isArray(roleResult.data) ? roleResult.data[0]?.role : 'member';
  if (roleResult.status >= 300) return fail(503, 'member_admin_unavailable', '회원 권한을 확인하지 못했습니다.');
  if (role === 'admin' || role === 'operator') {
    return fail(403, 'protected_member', '운영자·관리자 계정은 이 화면에서 처리할 수 없습니다.');
  }

  if (decision === 'rename') {
    if (reason.length < 2) return fail(400, 'member_reason_required', '처리 사유를 입력하세요.');
    const checked = validateNickname(body?.nickname);
    if (!checked.ok) return fail(400, 'invalid_nickname', checked.error);
    const nickname = checked.nickname!;
    if (nickname.toLowerCase() === String(profile.nickname ?? '').toLowerCase()) {
      return fail(400, 'nickname_unchanged', '지금 닉네임과 같습니다.');
    }
    const key = nickname.toLowerCase();
    const dup = await supabaseJson(
      env,
      `/rest/v1/profiles?or=(nickname_key.eq.${encodeURIComponent(key)},nickname.eq.${encodeURIComponent(nickname)})&select=id`,
      { serviceRole: true },
    ).catch(() => null);
    if (!dup || dup.status >= 300 || !Array.isArray(dup.data)) {
      return fail(503, 'member_rename_failed', '닉네임 중복을 확인하지 못했습니다.');
    }
    if (dup.data.some((row: any) => String(row?.id ?? '') !== userId)) {
      return fail(409, 'nickname_taken', '이미 사용 중인 닉네임입니다.');
    }
    const now = new Date().toISOString();
    const patched = await supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      serviceRole: true,
      headers: { prefer: 'return=representation' },
      body: JSON.stringify({ nickname, nickname_key: key, nickname_changed_at: now, updated_at: now }),
    }).catch(() => null);
    if (!patched || patched.status >= 300 || !Array.isArray(patched.data) || patched.data.length !== 1) {
      if (patched?.status === 409) return fail(409, 'nickname_taken', '이미 사용 중인 닉네임입니다.');
      return fail(503, 'member_rename_failed', '닉네임을 바꾸지 못했습니다.');
    }
    // 이미 쓴 글과 댓글의 표시 이름도 함께 바꾼다.
    await env.DB.prepare('UPDATE portal_posts SET author_nickname = ? WHERE author_id = ?')
      .bind(nickname, userId).run().catch(() => null);
    await env.DB.prepare('UPDATE portal_comments SET author_nickname = ? WHERE author_id = ?')
      .bind(nickname, userId).run().catch(() => null);
    const recorded = await recordActionSafe(env, adminSub, 'member_rename', 'member', userId,
      `${String(profile.nickname ?? '')} -> ${nickname}: ${reason}`);
    await auditLog(env, 'member_rename', userId, 'succeeded');
    return json({ ok: true, message: `닉네임을 ${nickname}(으)로 바꿨습니다.`, ...auditWarning(recorded) });
  }

  if (decision === 'reset_password') {
    // 관리자는 비밀번호를 보거나 정하지 않는다. 회원 본인 메일로 재설정 링크만 보낸다.
    const rate = await consumeRateLimit(env, [
      { scope: 'admin-reset-user', value: userId, limit: 3, windowSeconds: 3600 },
      { scope: 'admin-reset-admin', value: adminSub, limit: 20, windowSeconds: 3600 },
    ]);
    if (!rate.ok) return fail(429, 'member_reset_rate_limited', '재설정 메일을 너무 자주 보냈습니다. 잠시 뒤 다시 시도하세요.');
    const userResult = await supabaseJson(env, `/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      serviceRole: true,
    }).catch(() => null);
    const email = String(userResult?.data?.email ?? '');
    if (!userResult || userResult.status >= 300 || !email) {
      return fail(503, 'member_reset_failed', '회원 이메일을 확인하지 못했습니다.');
    }
    const redirectTo = `${authSiteOrigin(env)}/auth/callback/?type=recovery`;
    const sent = await supabaseJson(env, `/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
      method: 'POST',
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (!sent || sent.status >= 300) {
      return fail(503, 'member_reset_failed', '비밀번호 재설정 메일을 보내지 못했습니다.');
    }
    const recorded = await recordActionSafe(env, adminSub, 'member_password_reset', 'member', userId, reason);
    await auditLog(env, 'member_password_reset', userId, 'sent');
    return json({ ok: true, message: '회원 이메일로 비밀번호 재설정 메일을 보냈습니다.', ...auditWarning(recorded) });
  }

  if (decision === 'withdraw') {
    if (reason.length < 2) return fail(400, 'member_reason_required', '처리 사유를 입력하세요.');
    const result = await withdrawMember(
      env, userId, String(profile.nickname ?? ''), String(profile.status ?? 'active'),
    );
    if (!result.ok && result.stage !== 'delete') {
      await recordActionSafe(env, adminSub, 'member_withdraw_failed', 'member', userId, `${result.stage}:${reason}`);
      return fail(503, 'member_withdraw_failed', '회원 탈퇴를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.');
    }
    const recorded = await recordActionSafe(env, adminSub, 'member_withdraw', 'member', userId,
      `${result.ok ? 'succeeded' : 'locked_delete_failed'}:${reason}`);
    await auditLog(env, 'member_withdraw', userId, result.ok ? 'succeeded' : 'locked_delete_failed');
    if (!result.ok) {
      return json({
        ok: false,
        error: '계정 이용은 중단됐지만 삭제 확인이 끝나지 않았습니다. 다시 눌러 마무리하세요.',
        code: 'withdraw_cleanup_pending',
        ...auditWarning(recorded),
      }, 500);
    }
    return json({ ok: true, message: '회원 탈퇴를 처리했습니다.', ...auditWarning(recorded) });
  }

  if (decision === 'suspend') {
    if (reason.length < 2) return fail(400, 'suspension_reason_required', '제재 사유를 입력하세요.');
    if (![1, 7, 30, 0].includes(days)) return fail(400, 'invalid_suspension_days', '제재 기간을 선택하세요.');
    const until = days ? new Date(Date.now() + days * 86400000).toISOString() : null;
    if (suspensionActive(profile.status, profile.suspended_until)) {
      const currentUntil = profile.suspended_until ? Date.parse(profile.suspended_until) : Number.POSITIVE_INFINITY;
      const nextUntil = until ? Date.parse(until) : Number.POSITIVE_INFINITY;
      if (nextUntil <= currentUntil) {
        return fail(409, 'suspension_not_extended', '이미 제재 중입니다. 기간을 늘릴 때만 다시 제재할 수 있습니다.');
      }
    }
    const banDuration = days ? `${days * 24}h` : '876000h';
    // 인증 차단을 먼저 걸고 프로필 상태를 바꾼다. 뒤 단계가 실패하면 차단을 되돌린다.
    if (!(await setAuthBan(env, userId, banDuration))) {
      return fail(503, 'member_suspend_failed', '회원 인증 차단을 적용하지 못했습니다.');
    }
    const patched = await patchProfile(env, userId, {
      status: 'suspended',
      suspended_until: until,
      suspension_reason: reason,
    });
    if (!patched) {
      const rolledBack = await setAuthBan(env, userId, 'none');
      await recordActionSafe(env, adminSub, 'member_suspend_rollback_failed', 'member', userId, rolledBack ? 'rolled_back' : 'auth_ban_remains');
      return fail(
        503,
        'member_suspend_failed',
        rolledBack
          ? '회원 제재 상태를 저장하지 못해 인증 차단을 되돌렸습니다.'
          : '회원 제재 상태 저장과 인증 차단 되돌리기가 모두 실패했습니다. 상태 재조정이 필요합니다.',
      );
    }
    await env.DB.prepare(
      "UPDATE campaign_entries SET status = 'invalid', updated_at = datetime('now') WHERE user_id = ? AND status = 'entered'",
    ).bind(userId).run();
    const recorded = await recordActionSafe(env, adminSub, 'member_suspend', 'member', userId, `${days || 'permanent'}:${reason}`);
    await auditLog(env, 'member_suspend', userId, days ? `${days}d` : 'permanent');
    return json({ ok: true, message: '회원을 제재하고 진행 중인 캠페인 신청을 무효로 했습니다.', ...auditWarning(recorded) });
  }

  if (profile.status !== 'suspended') {
    return fail(409, 'member_not_suspended', '제재 중인 회원이 아닙니다.');
  }
  // 해제할 때는 프로필을 먼저 열고 인증 차단을 푼다. 실패하면 다시 정지 상태로 둔다.
  const patched = await patchProfile(env, userId, {
    status: 'active',
    suspended_until: null,
    suspension_reason: null,
  });
  if (!patched) return fail(503, 'member_unsuspend_failed', '회원 제재 해제를 저장하지 못했습니다.');
  if (!(await setAuthBan(env, userId, 'none'))) {
    const rolledBack = await patchProfile(env, userId, {
      status: 'suspended',
      suspended_until: profile.suspended_until ?? null,
      suspension_reason: profile.suspension_reason ?? reason ?? '제재 해제 실패로 상태 복원',
    });
    await recordActionSafe(env, adminSub, 'member_unsuspend_rollback_failed', 'member', userId, rolledBack ? 'rolled_back' : 'profile_active_auth_ban_remains');
    return fail(
      503,
      'member_unsuspend_failed',
      rolledBack
        ? '회원 인증 차단을 풀지 못해 제재 상태를 유지했습니다.'
        : '회원 인증 차단 해제와 제재 상태 복원이 모두 실패했습니다. 상태 재조정이 필요합니다.',
    );
  }
  const recorded = await recordActionSafe(env, adminSub, 'member_unsuspend', 'member', userId, reason);
  await auditLog(env, 'member_unsuspend', userId, 'active');
  return json({ ok: true, message: '회원 제재를 해제했습니다. 무효가 된 캠페인 신청은 다시 신청할 수 있습니다.', ...auditWarning(recorded) });
}


// 당첨 안내 메일 적재. 발송이 비활성이면 아무것도 하지 않는다(수신자 주소를
// 보관하지 않는다). 이메일은 Supabase Auth 원본에서 서버 전용 키로만 조회한다.
async function queueWinnerMail(env: Env, winners: any[], campaignTitle: string, kind: 'winner' | 'reserve_promoted'): Promise<number> {
  if (!mailConfigured(env) || !supabaseAdminConfigured(env)) return 0;
  let queued = 0;
  for (const winner of winners) {
    if (!UUID_RE.test(String(winner.user_id ?? ''))) continue;
    const result = await supabaseJson(
      env,
      `/auth/v1/admin/users/${encodeURIComponent(String(winner.user_id))}`,
      { serviceRole: true },
    ).catch(() => null);
    const email = String(result?.data?.email ?? '');
    if (!result || result.status >= 300 || !email) continue;
    const deadline = winner.info_deadline_at
      ? new Date(winner.info_deadline_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })
      : '';
    const rendered = renderMail(kind, {
      nickname: String(winner.nickname ?? ''),
      campaignTitle,
      deadline,
      actionUrl: 'https://metaspecdaily.com/events/',
    });
    if (await enqueueMail(env, `draw:${winner.draw_id}:winner:${winner.id}:${kind}`, kind, email, rendered, String(winner.user_id))) {
      queued += 1;
    }
  }
  return queued;
}

async function handleDraw(env: Env, adminSub: string, body: any): Promise<Response> {
  const action = cleanString(body?.action, 40);
  const note = cleanText(body?.note, 500);
  await purgeExpiredWinnerInfo(env);
  if (action === 'draw_freeze' || action === 'draw_redraw') {
    const campaignId = positiveId(body?.campaignId);
    if (!campaignId) return fail(400, 'invalid_campaign', '캠페인을 선택하세요.');
    const campaign = await env.DB.prepare('SELECT * FROM campaigns WHERE id = ?').bind(campaignId).first();
    if (!campaign) return fail(404, 'campaign_not_found', '캠페인을 찾을 수 없습니다.');
    if (campaign.kind !== 'event') return fail(400, 'draw_event_only', '추첨은 이벤트 캠페인만 할 수 있습니다.');
    const ended = campaign.status === 'closed'
      || (campaign.ends_at && Date.parse(campaign.ends_at) <= Date.now());
    if (!ended) return fail(409, 'draw_not_ended', '신청이 마감된 뒤에만 추첨을 동결할 수 있습니다.');
    let redrawSnapshot: any[] = [];
    const active = await env.DB.prepare(
      "SELECT * FROM campaign_draws WHERE campaign_id = ? AND status IN ('frozen','drawn') ORDER BY attempt_no DESC LIMIT 1",
    ).bind(campaignId).first();
    if (action === 'draw_freeze' && active) {
      return fail(409, 'draw_already_exists', '이미 동결했거나 실행한 추첨이 있습니다. 재추첨을 쓰세요.');
    }
    if (action === 'draw_redraw') {
      if (note.length < 2) return fail(400, 'redraw_reason_required', '재추첨 사유를 입력하세요.');
      if (!active) return fail(409, 'draw_not_found', '재추첨할 기존 추첨이 없습니다.');
      const submitted = await env.DB.prepare(
        `SELECT COUNT(*) AS total FROM campaign_winners w
         JOIN winner_info i ON i.winner_id = w.id AND i.ciphertext IS NOT NULL
         WHERE w.draw_id = ?`,
      ).bind(active.id).first();
      if (Number(submitted?.total ?? 0) > 0) {
        return fail(409, 'redraw_info_submitted', '당첨자 정보가 접수된 추첨은 재추첨할 수 없습니다. 정보를 먼저 파기하세요.');
      }
      const completed = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM campaign_winners WHERE draw_id = ? AND status = 'completed'",
      ).bind(active.id).first();
      if (Number(completed?.total ?? 0) > 0) {
        return fail(409, 'redraw_completed', '경품 발송이 완료된 추첨은 재추첨할 수 없습니다.');
      }
      const priorWinners = await env.DB.prepare(
        'SELECT id, status FROM campaign_winners WHERE draw_id = ?',
      ).bind(active.id).all();
      redrawSnapshot = priorWinners.results ?? [];
      const superseded = await env.DB.prepare(
        "UPDATE campaign_draws SET status = 'superseded' WHERE id = ? AND status = ?",
      ).bind(active.id, active.status).run();
      if (!superseded?.meta?.changes) {
        return fail(409, 'draw_already_handled', '이미 처리된 추첨입니다. 새로고침해 확인하세요.');
      }
      await cancelQueuedMail(env, { dedupePrefix: `draw:${active.id}:` });
      await env.DB.prepare(
        "UPDATE campaign_winners SET status = 'forfeited', updated_at = datetime('now') WHERE draw_id = ? AND status IN ('selected','reserve','info_submitted')",
      ).bind(active.id).run();
    }
    const frozen = await freezeDraw(env, campaign, action === 'draw_redraw' ? note : '');
    if (!frozen.draw) {
      if (action === 'draw_redraw' && active) {
        // 새 동결이 실패하면 이전 추첨과 당첨자 상태를 되돌린다.
        await env.DB.prepare("UPDATE campaign_draws SET status = ? WHERE id = ?").bind(active.status, active.id).run().catch(() => null);
        // 원래 상태 그대로 되돌린다. 포기·만료됐던 당첨자를 부활시키지 않는다.
        for (const prior of redrawSnapshot) {
          await env.DB.prepare(
            "UPDATE campaign_winners SET status = ?, updated_at = datetime('now') WHERE id = ?",
          ).bind(prior.status, prior.id).run().catch(() => null);
        }
      }
      return fail(frozen.status ?? 400, 'draw_freeze_failed', frozen.error);
    }
    const recorded = await recordActionSafe(env, adminSub, action, 'campaign', campaignId,
      `attempt:${frozen.draw.attempt_no} entrants:${frozen.draw.entrant_count}${note ? ` ${note}` : ''}`);
    return json({
      ok: true,
      message: `추첨을 동결했습니다. 응모 ${frozen.draw.entrant_count}명, 응모자 해시와 시드 해시가 공개됩니다.`,
      drawId: Number(frozen.draw.id),
      ...auditWarning(recorded),
    });
  }
  if (action === 'draw_execute' || action === 'draw_cancel') {
    const drawId = positiveId(body?.drawId);
    if (!drawId) return fail(400, 'invalid_draw', '추첨을 선택하세요.');
    const draw = await env.DB.prepare('SELECT * FROM campaign_draws WHERE id = ?').bind(drawId).first();
    if (!draw || draw.status !== 'frozen') return fail(409, 'draw_not_frozen', '동결 상태인 추첨만 실행하거나 취소할 수 있습니다.');
    if (action === 'draw_cancel') {
      await env.DB.prepare("UPDATE campaign_draws SET status = 'cancelled' WHERE id = ? AND status = 'frozen'").bind(drawId).run();
      const recorded = await recordActionSafe(env, adminSub, action, 'campaign', draw.campaign_id, note);
      return json({ ok: true, message: '추첨 동결을 취소했습니다.', ...auditWarning(recorded) });
    }
    const executed = await executeDraw(env, draw);
    if (!executed.winners) return fail(executed.status ?? 400, 'draw_execute_failed', executed.error);
    const campaign = await env.DB.prepare('SELECT title FROM campaigns WHERE id = ?').bind(draw.campaign_id).first();
    const selected = await env.DB.prepare(
      "SELECT * FROM campaign_winners WHERE draw_id = ? AND kind = 'winner' AND status = 'selected'",
    ).bind(drawId).all();
    const mailQueued = await queueWinnerMail(env, selected.results ?? [], String(campaign?.title ?? ''), 'winner');
    const recorded = await recordActionSafe(env, adminSub, action, 'campaign', draw.campaign_id,
      `attempt:${draw.attempt_no} winners:${executed.winners.length}`);
    return json({
      ok: true,
      message: `추첨을 실행했습니다. 당첨·예비 ${executed.winners.length}명을 선정했고 시드가 공개됩니다.${mailQueued ? ` 당첨 안내 메일 ${mailQueued}건을 큐에 넣었습니다.` : ''}`,
      ...auditWarning(recorded),
    });
  }
  if (action === 'winner_forfeit' || action === 'winner_expire' || action === 'winner_complete'
    || action === 'winner_info_view' || action === 'winner_info_purge') {
    const winnerId = positiveId(body?.winnerId);
    if (!winnerId) return fail(400, 'invalid_winner', '당첨자를 선택하세요.');
    const winner = await env.DB.prepare(
      `SELECT w.*, d.status AS draw_status FROM campaign_winners w
       JOIN campaign_draws d ON d.id = w.draw_id WHERE w.id = ?`,
    ).bind(winnerId).first();
    if (winner && winner.draw_status !== 'drawn' && action !== 'winner_info_purge') {
      return fail(409, 'winner_draw_invalid', '대체·취소된 추첨의 당첨자는 처리할 수 없습니다.');
    }
    if (!winner) return fail(404, 'winner_not_found', '당첨자를 찾을 수 없습니다.');
    if (action === 'winner_info_view') {
      const info = await env.DB.prepare('SELECT * FROM winner_info WHERE winner_id = ?').bind(winnerId).first();
      if (!info?.ciphertext) return fail(404, 'winner_info_not_found', '접수된 당첨자 정보가 없거나 이미 파기됐습니다.');
      const decrypted = await decryptWinnerInfo(env, winnerId, winner.campaign_id, info.ciphertext, info.iv);
      if (!decrypted) return fail(503, 'winner_info_unavailable', '당첨자 정보를 복호화하지 못했습니다. 암호화 키를 확인하세요.');
      // 열람 이력이 남지 않으면 평문을 내보내지 않는다.
      const recorded = await recordActionSafe(env, adminSub, action, 'winner', winnerId, 'viewed');
      if (!recorded) return fail(503, 'audit_unavailable', '열람 이력을 남기지 못해 정보를 표시하지 않습니다.');
      return json({ ok: true, info: decrypted, purgeAfter: info.purge_after });
    }
    if (action === 'winner_info_purge') {
      const result = await env.DB.prepare(
        `UPDATE winner_info SET ciphertext = NULL, iv = NULL, purged_at = datetime('now')
         WHERE winner_id = ? AND ciphertext IS NOT NULL`,
      ).bind(winnerId).run();
      if (!result?.meta?.changes) return fail(404, 'winner_info_not_found', '파기할 당첨자 정보가 없습니다.');
      const recorded = await recordActionSafe(env, adminSub, action, 'winner', winnerId, note);
      return json({ ok: true, message: '당첨자 정보를 파기했습니다.', ...auditWarning(recorded) });
    }
    if (action === 'winner_complete') {
      if (winner.status !== 'info_submitted') return fail(409, 'winner_not_submitted', '정보가 접수된 당첨자만 완료 처리할 수 있습니다.');
      await env.DB.prepare(
        "UPDATE campaign_winners SET status = 'completed', updated_at = datetime('now') WHERE id = ?",
      ).bind(winnerId).run();
      const recorded = await recordActionSafe(env, adminSub, action, 'winner', winnerId, note);
      return json({ ok: true, message: '경품 발송 완료로 처리했습니다. 정보는 보관 기한 뒤 파기됩니다.', ...auditWarning(recorded) });
    }
    // 포기·기한 만료: 예비 당첨자를 승격한다.
    const allowedStatuses = action === 'winner_expire' ? ['selected'] : ['selected', 'info_submitted'];
    if (winner.kind !== 'winner' || !allowedStatuses.includes(winner.status)) {
      return fail(409, 'winner_not_active',
        action === 'winner_expire'
          ? '정보를 제출하지 않은 당첨자만 기한 만료로 처리할 수 있습니다.'
          : '진행 중인 당첨자만 처리할 수 있습니다.');
    }
    if (action === 'winner_expire'
      && !(winner.info_deadline_at && Date.parse(winner.info_deadline_at) < Date.now())) {
      return fail(409, 'winner_not_overdue', '정보 제출 기한이 지나지 않았습니다.');
    }
    const nextStatus = action === 'winner_expire' ? 'expired' : 'forfeited';
    const changed = await env.DB.prepare(
      "UPDATE campaign_winners SET status = ?, updated_at = datetime('now') WHERE id = ? AND status = ?",
    ).bind(nextStatus, winnerId, winner.status).run();
    if (!changed?.meta?.changes) return fail(409, 'winner_already_handled', '이미 처리된 당첨자입니다.');
    await cancelQueuedMail(env, { dedupePrefix: `draw:${winner.draw_id}:winner:${winnerId}:` });
    await env.DB.prepare(
      `UPDATE winner_info SET ciphertext = NULL, iv = NULL, purged_at = datetime('now')
       WHERE winner_id = ? AND ciphertext IS NOT NULL`,
    ).bind(winnerId).run();
    const promoted = await promoteReserve(env, winner.campaign_id, winner.draw_id);
    if (promoted) {
      const campaign = await env.DB.prepare('SELECT title FROM campaigns WHERE id = ?').bind(winner.campaign_id).first();
      await queueWinnerMail(env, [promoted], String(campaign?.title ?? ''), 'reserve_promoted');
    }
    const recorded = await recordActionSafe(env, adminSub, action, 'winner', winnerId,
      `${note}${promoted ? ' promoted_reserve' : ' no_reserve'}`);
    return json({
      ok: true,
      message: promoted ? '처리했고 예비 당첨자를 승격했습니다.' : '처리했습니다. 승격할 예비 당첨자가 없습니다.',
      ...auditWarning(recorded),
    });
  }
  return fail(400, 'unknown_action', '알 수 없는 작업입니다.');
}

async function handlePrivacyRequest(env: Env, adminSub: string, body: any): Promise<Response> {
  const id = positiveId(body?.id);
  const status = ['in_progress', 'completed', 'rejected'].includes(body?.status) ? body.status : '';
  const note = cleanText(body?.note, 1000);
  if (!id || !status) return fail(400, 'invalid_privacy_request', '요구와 처리 상태를 확인하세요.');
  if ((status === 'completed' || status === 'rejected') && note.length < 2) {
    return fail(400, 'privacy_note_required', '완료·반려 사유를 회원에게 보일 문구로 적어 주세요.');
  }
  const existing = await env.DB.prepare(
    'SELECT id, user_id, type, status FROM privacy_requests WHERE id = ?',
  ).bind(id).first();
  if (!existing) return fail(404, 'privacy_request_not_found', '요구를 찾을 수 없습니다.');
  if (existing.status === 'completed' || existing.status === 'rejected') {
    return fail(409, 'privacy_request_closed', '이미 처리가 끝난 요구입니다.');
  }
  if (status === 'in_progress' && existing.status !== 'received') {
    return fail(409, 'privacy_request_transition', '접수된 요구만 처리 중으로 바꿀 수 있습니다.');
  }
  // 상태 전이·처리정지 반영·삭제 조치·감사 이력을 한 batch로 묶는다.
  // 후속 조치는 전이가 실제로 적용된 경우에만 실행되도록 조건을 붙인다.
  const applied = `EXISTS (SELECT 1 FROM privacy_requests
    WHERE id = ? AND status = ? AND admin_note = ?
      AND updated_at >= datetime('now', '-2 minutes'))`;
  const statements: any[] = [
    env.DB.prepare(
      `UPDATE privacy_requests
       SET status = ?, admin_note = ?, updated_at = datetime('now'),
           resolved_at = CASE WHEN ? IN ('completed','rejected') THEN datetime('now') ELSE resolved_at END
       WHERE id = ? AND status = ?`,
    ).bind(status, note, status, id, existing.status),
  ];
  if (status === 'completed' && (existing.type === 'restriction' || existing.type === 'restriction_release')) {
    statements.push(env.DB.prepare(
      `INSERT INTO member_privacy_controls (user_id, processing_restricted, updated_at)
       SELECT ?, ?, datetime('now') WHERE ${applied}
       ON CONFLICT(user_id) DO UPDATE SET processing_restricted = excluded.processing_restricted,
         updated_at = datetime('now')`,
    ).bind(existing.user_id, existing.type === 'restriction' ? 1 : 0, id, status, note));
  }
  if (status === 'completed' && existing.type === 'deletion') {
    // 삭제 요구 완료는 표시만으로 끝내지 않는다. 활동 연결을 끊고
    // 신청·관심·알림·추천을 지우며 당첨자 정보 암호문을 파기한다.
    // 계정 자체 삭제는 회원 탈퇴 또는 운영자 마무리로 이어진다.
    const deletionSql = [
      `UPDATE portal_posts SET author_id = NULL, author_nickname = '삭제된 회원'
       WHERE author_id = ? AND ${applied}`,
      `UPDATE portal_comments SET author_id = NULL, author_nickname = '삭제된 회원'
       WHERE author_id = ? AND ${applied}`,
      `DELETE FROM portal_reactions WHERE user_id = ? AND ${applied}`,
      `DELETE FROM campaign_entries WHERE user_id = ? AND ${applied}`,
      `DELETE FROM member_interest_games WHERE user_id = ? AND ${applied}`,
      `DELETE FROM member_notifications WHERE user_id = ? AND ${applied}`,
      `UPDATE winner_info SET ciphertext = NULL, iv = NULL, purged_at = datetime('now')
       WHERE ciphertext IS NOT NULL AND ${applied}
         AND winner_id IN (SELECT id FROM campaign_winners WHERE user_id = ?)`,
    ];
    for (const sql of deletionSql) {
      const binds = sql.includes('winner_info')
        ? [id, status, note, existing.user_id]
        : [existing.user_id, id, status, note];
      statements.push(env.DB.prepare(sql).bind(...binds));
    }
  }
  statements.push(env.DB.prepare(
    `INSERT INTO portal_admin_actions (admin_sub, action, target_type, target_id, detail)
     SELECT ?, ?, 'privacy_request', ?, ? WHERE ${applied}`,
  ).bind(adminSub, `privacy_${status}`, String(id), `${existing.type}: ${note}`.slice(0, 1000), id, status, note));
  const results = await env.DB.batch(statements);
  if (Number(results?.[0]?.meta?.changes ?? 0) !== 1) {
    return fail(409, 'privacy_request_transition', '요구 상태가 바뀌었습니다. 새로고침해 주세요.');
  }
  const recorded = Number(results?.[results.length - 1]?.meta?.changes ?? 0) === 1;
  if (status === 'completed' && existing.type === 'deletion') {
    await cancelQueuedMail(env, { userId: String(existing.user_id) });
  }
  await auditLog(env, 'privacy_request_handled', String(existing.user_id), `${existing.type}:${status}`);
  return json({ ok: true, message: '개인정보 요구를 처리했습니다.', ...auditWarning(recorded) });
}

export async function onRequestPost(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  const env = context.env as Env;
  try {
    if (!env.DB || !(await ensurePortalSchema(env))) {
      return fail(503, 'portal_db_unavailable', '커뮤니티 데이터베이스를 사용할 수 없습니다.');
    }
    const body = await readJson(context.request);
    if (!body) return fail(400, 'invalid_json', '요청 형식을 확인하세요.');
    if (body.action === 'campaign_save') return saveCampaign(env, auth.sub, body);
    if (body.action === 'campaign_close') return closeCampaign(env, auth.sub, body);
    if (body.action === 'report_handle') return handleReport(env, auth.sub, body);
    if (body.action === 'member_handle') return handleMember(env, auth.sub, body);
    if (body.action === 'privacy_handle') return handlePrivacyRequest(env, auth.sub, body);
    if (body.action === 'mail_flush') {
      const flushed = await flushMailOutbox(env);
      if (!flushed.configured) {
        return fail(503, 'mail_not_configured', '메일 발송이 아직 연결되지 않았습니다. MAIL_ENABLED와 발송 서비스 설정을 확인하세요.');
      }
      const recorded = await recordActionSafe(env, auth.sub, 'mail_flush', 'mail', 'outbox',
        `sent:${flushed.sent} failed:${flushed.failed} pending:${flushed.pending}`);
      return json({
        ok: true,
        message: `메일을 발송했습니다. 성공 ${flushed.sent}건, 실패 ${flushed.failed}건, 남은 큐 ${flushed.pending}건입니다.`,
        ...auditWarning(recorded),
      });
    }
    if (String(body.action).startsWith('draw_') || String(body.action).startsWith('winner_')) {
      return handleDraw(env, auth.sub, body);
    }
    return fail(400, 'unknown_action', '알 수 없는 작업입니다.');
  } catch (error) {
    return serverError(error);
  }
}
