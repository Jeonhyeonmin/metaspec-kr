// 프로필 이미지와 배너 이미지의 공통 업로드·조회·삭제 경로.
// 본인만 바꿀 수 있고, 파일 형식·크기·메타데이터 제거와 속도 제한을
// 서버에서 강제한다. 공개 조회는 무작위 토큰으로만 열린다.
import { clientIp, consumeRateLimit, json, requireMember, requireSameOrigin } from '../auth/_lib';
import { AVATAR_DECO_PATHS, avatarFrameClass } from './_shop';
import { ensurePortalSchema, memberHeaders, portalOpen, portalUnavailable, type PortalEnv } from './_lib';
import { mediaReady, sniffImage, stripMetadata } from './media';

export interface ProfileMediaConfig {
  table: 'member_profile_images' | 'member_profile_covers';
  route: string;
  keyPrefix: string;
  label: string;
  maxBytes: number;
  maxDimension: number;
  rateScope: string;
}

export async function handleProfileMedia(
  context: { request: Request; env: PortalEnv },
  config: ProfileMediaConfig,
): Promise<Response> {
  const { request, env } = context;
  const maxMb = Math.round(config.maxBytes / 1024 / 1024);
  if (!portalOpen(env) || !mediaReady(env)) return json({ error: `${config.label}를 사용할 수 없습니다.` }, 503);
  if (!(await ensurePortalSchema(env))) return portalUnavailable();
  const current = (userId: string) => env.DB.prepare(`SELECT * FROM ${config.table} WHERE user_id = ?`)
    .bind(userId).first().catch(() => null);
  const urlFor = (row: any) => row ? `${config.route}?token=${row.public_token}` : null;

  const token = new URL(request.url).searchParams.get('token');
  if (request.method === 'GET' && token) {
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
    const row = await env.DB.prepare(`SELECT * FROM ${config.table} WHERE public_token = ?`).bind(token).first().catch(() => null);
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
    const body: Record<string, unknown> = { url: urlFor(await current(userId)) };
    // 헤더 아바타에도 장착 프레임·장식을 적용할 수 있게 함께 내려준다.
    if (config.route === '/api/portal/profile-image') {
      const rows = await env.DB.prepare(
        "SELECT item_key, slot FROM member_items WHERE user_id = ? AND equipped = 1 AND (item_key LIKE 'frame-%' OR item_key LIKE 'deco-%')",
      ).bind(userId).all().catch(() => null);
      for (const row of rows?.results ?? []) {
        if (String(row.item_key).startsWith('frame-')) body.frame = avatarFrameClass(row.item_key) || null;
        if (String(row.item_key).startsWith('deco-') && AVATAR_DECO_PATHS[String(row.item_key)]) body.deco = String(row.item_key);
      }
      body.frame ??= null; body.deco ??= null;
    }
    return json(body, 200, memberHeaders(required.member));
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  if (request.method === 'DELETE') {
    const row = await current(userId);
    if (row) {
      await env.DB.prepare(`DELETE FROM ${config.table} WHERE user_id = ?`).bind(userId).run();
      await env.MEDIA.delete(row.r2_key).catch(() => null);
    }
    return json({ url: null, message: `${config.label}를 삭제했습니다.` }, 200, memberHeaders(required.member));
  }
  if (request.method !== 'POST') return json({ error: '지원하지 않는 요청입니다.' }, 405);
  const length = Number(request.headers.get('content-length') ?? 0);
  if (!length) return json({ error: '업로드 형식을 확인하세요.' }, 411);
  if (length > config.maxBytes + 65536) return json({ error: `${config.label}는 ${maxMb}MB까지 올릴 수 있습니다.` }, 413);
  const rate = await consumeRateLimit(env, [
    { scope: `${config.rateScope}-user`, value: userId, limit: 10, windowSeconds: 3600 },
    { scope: `${config.rateScope}-ip`, value: clientIp(request), limit: 30, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '업로드가 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return json({ error: '이미지 파일을 선택하세요.' }, 400);
    if (file.size < 1 || file.size > config.maxBytes) {
      return json({ error: `${config.label}는 ${maxMb}MB까지 올릴 수 있습니다.` }, 413);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffImage(bytes);
    if (!sniffed) return json({ error: 'JPEG, PNG, WebP, GIF 이미지만 올릴 수 있습니다.' }, 400);
    if (!sniffed.width || !sniffed.height || sniffed.width > config.maxDimension || sniffed.height > config.maxDimension) {
      return json({ error: `이미지 크기는 가로와 세로 ${config.maxDimension}px까지 올릴 수 있습니다.` }, 400);
    }
    const cleaned = stripMetadata(bytes, sniffed.type);
    const publicToken = crypto.randomUUID();
    const key = `${config.keyPrefix}/${publicToken}.${sniffed.ext}`;
    await env.MEDIA.put(key, cleaned, { httpMetadata: { contentType: sniffed.type } });
    const previous = await current(userId);
    const saved = await env.DB.prepare(
      `INSERT INTO ${config.table} (user_id, public_token, r2_key, content_type, size, width, height, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET public_token=excluded.public_token, r2_key=excluded.r2_key,
       content_type=excluded.content_type, size=excluded.size, width=excluded.width, height=excluded.height,
       updated_at=datetime('now')`,
    ).bind(userId, publicToken, key, sniffed.type, cleaned.length, sniffed.width, sniffed.height).run().catch(() => null);
    if (!saved) { await env.MEDIA.delete(key).catch(() => null); return portalUnavailable(); }
    if (previous?.r2_key && previous.r2_key !== key) await env.MEDIA.delete(previous.r2_key).catch(() => null);
    return json({ url: `${config.route}?token=${publicToken}`, message: `${config.label}를 바꿨습니다.` }, 201, memberHeaders(required.member));
  } catch { return portalUnavailable(); }
}
