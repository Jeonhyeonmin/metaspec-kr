// 배지 엠블럼 이미지. 카테고리 아이콘과 등급 프레임을 조합한 벡터(SVG)를
// 코드로 생성한다. 생성형 그림을 쓰지 않아 316종이 같은 디자인 체계를 따른다.
import { BADGE_CATALOG, badgeEmblemSvg } from '../../src/lib/badge-catalog';

export async function onRequestGet(context: { params: any }): Promise<Response> {
  const raw = String(context.params?.key ?? '');
  const key = raw.replace(/\.(svg|webp)$/, '');
  const def = BADGE_CATALOG.find((badge) => badge.key === key);
  if (!def) return new Response('Not found', { status: 404 });
  return new Response(badgeEmblemSvg(def), {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}
