// 배지 일러스트 이미지. 원본은 src/lib/badge-artwork-data.ts의 base64
// WebP이며, 여기서 디코딩해 이미지로 내보낸다.
import { BADGE_ARTWORK_DATA } from '../../src/lib/badge-artwork-data';

export async function onRequestGet(context: { params: any }): Promise<Response> {
  const name = String(context.params?.art ?? '').replace(/\.webp$/, '');
  const data = BADGE_ARTWORK_DATA[name];
  if (!data) return new Response('Not found', { status: 404 });
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Response(bytes, {
    headers: {
      'content-type': 'image/webp',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
}
