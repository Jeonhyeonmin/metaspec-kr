// 프로필 방명록. 플레인 텍스트만 받고 화면에서도 텍스트로만 그린다.
// 작성은 이메일 인증 회원만, 삭제는 작성자 본인 또는 프로필 주인만 가능하다.
import {
  clientIp, consumeRateLimit, json, readJson, requireMember, requireSameOrigin, supabaseJson,
} from '../auth/_lib';
import {
  cleanText, dateLabel, ensurePortalSchema, memberHeaders, notifyMember,
  portalOpen, portalUnavailable, type PortalEnv,
} from './_lib';

const PAGE_SIZE = 10;
const COOLDOWN_SECONDS = 30;

async function findOwner(env: PortalEnv, nickname: string): Promise<{ id: string; nickname: string } | null> {
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(nickname)) return null;
  const result = await supabaseJson(
    env,
    `/rest/v1/profiles?nickname_key=eq.${encodeURIComponent(nickname.toLowerCase())}&select=id,nickname,status`,
    { serviceRole: true },
  ).catch(() => null);
  const profile = result && result.status < 300 && Array.isArray(result.data) ? result.data[0] : null;
  if (!profile || profile.status !== 'active') return null;
  return { id: String(profile.id), nickname: String(profile.nickname) };
}

function publicEntry(row: any) {
  return {
    id: Number(row.id),
    author: String(row.author_nickname ?? ''),
    author_profile_href: row.author_id && /^[가-힣a-zA-Z0-9_]{2,12}$/.test(String(row.author_nickname ?? ''))
      ? `/profile/${row.author_nickname}/`
      : null,
    body: String(row.body ?? ''),
    date_label: dateLabel(row.created_at),
    created_at: row.created_at,
  };
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (!portalOpen(env)) return json({ error: '회원 기능을 사용할 수 없습니다.' }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const owner = await findOwner(env, String(url.searchParams.get('owner') ?? '').trim());
    if (!owner) return json({ error: '회원을 찾을 수 없습니다.' }, 404);
    const before = Number(url.searchParams.get('before') ?? 0);
    const rows = await env.DB.prepare(
      `SELECT id, author_id, author_nickname, body, created_at FROM member_guestbook
       WHERE owner_id = ? AND status = 'published'${before > 0 ? ' AND id < ?' : ''}
       ORDER BY id DESC LIMIT ?`,
    ).bind(...(before > 0 ? [owner.id, before, PAGE_SIZE + 1] : [owner.id, PAGE_SIZE + 1]))
      .all().catch(() => null);
    if (!rows) return portalUnavailable();
    const entries = (rows.results ?? []).slice(0, PAGE_SIZE).map(publicEntry);
    return json({ ok: true, entries, has_more: (rows.results ?? []).length > PAGE_SIZE });
  }

  if (request.method !== 'POST' && request.method !== 'DELETE') {
    return json({ error: '지원하지 않는 요청입니다.' }, 405);
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  const member = required.member;
  const body = await readJson(request);
  if (!body) return json({ error: '요청을 확인하세요.' }, 400);

  if (request.method === 'DELETE') {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return json({ error: '방명록을 확인하세요.' }, 400);
    const row = await env.DB.prepare(
      `SELECT id, owner_id, author_id FROM member_guestbook WHERE id = ? AND status = 'published'`,
    ).bind(id).first().catch(() => null);
    if (!row) return json({ error: '방명록을 찾을 수 없습니다.' }, 404);
    if (String(row.author_id ?? '') !== member.user.id && String(row.owner_id) !== member.user.id) {
      return json({ error: '작성자나 프로필 주인만 지울 수 있습니다.' }, 403);
    }
    const deleted = await env.DB.prepare(
      `UPDATE member_guestbook SET status = 'deleted' WHERE id = ? AND status = 'published'`,
    ).bind(id).run().catch(() => null);
    if (!deleted) return portalUnavailable();
    return json({ ok: true, message: '방명록을 지웠습니다.' }, 200, memberHeaders(member));
  }

  const owner = await findOwner(env, String(body.owner_nickname ?? '').trim());
  if (!owner) return json({ error: '회원을 찾을 수 없습니다.' }, 404);
  if (owner.id === member.user.id) {
    return json({ error: '자기 프로필에는 방명록을 남길 수 없습니다.' }, 400);
  }
  const raw = String(body.body ?? '');
  if (raw.trim().length > 200) return json({ error: '방명록은 200자까지 쓸 수 있습니다.' }, 400);
  const text = cleanText(raw, 200);
  if (!text) return json({ error: '인사말을 입력하세요.' }, 400);

  const rate = await consumeRateLimit(env, [
    { scope: 'guestbook-user', value: member.user.id, limit: 20, windowSeconds: 3600 },
    { scope: 'guestbook-ip', value: clientIp(request), limit: 40, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '너무 자주 남기고 있습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const last = await env.DB.prepare(
    `SELECT created_at FROM member_guestbook WHERE author_id = ? ORDER BY id DESC LIMIT 1`,
  ).bind(member.user.id).first().catch(() => null);
  if (last?.created_at) {
    const elapsed = (Date.now() - Date.parse(`${String(last.created_at).replace(' ', 'T')}Z`)) / 1000;
    if (Number.isFinite(elapsed) && elapsed < COOLDOWN_SECONDS) {
      return json({ error: '연속으로 남길 수 없습니다. 잠시 뒤 다시 시도하세요.' }, 429);
    }
  }

  const inserted = await env.DB.prepare(
    `INSERT INTO member_guestbook (owner_id, author_id, author_nickname, body)
     VALUES (?, ?, ?, ?) RETURNING id, author_id, author_nickname, body, created_at`,
  ).bind(owner.id, member.user.id, member.profile!.nickname, text).first().catch(() => null);
  if (!inserted) return portalUnavailable();
  await notifyMember(env, {
    userId: owner.id,
    kind: 'comment',
    title: '새 방명록이 도착했습니다',
    body: `${member.profile!.nickname}님이 방명록을 남겼습니다.`,
    href: `/profile/${owner.nickname}/#guestbook`,
    dedupeKey: `guestbook:${inserted.id}`,
  });
  return json(
    { ok: true, entry: publicEntry(inserted), message: '방명록을 남겼습니다.' },
    200,
    memberHeaders(member),
  );
}
