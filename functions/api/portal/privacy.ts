// 개인정보 권리 요구(열람·정정·삭제·처리정지·해제) 접수와 내 데이터 내려받기.
//
// 보안 원칙:
// - 본인 세션으로만 접수·조회한다. 다른 회원의 요구는 존재 여부도 알 수 없다.
// - 내려받기는 이메일 인증 회원만, 하루 3회까지. 타인 정보와 당첨자 정보
//   암호문·R2 내부 키·비밀번호·토큰은 넣지 않는다.
// - 처리정지 중에도 요구 접수와 내려받기, 탈퇴는 막지 않는다(allowRestricted).
import {
  auditLog, clientIp, consumeRateLimit, json, readJson, requireMember,
  requireSameOrigin, supabaseJson,
} from '../auth/_lib';
import { cleanText, ensurePortalSchema, memberHeaders, portalUnavailable, type PortalEnv } from './_lib';
import { enqueueMail, renderMail, type MailEnv } from '../_mail';

const TYPES = ['access', 'correction', 'deletion', 'restriction', 'restriction_release'] as const;
const TYPE_LABELS: Record<string, string> = {
  access: '열람',
  correction: '정정',
  deletion: '삭제',
  restriction: '처리정지',
  restriction_release: '처리정지 해제',
};
const STATUS_LABELS: Record<string, string> = {
  received: '접수됨',
  in_progress: '처리 중',
  completed: '처리 완료',
  rejected: '반려',
};

function publicRequest(row: any) {
  return {
    id: Number(row.id),
    type: row.type,
    typeLabel: TYPE_LABELS[row.type] ?? row.type,
    detail: row.detail ?? '',
    status: row.status,
    statusLabel: STATUS_LABELS[row.status] ?? row.status,
    adminNote: row.admin_note ?? '',
    dueAt: row.due_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null,
  };
}

async function ownRequests(env: PortalEnv, userId: string) {
  const rows = await env.DB.prepare(
    `SELECT id, type, detail, status, admin_note, due_at, created_at, updated_at, resolved_at
     FROM privacy_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50`,
  ).bind(userId).all();
  return (rows.results ?? []).map(publicRequest);
}

