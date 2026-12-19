// 관리자 포털 운영: 캠페인 등록·수정·종료, 신고 처리, 회원 제재.
// 기존 관리자 세션(admin 권한)과 CSRF를 그대로 쓴다. 회원 역할만으로는
// 이 API에 닿을 수 없고, 이메일·비밀번호·연령 원본은 응답에 넣지 않는다.
import { authorize, cleanString, fail, isResponse, json, readJson, serverError, type AdminEnv } from './_lib';
import {
  auditLog,
  supabaseAdminConfigured,
  supabaseJson,
  suspensionActive,
  type AuthEnv,
} from '../auth/_lib';
import { cleanText, ensurePortalSchema, type PortalEnv } from '../portal/_lib';

type Env = AdminEnv & AuthEnv & PortalEnv;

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
    },
  };
}

async function listMembers(env: Env, request: Request) {
  if (!supabaseAdminConfigured(env)) {
    return { configured: false, members: [] as any[] };
  }
  const query = cleanText(new URL(request.url).searchParams.get('memberQuery'), 40)
    .replace(/[%_*,()]/g, '')
    .trim();
  const filter = query ? `&nickname=ilike.*${encodeURIComponent(query)}*` : '';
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
    const actions = await env.DB.prepare(
      'SELECT id, action, target_type, target_id, detail, created_at FROM portal_admin_actions ORDER BY id DESC LIMIT 50',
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
      actions: actions.results ?? [],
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
      if (existing.slug !== value.slug) {
        return fail(400, 'campaign_slug_immutable', '등록한 캠페인의 주소는 바꿀 수 없습니다.');
      }
      if (Number(existing.entry_total ?? 0) > 0) {
        const coreChanged = existing.kind !== value.kind
          || String(existing.reward ?? '') !== value.reward
          || String(existing.official_url ?? '') !== String(value.officialUrl ?? '')
          || Number(existing.minimum_age ?? 14) !== value.minimumAge
          || String(existing.starts_at ?? '') !== String(value.startsAt ?? '')
          || String(existing.ends_at ?? '') !== String(value.endsAt ?? '');
        if (coreChanged) {
          return fail(409, 'campaign_terms_locked', '신청자가 있는 캠페인은 종류·보상·공식 페이지·연령·기간을 바꿀 수 없습니다.');
        }
      }
      await env.DB.prepare(
        `UPDATE campaigns SET kind = ?, title = ?, game_slug = ?, game_name = ?,
          description = ?, reward = ?, official_url = ?, starts_at = ?, ends_at = ?,
          minimum_age = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
      ).bind(
        value.kind, value.title, value.gameSlug, value.gameName, value.description,
        value.reward, value.officialUrl, value.startsAt, value.endsAt,
        value.minimumAge, value.status, id,
      ).run();
      const recorded = await recordActionSafe(env, adminSub, 'campaign_update', 'campaign', id, `${value.kind}:${value.status}`);
      return json({ ok: true, id, message: '캠페인을 수정했습니다.', ...auditWarning(recorded) });
    }
    const row = await env.DB.prepare(
      `INSERT INTO campaigns
        (slug, kind, title, game_slug, game_name, description, reward, official_url,
         starts_at, ends_at, minimum_age, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`,
    ).bind(
      value.slug, value.kind, value.title, value.gameSlug, value.gameName,
      value.description, value.reward, value.officialUrl, value.startsAt,
      value.endsAt, value.minimumAge, value.status,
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
    return fail(503, 'member_admin_unavailable', 'Supabase 연결 뒤 회원 제재를 사용할 수 있습니다.');
  }
  const userId = cleanString(body?.userId, 80);
  const decision = cleanString(body?.decision, 20);
  const reason = cleanText(body?.reason, 500);
  const days = Number(body?.days ?? 0);
  if (!UUID_RE.test(userId)) return fail(400, 'invalid_member', '회원을 선택하세요.');
  if (!['suspend', 'unsuspend'].includes(decision)) return fail(400, 'invalid_member_decision', '처리 방식을 선택하세요.');

  const profileResult = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,nickname,status,suspended_until,suspension_reason`,
    { serviceRole: true },
  );
  const profile = Array.isArray(profileResult.data) ? profileResult.data[0] : null;
  if (profileResult.status >= 300 || !profile) return fail(404, 'member_not_found', '회원을 찾을 수 없습니다.');
  if (profile.status === 'withdrawn') return fail(409, 'member_withdrawn', '탈퇴한 회원은 제재할 수 없습니다.');

  const roleResult = await supabaseJson(
    env,
    `/rest/v1/user_roles?user_id=eq.${encodeURIComponent(userId)}&select=role`,
    { serviceRole: true },
  );
  const role = Array.isArray(roleResult.data) ? roleResult.data[0]?.role : 'member';
  if (roleResult.status >= 300) return fail(503, 'member_admin_unavailable', '회원 권한을 확인하지 못했습니다.');
  if (role === 'admin' || role === 'operator') {
    return fail(403, 'protected_member', '운영자·관리자 계정은 이 화면에서 제재할 수 없습니다.');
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
    return fail(400, 'unknown_action', '알 수 없는 작업입니다.');
  } catch (error) {
    return serverError(error);
  }
}
