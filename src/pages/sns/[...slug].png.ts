// X 카드뉴스 1080x1350. 확정 템플릿(src/lib/cardnews.js)의 배경과
// 텍스트만 기사마다 교체해 빌드 때 생성한다.
import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { getPublishedPosts, firstBodyImage } from '../../utils/posts';
// @ts-ignore 순수 JS 템플릿
import { buildCardNews, firstImageSource } from '../../lib/cardnews.js';

let fontPromise: Promise<Buffer> | undefined;
const loadFont = () => (fontPromise ??= readFile(path.join(process.cwd(), 'src/assets/fonts/Pretendard-Bold.otf')));

export async function getStaticPaths() {
  // SNS 발행 중단 (2026-12-30 사용자 지시). 카드뉴스를 새로 만들지 않는다.
  const SNS_PUBLISHING_ENABLED = false;
  if (!SNS_PUBLISHING_ENABLED) return [];
  const posts = await getPublishedPosts();
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export const GET: APIRoute = async ({ props }) => {
  const { post } = props as any;
  const fontData = await loadFont();
  /* 배경 이미지는 직접 받아 data URI로 넘긴다. 원격 URL을 그대로 주면
     satori의 SSRF 차단에 걸리는 호스트에서 빌드 전체가 실패한다.
     satori/resvg는 PNG·JPEG·GIF만 디코딩한다. AVIF·WebP를 넘기면
     Unsupported image type로 빌드 전체가 실패하므로 후보에서 제외하고
     스팀 헤더 JPG로 폴백한다. 실패하면 배경 없이 카드만 만든다. */
  const appId = Number(post.data.appId || post.data.steamAppId || 0);
  const candidates = [
    firstBodyImage(post),
    post.data.coverImage || null,
    appId ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg` : null,
  ].filter(Boolean) as string[];
  let imageUrl: string | null = null;
  for (const candidate of candidates) {
    if (/\.(avif|webp)(\?|$)/i.test(candidate)) continue;
    try {
      const r = await fetch(candidate, { headers: { 'user-agent': 'Mozilla/5.0 MetaSpecCardNews' } });
      const type = (r.headers.get('content-type') || '').split(';')[0].trim();
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.ok && ['image/png', 'image/jpeg', 'image/gif'].includes(type) && buf.length < 8_000_000) {
        imageUrl = `data:${type};base64,${buf.toString('base64')}`;
        break;
      }
    } catch { /* 다음 후보 */ }
  }
  const svg = await satori(
    buildCardNews({
      title: post.data.title,
      summary: post.data.description,
      pubDate: post.data.pubDate,
      imageUrl,
      source: firstImageSource(post.body ?? ''),
    }) as any,
    { width: 1080, height: 1350, fonts: [{ name: 'Pretendard', data: fontData, weight: 700, style: 'normal' }] },
  );
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  return new Response(png as any, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
};
