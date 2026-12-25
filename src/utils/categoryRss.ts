import rss from '@astrojs/rss';
import { getPublishedPosts } from './posts';
import { belongsToCategory } from './categories';

export async function categoryRss(context: any, category: string, label: string) {
  const posts = (await getPublishedPosts())
    .filter((post) => belongsToCategory(post.data.category, category))
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
  return rss({
    title: `메타스펙 ${label} RSS`,
    description: `메타스펙 ${label} 카테고리 최신 기사`,
    site: context.site ?? 'https://metaspecdaily.com',
    items: posts.map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      link: `/posts/${post.id.replace(/\.md$/, '')}/`,
      categories: [post.data.category, ...post.data.tags],
    })),
    customData: '<language>ko-KR</language>',
  });
}
