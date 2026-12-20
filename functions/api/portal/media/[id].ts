// 업로드 이미지 제공. 게시글에 붙은 이미지만 공개하고, 붙지 않은 파일은
// 소유자 본인에게만 보여준다(미리보기용). 형식은 업로드 때 판정한 값을 쓴다.
import { json, requireMember } from '../../auth/_lib';
import { ensurePortalSchema, portalOpen, type PortalEnv } from '../_lib';
import { mediaReady } from '../media';

export async function onRequestGet(context: { request: Request; env: PortalEnv; params: any }): Promise<Response> {
  const env = context.env;
  if (!portalOpen(env) || !mediaReady(env)) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
  if (!(await ensurePortalSchema(env))) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
  const token = String(context.params?.id ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(token)) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
  const row = await env.DB.prepare(
    `SELECT m.*, p.status AS post_status FROM portal_media m
     LEFT JOIN portal_posts p ON p.id = m.post_id WHERE m.public_token = ?`,
  ).bind(token).first().catch(() => null);
  if (!row || row.status === 'deleted') return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
  // 게시글이 숨김·삭제되면 첨부 이미지도 공개하지 않는다.
  const publiclyVisible = row.status === 'attached' && row.post_status === 'published';
  if (!publiclyVisible) {
    const required = await requireMember(env, context.request, { emailVerified: true });
    if ('response' in required || required.member.user.id !== row.owner_id) {
      return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
    }
  }
  const object = await env.MEDIA.get(row.r2_key).catch(() => null);
  if (!object) return json({ error: '이미지를 찾을 수 없습니다.' }, 404);
  return new Response(object.body, {
    headers: {
      'content-type': String(row.content_type),
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
      'cache-control': publiclyVisible ? 'public, max-age=3600' : 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}
