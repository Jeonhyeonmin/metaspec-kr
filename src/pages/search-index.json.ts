import { getPublishedPosts, postThumbnail } from '../utils/posts';
import { canonicalGameName, eligibleHubs, gameIdentityKey, gameSearchText, hubImage } from '../utils/games';
import { categoryDisplayName } from '../utils/categories';
import { metaspecScore } from '../utils/metaspecScore';
export const prerender = true;
// Phase 7: 검색 정렬·필터·게임 결과에 필요한 최소 메타데이터만 싣는다.
// 본문 전문은 Pagefind 색인이 담당하므로 이 파일은 가볍게 유지한다.
export async function GET() {
  const posts = await getPublishedPosts();
  const hubs = eligibleHubs(posts);
  const tagCounts = new Map<string, number>();
  for (const p of posts) for (const t of p.data.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const slugByKey = new Map<string, string>();
  const aliasesByKey = new Map<string, string[]>();
  for (const h of hubs) {
    const aliases = [h.displayName, h.name, h.nameKo ?? '', ...h.aliases].filter(Boolean);
    for (const value of [h.key, h.slug, h.displayName, h.name, h.nameKo ?? '', ...h.aliases]) {
      const key = gameIdentityKey(value);
      if (key && !slugByKey.has(key)) slugByKey.set(key, h.slug);
      if (key && !aliasesByKey.has(key)) aliasesByKey.set(key, aliases);
    }
  }
  return new Response(JSON.stringify({
    games: hubs.map(h => ({ slug: h.slug, name: h.displayName, nameKo: h.nameKo ?? null, search: gameSearchText(h), count: h.posts.length, hub: true, latest: h.posts[0]?.data.pubDate.toISOString() ?? null, thumb: hubImage(h), developer: h.posts.find(p => p.data.developer)?.data.developer ?? h.seed?.developer ?? null, approval: h.approval, score: h.seed?.metascoreEnabled ? (metaspecScore(h)?.display ?? null) : null, hasReview: h.posts.some(p => p.data.category === '게임 리뷰'), hasAnalysis: h.posts.some(p => ['트렌드', '산업'].includes(p.data.category)), genres: h.seed?.genres ?? [], ccu: h.seed?.ccu ?? 0, releaseDate: h.seed?.releaseDate ?? h.posts.find(p => (p.data as any).releaseDate)?.data.releaseDate ?? null })),
    posts: posts.map(p => ({
      id: p.id, title: p.data.title, description: p.data.description,
      category: categoryDisplayName(p.data.category), game: canonicalGameName(p.data.game ?? p.data.gameTitle), gameSlug: slugByKey.get(gameIdentityKey(p.data.game ?? p.data.gameTitle ?? '')) ?? null, gameAliases: aliasesByKey.get(gameIdentityKey(p.data.game ?? p.data.gameTitle ?? '')) ?? [],
      tags: p.data.tags, thumb: postThumbnail(p), date: p.data.pubDate.toISOString(),
    })),
    // 검색어 없을 때의 추천은 실제 기사에 붙은 태그 빈도에서만 뽑는다.
    suggestions: [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag]) => tag),
  }), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=0, must-revalidate' } });
}
