// Phase 4: Instagram용 1080x1080 카드. 기존 OG(Satori/Resvg/폰트)를 재사용한다.
import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { getPublishedPosts } from '../../utils/posts';
const FONT_URL = new URL('../../assets/fonts/Pretendard-Bold.otf', import.meta.url);
let fontPromise: Promise<Buffer> | undefined;
const loadFont = () => (fontPromise ??= readFile(FONT_URL));
export async function getStaticPaths() {
  const posts = await getPublishedPosts();
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}
export const GET: APIRoute = async ({ props }) => {
  const { post } = props as any;
  const fontData = await loadFont();
  const title = post.data.title.slice(0, 90);
  const description = post.data.description.slice(0, 160);
  const svg = await satori(
    { type: 'div', props: { style: { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: '100%', height: '100%', padding: '72px', backgroundColor: '#141413', color: '#FAF9F5', fontFamily: 'Pretendard' }, children: [
      { type: 'div', props: { style: { display: 'flex', fontSize: '34px', color: '#D97757' }, children: `METASPEC · ${post.data.category}` } },
      { type: 'div', props: { style: { display: 'flex', flexDirection: 'column', gap: '32px' }, children: [
        { type: 'div', props: { style: { display: 'flex', fontSize: '72px', lineHeight: 1.18 }, children: title } },
        { type: 'div', props: { style: { display: 'flex', fontSize: '34px', lineHeight: 1.45, color: '#C9C5BC' }, children: description } },
      ] } },
      { type: 'div', props: { style: { display: 'flex', fontSize: '30px', color: '#D97757' }, children: 'metaspec-kr.pages.dev' } },
    ] } } as any,
    { width: 1080, height: 1080, fonts: [{ name: 'Pretendard', data: fontData, weight: 700, style: 'normal' }] },
  );
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  return new Response(png as any, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
};
