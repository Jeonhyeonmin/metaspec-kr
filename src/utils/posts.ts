import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

/**
 * 최신순 정렬을 보장한다.
 * pubDate가 날짜만 있는 기존 기사는 같은 날 안에서 순서가 임의로 정해지므로,
 * 수정 시각 → 편집 기사 ID(클수록 나중에 발행) 순으로 동률을 깬다.
 * 신규 기사는 발행 시각까지 기록되므로 첫 기준에서 바로 갈린다.
 */
export function comparePostsLatest(a: Post, b: Post): number {
  return (
    b.data.pubDate.valueOf() - a.data.pubDate.valueOf() ||
    (b.data.updatedDate?.valueOf() ?? 0) - (a.data.updatedDate?.valueOf() ?? 0) ||
    (b.data.editorialArticleId ?? 0) - (a.data.editorialArticleId ?? 0) ||
    b.id.localeCompare(a.id)
  );
}

/** 본문 맨 첫 이미지 URL. 마크다운 이미지와 HTML img 모두 본다. */
export function firstBodyImage(post: Post): string | null {
  const body = post.body ?? '';
  const markdown = body.match(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/);
  const html = body.match(/<img[^>]+src=["']([^"']+)["']/i);
  const candidates = [
    markdown ? { index: markdown.index ?? 0, url: markdown[1] } : null,
    html ? { index: html.index ?? 0, url: html[1] } : null,
  ].filter((c): c is { index: number; url: string } => Boolean(c));
  candidates.sort((a, b) => a.index - b.index);
  return candidates[0]?.url ?? null;
}

/**
 * 목록 썸네일을 보장한다: 본문 맨 첫 이미지가 썸네일이다.
 * 본문 이미지가 없을 때만 표지 이미지, 그다음 Steam 헤더로 떨어진다.
 */
/**
 * 목록·본문 표시 크기에 맞는 축소본 URL로 바꾼다.
 * Steam 스크린샷은 1920px 원본 대신 600x338 CDN 축소본이 있고,
 * itch.io 원본은 축소본이 없어 이미지 프록시로 WebP 축소본을 받는다.
 * 그 외 CDN은 width 계열 쿼리 파라미터를 표시 폭 수준으로 낮춘다.
 */
export function optimizedImageUrl(url: string, width = 800): string {
  if (/steamstatic\.com/.test(url)) {
    return url.replace(/\.1920x1080\.(jpg|png)/i, '.600x338.$1').replace('library_hero.jpg', 'header.jpg');
  }
  if (/img\.itch\.zone/.test(url) && url.includes('/original/')) {
    const bare = url.replace(/^https:\/\//, '');
    return `https://images.weserv.nl/?url=${encodeURIComponent(bare)}&w=${width}&output=webp`;
  }
  try {
    const u = new URL(url);
    for (const key of ['width', 'w']) {
      const v = Number(u.searchParams.get(key));
      if (v > width) u.searchParams.set(key, String(width));
    }
    if (u.hostname === 'assetsio.gnwcdn.com') { u.searchParams.set('width', String(width)); u.searchParams.set('height', String(Math.round(width * 9 / 16))); }
    if (u.hostname === 'image.api.playstation.com' && !u.searchParams.has('w')) u.searchParams.set('w', String(width));
    return u.href;
  } catch { return url; }
}

export function postThumbnail(post: Post): string | null {
  const first = firstBodyImage(post);
  if (first) return optimizedImageUrl(first, 616);
  if (post.data.coverImage) return optimizedImageUrl(post.data.coverImage, 616);
  const appId = post.data.appId ?? Number(post.id.match(/^review-(\d+)$/)?.[1]);
  if (appId) return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
  return null;
}

/**
 * 사이트에 노출할 기사만 반환한다.
 * status가 없는 기존 기사는 스키마 기본값(published)으로 간주되며,
 * pending_review 초안은 목록·상세·RSS·사이트맵 경로 어디에도 나오지 않는다.
 */
export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => data.status === 'published');
  return posts.sort(comparePostsLatest);
}
