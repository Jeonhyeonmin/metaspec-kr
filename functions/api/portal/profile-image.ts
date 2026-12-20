import { clientIp, consumeRateLimit, json, requireMember, requireSameOrigin } from '../auth/_lib';
import { ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, type PortalEnv } from './_lib';
import { mediaReady, sniffImage, stripMetadata } from './media';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 2000;

async function current(env: PortalEnv, userId: string) {
  return env.DB.prepare('SELECT * FROM member_profile_images WHERE user_id = ?').bind(userId).first().catch(() => null);
}

export async function onRequest(context: { request: Request; env: PortalEnv }): Promise<Response> {
  const { request, env } = context;
  if (!portalOpen(env) || !mediaReady(env)) return json({ error: '프로필 이미지를 사용할 수 없습니다.' }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const token = new URL(request.url).searchParams.get('token');
  if (request.method === 'GET' && token) {
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
    const row = await env.DB.prepare('SELECT * FROM member_profile_images WHERE public_token = ?').bind(token).first().catch(() => null);
    if (!row) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
    const object = await env.MEDIA.get(row.r2_key).catch(() => null);
    if (!object) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
    return new Response(object.body, { headers: {
      'content-type': String(row.content_type), 'x-content-type-options': 'nosniff',
      'content-disposition': 'inline', 'cache-control': 'public, max-age=3600',
      'content-security-policy': "default-src 'none'; sandbox",
    }});
  }
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  const userId = required.member.user.id;
  if (request.method === 'GET') {
    const row = await current(env, userId);
    return json({ url: row ? `/api/portal/profile-image?token=${row.public_token}` : null }, 200, memberHeaders(required.member));
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (request.method === 'DELETE') {
    const row = await current(env, userId);
    if (row) {
      await env.DB.prepare('DELETE FROM member_profile_images WHERE user_id = ?').bind(userId).run();
      await env.MEDIA.delete(row.r2_key).catch(() => null);
    }
    return json({ url: null, message: '프로필 이미지를 삭제했습니다.' }, 200, memberHeaders(required.member));
  }
  if (request.method !== 'POST') return json({ error: '지원하지 않는 요청입니다.' }, 405);
  const length = Number(request.headers.get('content-length') ?? 0);
  if (!length) return json({ error: '업로드 형식을 확인하세요.' }, 411);
  if (length > MAX_BYTES + 65536) return json({ error: '프로필 이미지는 2MB까지 올릴 수 있습니다.' }, 413);
  const rate = await consumeRateLimit(env, [
    { scope: 'profile-image-user', value: userId, limit: 10, windowSeconds: 3600 },
    { scope: 'profile-image-ip', value: clientIp(request), limit: 30, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '업로드가 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return json({ error: '이미지 파일을 선택하세요.' }, 400);
    if (file.size < 1 || file.size > MAX_BYTES) return json({ error: '프로필 이미지는 2MB까지 올릴 수 있습니다.' }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffImage(bytes);
    if (!sniffed) return json({ error: 'JPEG, PNG, WebP, GIF 이미지만 올릴 수 있습니다.' }, 400);
    if (!sniffed.width || !sniffed.height || sniffed.width > MAX_DIMENSION || sniffed.height > MAX_DIMENSION) {
      return json({ error: '이미지 크기는 가로와 세로 2000px까지 올릴 수 있습니다.' }, 400);
    }
    const cleaned = stripMetadata(bytes, sniffed.type);
    const publicToken = crypto.randomUUID();
    const key = `profile/${publicToken}.${sniffed.ext}`;
    await env.MEDIA.put(key, cleaned, { httpMetadata: { contentType: sniffed.type } });
    const previous = await current(env, userId);
    const saved = await env.DB.prepare(
      `INSERT INTO member_profile_images (user_id, public_token, r2_key, content_type, size, width, height, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET public_token=excluded.public_token, r2_key=excluded.r2_key,
       content_type=excluded.content_type, size=excluded.size, width=excluded.width, height=excluded.height,
       updated_at=datetime('now')`,
    ).bind(userId, publicToken, key, sniffed.type, cleaned.length, sniffed.width, sniffed.height).run().catch(() => null);
    if (!saved) { await env.MEDIA.delete(key).catch(() => null); return portalUnavailable(); }
    if (previous?.r2_key && previous.r2_key !== key) await env.MEDIA.delete(previous.r2_key).catch(() => null);
    return json({ url: `/api/portal/profile-image?token=${publicToken}`, message: '프로필 이미지를 바꿨습니다.' }, 201, memberHeaders(required.member));
  } catch { return portalUnavailable(); }
}
