import rss from '@astrojs/rss';
import { getPublishedPosts } from '../utils/posts';

export async function GET(context) {
  const posts = (await getPublishedPosts()).sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf(),
  );
  return rss({
    title: '메타스펙 (MetaSpec) - PC·콘솔·인디 게임 데이터 웹진',
    description:
      '실제 스팀 유저 데이터와 시스템 사양 분석을 기반으로 전 장르 게임 소식과 리뷰를 전하는 게임 매거진',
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
