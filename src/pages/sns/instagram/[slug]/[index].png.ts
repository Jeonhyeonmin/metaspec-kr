// 인스타그램 캐러셀 1080x1350. 확정 템플릿(src/lib/instagram-carousel.js)으로
// 기사마다 최대 5장을 빌드 때 생성한다. 배경은 장마다 다른 이미지만 쓴다.
import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { getPublishedPosts } from '../../../../utils/posts';
// @ts-ignore 순수 JS 템플릿
import { buildInstagramSlide, distinctImages, slideTexts } from '../../../../lib/instagram-carousel.js';
// @ts-ignore 순수 JS 템플릿
import { firstImageSource } from '../../../../lib/cardnews.js';

// v3 템플릿 폰트: SemiBold(600) 제목, Medium(500) 부제, Regular(400) 본문. Bold 단독 사용 금지.
// 저장소에는 Bold만 있어 나머지 굵기는 Pretendard 공식 CDN에서 받아 캐시하고, 실패하면 Bold로 폴백한다.
const FONT_CDN = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/public/static';
let fontsPromise: Promise<any[]> | undefined;
const loadFonts = () => (fontsPromise ??= (async () => {
  const bold = await readFile(path.join(process.cwd(), 'src/assets/fonts/Pretendard-Bold.otf'));
  const load = async (name: string, weight: number) => {
    try {
      const r = await fetch(`${FONT_CDN}/Pretendard-${name}.otf`, { signal: AbortSignal.timeout(15000) });
      if (r.ok) return { name: 'Pretendard', data: Buffer.from(await r.arrayBuffer()), weight, style: 'normal' };
    } catch { /* 폴백 */ }
    return { name: 'Pretendard', data: bold, weight, style: 'normal' };
  };
  return Promise.all([load('Regular', 400), load('Medium', 500), load('SemiBold', 600),
    { name: 'Pretendard', data: bold, weight: 700, style: 'normal' }]);
})());

const screenshotCache = new Map<number, Promise<string[]>>();
function steamScreenshots(appId: number): Promise<string[]> {
  if (!screenshotCache.has(appId)) {
    screenshotCache.set(appId, (async () => {
      try {
        const r = await fetch(
          `https://store.steampowered.com/api/appdetails?appids=${appId}&l=koreana&cc=KR&filters=screenshots`,
          { signal: AbortSignal.timeout(15000) },
        );
        const j: any = await r.json().catch(() => ({}));
        const shots = j?.[String(appId)]?.data?.screenshots || [];
        return shots.map((shot: any) => shot?.path_full).filter(Boolean);
      } catch { return []; }
    })());
  }
  return screenshotCache.get(appId)!;
}

async function slidesFor(post: any) {
  // 배경 검수: 후보를 넉넉히 모아 UI 글자 겹침 위험이 낮은 순으로 5장을 고른다.
  let images = distinctImages(post.body ?? '', post.data.coverImage || null, 12);
  const appId = Number(post.data.appId || post.data.steamAppId || 0);
  if (appId) {
    // 스팀 공식 스크린샷까지 후보에 넣어 검수 순위를 매긴 뒤 5장만 쓴다.
    const shots = await steamScreenshots(appId);
    images = distinctImages(
      [...images, ...shots].map((url) => `![](${url})`).join('\n'),
      null,
      12,
    );
  }
  // satori/resvg는 PNG·JPEG·GIF만 디코딩한다. AVIF·WebP 배경은
  // Unsupported image type로 빌드 전체를 실패시키므로 후보에서 빼고
  // 스팀 스크린샷 JPG로 채운다.
  images = images.filter((url: string) => !/\.(avif|webp)(\?|$)/i.test(url));
  images = images.slice(0, 5);
  const texts = slideTexts({
    title: post.data.title,
    description: post.data.description,
    gameTitle: post.data.gameTitle,
    category: post.data.category,
    body: post.body ?? '',
    metrics: post.data.metrics || [],
  });
  // 기준 형식은 표지+본문 3장+결론 = 5장 고정. 배경이 부족해도 장수를 줄이지 않는다.
  const total = texts.length;
  return { images, texts, total };
}

export async function getStaticPaths() {
  // SNS 발행 중단 (2026-12-30 사용자 지시). 카드뉴스를 새로 만들지 않는다.
  const SNS_PUBLISHING_ENABLED = false;
  if (!SNS_PUBLISHING_ENABLED) return [];
  // 백필은 최근 5건 대상이라 슬라이드도 넉넉히 만든다. 최신 3건만 만들면 백필 대상 카드가 404가 된다.
  // 전체 기사를 만들면 빌드 때 이미지 수백 장을 받아 배포가 늦어진다.
  const posts = (await getPublishedPosts()).slice(0, 10);
  const paths = [];
  for (const post of posts) {
    const { total } = await slidesFor(post);
    for (let i = 0; i < total; i++) {
      paths.push({
        params: { slug: post.id, index: String(i + 1) },
        props: { post, index: i, total },
      });
    }
  }
  return paths;
}

export const GET: APIRoute = async ({ props }) => {
  const { post, index, total } = props as any;
  const { images, texts } = await slidesFor(post);
  const fonts = await loadFonts();
  let imageUrl: string | null = images[index] || null;
  if (imageUrl) {
    try {
      const r = await fetch(imageUrl, {
        headers: { 'user-agent': 'Mozilla/5.0 MetaSpecInstagram' },
        signal: AbortSignal.timeout(15000),
      });
      const type = (r.headers.get('content-type') || '').split(';')[0].trim();
      const buf = Buffer.from(await r.arrayBuffer());
      imageUrl = r.ok && ['image/png', 'image/jpeg', 'image/gif'].includes(type) && buf.length < 8_000_000
        ? `data:${type};base64,${buf.toString('base64')}` : null;
    } catch { imageUrl = null; }
  }
  const svg = await satori(
    buildInstagramSlide({
      ...texts[index],
      imageUrl,
      index,
      total,
      source: (images[index] || '').includes('steamstatic.com') ? 'Steam 공식 스크린샷' : firstImageSource(post.body ?? ''),
    }) as any,
    { width: 1080, height: 1350, fonts },
  );
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
  return new Response(png as any, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' } });
};
