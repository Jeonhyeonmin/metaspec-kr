import { getPublishedPosts } from '../../utils/posts';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';

export async function getStaticPaths() {
  const posts = await getPublishedPosts();
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export async function GET({ props }: any) {
  const { post } = props;
  const font = fs.readFileSync(path.join(process.cwd(), 'src/assets/fonts/Pretendard-Bold.otf'));
  const svg = await satori(
    {
      type: 'div',
      props: {
        style: { width: '1200px', height: '630px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', backgroundColor: '#141413', color: '#FFFFFF', padding: '64px', fontFamily: 'Pretendard' },
        children: [
          { type: 'div', props: { style: { fontSize: '28px', letterSpacing: '2px' }, children: `METASPEC DAILY · ${post.data.category}` } },
          { type: 'div', props: { style: { fontSize: '56px', lineHeight: 1.25 }, children: post.data.title } },
          { type: 'div', props: { style: { fontSize: '28px', color: '#373735' }, children: post.data.specMetrics?.approvalRate ?? post.data.description } },
        ],
      },
    } as any,
    { width: 1200, height: 630, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] },
  );
  const png = new Resvg(svg).render().asPng();
  return new Response(png as any, { headers: { 'content-type': 'image/png' } });
}
