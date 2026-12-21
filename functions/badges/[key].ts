// 옛 배지 이미지 주소(/badges/{key}.svg)를 일러스트 이미지로 넘긴다.
import { BADGE_CATALOG, badgeImagePath } from '../../src/lib/badge-catalog';

export async function onRequestGet(context: { params: any; request: Request }): Promise<Response> {
  const raw = String(context.params?.key ?? '');
  const key = raw.replace(/\.(svg|webp)$/, '');
  const def = BADGE_CATALOG.find((badge) => badge.key === key);
  if (!def) return new Response('Not found', { status: 404 });
  return Response.redirect(new URL(badgeImagePath(def), context.request.url), 302);
}
