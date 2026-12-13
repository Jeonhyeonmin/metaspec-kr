import { getCollection, type CollectionEntry } from 'astro:content';

export type Post = CollectionEntry<'posts'>;

/**
 * 사이트에 노출할 기사만 반환한다.
 * status가 없는 기존 기사는 스키마 기본값(published)으로 간주되며,
 * pending_review 초안은 목록·상세·RSS·사이트맵 경로 어디에도 나오지 않는다.
 */
export async function getPublishedPosts(): Promise<Post[]> {
  const posts = await getCollection('posts', ({ data }) => data.status === 'published');
  return posts.sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}