export async function onRequest(context: { request: Request; env: PortalEnv & MailEnv }): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'GET') {
    const required = await requireMember(env, request, { allowRestricted: true });
    if ('response' in required) return required.response;
    if (!(await ensurePortalSchema(env))) return portalUnavailable();
    const rate = await consumeRateLimit(env, [
      { scope: 'privacy-get-user', value: required.member.user.id, limit: 120, windowSeconds: 3600 },
      { scope: 'privacy-get-ip', value: clientIp(request), limit: 240, windowSeconds: 3600 },
    ]);
    if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
    try {
      return json({
        processingRestricted: required.member.processingRestricted,
        requests: await ownRequests(env, required.member.user.id),
      }, 200, memberHeaders(required.member));
    } catch {
      return portalUnavailable();
    }
  }
  if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);

  if (body.action === 'export') return exportMyData(env, request, body);
  if (body.action !== 'create-request') return json({ error: '알 수 없는 작업입니다.' }, 400);

  const required = await requireMember(env, request, { emailVerified: true, allowRestricted: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const type = TYPES.includes(body.type) ? body.type : '';
  if (!type) return json({ error: '요구 종류를 선택하세요.' }, 400);
  const detail = cleanText(body.detail, 2000);
  if (type !== 'access' && detail.length < 2) {
    return json({ error: '어떤 정보를 어떻게 처리해 달라는지 적어 주세요.' }, 400);
  }
  if (type === 'restriction' && required.member.processingRestricted) {
    return json({ error: '이미 처리정지 중입니다.' }, 409);
  }
  if (type === 'restriction_release' && !required.member.processingRestricted) {
    return json({ error: '처리정지 중이 아닙니다.' }, 409);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'privacy-create-user', value: required.member.user.id, limit: 10, windowSeconds: 86400 },
    { scope: 'privacy-create-ip', value: clientIp(request), limit: 20, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    const open = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM privacy_requests
       WHERE user_id = ? AND status IN ('received','in_progress')`,
    ).bind(required.member.user.id).first();
    if (Number(open?.total ?? 0) >= 3) {
      return json({ error: '처리 중인 요구가 3건 있습니다. 처리가 끝난 뒤 다시 접수해 주세요.' }, 409);
    }
    const duplicate = await env.DB.prepare(
      `SELECT id FROM privacy_requests
       WHERE user_id = ? AND type = ? AND status IN ('received','in_progress') LIMIT 1`,
    ).bind(required.member.user.id, type).first();
    if (duplicate) return json({ error: '같은 종류의 요구가 이미 처리 중입니다.' }, 409);
    // 법정 처리 기한 안내용 목표일(접수 뒤 10일). 실제 처리는 지체 없이 한다.
    const inserted = await env.DB.prepare(
      `INSERT INTO privacy_requests (user_id, nickname, type, detail, due_at)
       VALUES (?, ?, ?, ?, datetime('now', '+10 days')) RETURNING id`,
    ).bind(
      required.member.user.id,
      required.member.profile?.nickname ?? '',
      type,
      detail,
    ).first();
    if (!inserted) return portalUnavailable();
    await auditLog(env, 'privacy_request_created', required.member.user.id, type);
    return json({
      message: `${TYPE_LABELS[type]} 요구를 접수했습니다. 처리 결과는 이 화면에서 확인할 수 있습니다.`,
      requests: await ownRequests(env, required.member.user.id),
    }, 201, memberHeaders(required.member));
  } catch {
    return portalUnavailable();
  }
}

async function rows(env: PortalEnv, sql: string, userId: string): Promise<any[]> {
  // 일부 조회가 실패한 내보내기를 완전한 것처럼 주지 않는다.
  const result = await env.DB.prepare(sql).bind(userId).all();
  return result?.results ?? [];
}

async function exportMyData(env: PortalEnv & MailEnv, request: Request, body: Record<string, any>): Promise<Response> {
  const required = await requireMember(env, request, { emailVerified: true, allowRestricted: true });
  if ('response' in required) return required.response;
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const rate = await consumeRateLimit(env, [
    { scope: 'privacy-export-user', value: required.member.user.id, limit: 3, windowSeconds: 86400 },
    { scope: 'privacy-export-ip', value: clientIp(request), limit: 10, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '내려받기는 하루 3회까지 가능합니다.' }, 429);
  // 일괄 반출은 세션만으로 열지 않는다. 현재 비밀번호를 다시 확인한다.
  const password = String(body?.password ?? '');
  if (!password) return json({ error: '내려받으려면 현재 비밀번호를 입력하세요.' }, 400);
  const verify = await supabaseJson(env, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email: required.member.user.email, password }),
  }).catch(() => null);
  if (!verify || verify.status >= 300 || String(verify.data?.user?.id ?? '') !== required.member.user.id) {
    return json({ error: '현재 비밀번호를 확인하세요.' }, 401);
  }
  const userId = required.member.user.id;
  try {
    const [profile, consents, ageChecks] = await Promise.all([
      supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=nickname,status,nickname_changed_at,suspended_until,created_at,updated_at`, { serviceRole: true }),
      supabaseJson(env, `/rest/v1/consents?user_id=eq.${encodeURIComponent(userId)}&select=consent_type,version,agreed,agreed_at,withdrawn_at,created_at&order=created_at.asc&limit=200`, { serviceRole: true }),
      supabaseJson(env, `/rest/v1/age_checks?user_id=eq.${encodeURIComponent(userId)}&select=minimum_age,confirmed,confirmation_version,checked_at&order=checked_at.asc&limit=50`, { serviceRole: true }),
    ]);
    if ([profile, consents, ageChecks].some((r) => r.status >= 300 || !Array.isArray(r.data))) {
      return portalUnavailable();
    }
    const limit = 1000;
    const [posts, comments, reactions, reports, entries, winners, interests, notifications, media, requests, publicProfile, profileImage, profileCover, guestbookWritten, guestbookReceived, xpEvents, badges] =
      await Promise.all([
        rows(env, `SELECT id, game_slug, game_name, type, category, title, body, image_url, status, view_count, created_at, updated_at FROM portal_posts WHERE author_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT id, post_id, parent_id, body, status, created_at FROM portal_comments WHERE author_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT post_id, created_at FROM portal_reactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT id, target_type, target_id, reason, status, created_at, resolved_at FROM portal_reports WHERE reporter_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT e.campaign_id, c.slug AS campaign_slug, c.title AS campaign_title, c.kind, e.status, e.created_at, e.updated_at FROM campaign_entries e JOIN campaigns c ON c.id = e.campaign_id WHERE e.user_id = ? ORDER BY e.created_at DESC LIMIT ${limit + 1}`, userId),
        // 당첨자 정보 본문(암호문 포함)은 내보내지 않고 제출·파기 시각만 남긴다.
        rows(env, `SELECT w.campaign_id, c.title AS campaign_title, w.rank, w.kind, w.status, w.info_deadline_at, i.submitted_at AS info_submitted_at, i.purge_after AS info_purge_after, i.purged_at AS info_purged_at FROM campaign_winners w JOIN campaigns c ON c.id = w.campaign_id LEFT JOIN winner_info i ON i.winner_id = w.id WHERE w.user_id = ? ORDER BY w.id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT game_slug, game_name, release_alert, alert_enabled_at, created_at, updated_at FROM member_interest_games WHERE user_id = ? ORDER BY updated_at DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT id, kind, title, href, read_at, created_at FROM member_notifications WHERE user_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        // R2 내부 키와 공개 토큰은 내보내지 않는다.
        rows(env, `SELECT id, content_type, size, width, height, status, post_id, created_at FROM portal_media WHERE owner_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT id, type, detail, status, admin_note, due_at, created_at, updated_at, resolved_at FROM privacy_requests WHERE user_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT bio, link_url, link_label, cover_style, qa_current_game, qa_waiting_game, qa_platform, updated_at FROM member_public_profiles WHERE user_id = ?`, userId),
        // 프로필·배너 이미지의 R2 내부 키와 공개 토큰은 내보내지 않는다.
        rows(env, `SELECT content_type, size, width, height, updated_at FROM member_profile_images WHERE user_id = ?`, userId),
        rows(env, `SELECT content_type, size, width, height, updated_at FROM member_profile_covers WHERE user_id = ?`, userId),
        rows(env, `SELECT id, owner_id, body, status, created_at FROM member_guestbook WHERE author_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT id, author_nickname, body, status, created_at FROM member_guestbook WHERE owner_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT kind, xp, created_at FROM member_xp_events WHERE user_id = ? ORDER BY created_at DESC LIMIT ${limit + 1}`, userId),
        rows(env, `SELECT badge_key, earned_at FROM member_badges WHERE user_id = ? ORDER BY earned_at ASC LIMIT ${limit + 1}`, userId),
      ]);
    const truncated: string[] = [];
    const cap = (name: string, list: any[]) => {
      if (list.length > limit) truncated.push(name);
      return list.slice(0, limit);
    };
    const [authAudit, adminActions] = await Promise.all([
      supabaseJson(env, `/rest/v1/audit_logs?user_id=eq.${encodeURIComponent(userId)}&select=action,result,created_at&order=created_at.desc&limit=200`, { serviceRole: true }).catch(() => null),
      rows(env, `SELECT action, detail, created_at FROM portal_admin_actions WHERE target_type = 'member' AND target_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId),
    ]);
    const payload = {
      exportedAt: new Date().toISOString(),
      truncatedCategories: truncated,
      notice: '메타스펙이 보유한 본인 정보입니다. 비밀번호·토큰·당첨자 정보 본문은 포함되지 않습니다. 항목별 최대 1000건까지 담깁니다.',
      account: {
        email: required.member.user.email,
        emailVerified: required.member.user.emailVerified,
        createdAt: required.member.user.createdAt,
        lastSignInAt: required.member.user.lastSignInAt,
        role: required.member.role,
        processingRestricted: required.member.processingRestricted,
      },
      profile: profile.data[0] ?? null,
      publicProfile: publicProfile[0] ?? null,
      profileImage: profileImage[0] ?? null,
      profileCover: profileCover[0] ?? null,
      consents: consents.data,
      ageChecks: ageChecks.data,
      posts: cap('posts', posts), comments: cap('comments', comments), reactions: cap('reactions', reactions), reportsFiled: cap('reportsFiled', reports),
      campaignEntries: cap('campaignEntries', entries), campaignWinners: cap('campaignWinners', winners),
      interestGames: cap('interestGames', interests), notifications: cap('notifications', notifications), uploadedMedia: cap('uploadedMedia', media),
      privacyRequests: cap('privacyRequests', requests),
      guestbookWritten: cap('guestbookWritten', guestbookWritten),
      guestbookReceived: cap('guestbookReceived', guestbookReceived),
      xpEvents: cap('xpEvents', xpEvents), badges: cap('badges', badges),
      mailHistory: await rows(env, `SELECT kind, status, attempts, created_at, sent_at FROM mail_outbox WHERE user_id = ? ORDER BY id DESC LIMIT ${limit + 1}`, userId)
        .then((list) => cap('mailHistory', list)).catch(() => []),
      authAudit: authAudit && authAudit.status < 300 && Array.isArray(authAudit.data) ? authAudit.data : [],
      adminActionsAboutMe: cap('adminActionsAboutMe', adminActions),
    };
    await auditLog(env, 'privacy_export', userId, 'succeeded');
    // 내려받기 사실 통지. 발송 비활성이면 큐에 쌓지 않는다.
    await enqueueMail(
      env,
      `data-export:${userId}:${Date.now()}`,
      'data_export',
      required.member.user.email,
      renderMail('data_export', { actionUrl: 'https://metaspecdaily.com/settings/' }),
      userId,
    ).catch(() => false);
    const headers = new Headers(memberHeaders(required.member));
    headers.set('content-type', 'application/json; charset=utf-8');
    headers.set('content-disposition', 'attachment; filename="metaspec-my-data.json"');
    headers.set('cache-control', 'no-store');
    return new Response(JSON.stringify(payload, null, 2), { status: 200, headers });
  } catch {
    return portalUnavailable();
  }
}
