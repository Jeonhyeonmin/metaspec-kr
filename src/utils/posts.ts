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
export function postThumbnail(post: Post): string | null {
  const first = firstBodyImage(post);
  if (first) return first;
  if (post.data.coverImage) return post.data.coverImage.replace('library_hero.jpg', 'header.jpg');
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
