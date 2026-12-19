import { getPublishedPosts, postThumbnail } from '../utils/posts';
import { canonicalGameName, eligibleHubs, gameIdentityKey, gameSearchText, seedGames } from '../utils/games';
import { categoryDisplayName } from '../utils/categories';
export const prerender = true;
// Phase 7: 검색 정렬·필터·게임 결과에 필요한 최소 메타데이터만 싣는다.
// 본문 전문은 Pagefind 색인이 담당하므로 이 파일은 가볍게 유지한다.
export async function GET() {
  const posts = await getPublishedPosts();
  const hubs = eligibleHubs(posts);
  const tagCounts = new Map<string, number>();
  for (const p of posts) for (const t of p.data.tags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  // 기사 게임명이 한국어 표기여도 영문명·별칭으로 찾을 수 있게, 허브와 시드 DB의
  // 모든 이름·별칭을 식별 키로 등록해 같은 게임의 전체 별칭 집합을 연결한다.
  const aliasesByKey = new Map<string, string[]>();
  const registerAliases = (names: (string | null | undefined)[]) => {
    const clean = [...new Set(names.map(n => (n ?? '').trim()).filter(Boolean))];
    if (!clean.length) return;
    for (const name of clean) {
      const key = gameIdentityKey(name);
      const merged = [...new Set([...(aliasesByKey.get(key) ?? []), ...clean])];
      aliasesByKey.set(key, merged);
    }
    // 방금 합쳐진 집합을 모든 키에 다시 전파해 표기마다 같은 별칭을 갖게 한다.
    const union = [...new Set(clean.flatMap(name => aliasesByKey.get(gameIdentityKey(name)) ?? []))];
    for (const name of clean) aliasesByKey.set(gameIdentityKey(name), union);
  };
  for (const h of hubs) registerAliases([h.name, h.nameKo, ...h.aliases]);
  for (const g of seedGames) registerAliases([g.name, g.nameKo, ...(g.aliases ?? [])]);
  return new Response(JSON.stringify({
    games: hubs.map(h => ({ slug: h.slug, name: h.name, nameKo: h.nameKo ?? null, search: gameSearchText(h), count: h.posts.length, hub: true, latest: h.posts[0]?.data.pubDate.toISOString() ?? null, thumb: h.posts[0] ? postThumbnail(h.posts[0]) : h.seed?.headerImage ?? null, developer: h.posts.find(p => p.data.developer)?.data.developer ?? h.seed?.developer ?? null, approval: h.approval, hasReview: h.posts.some(p => p.data.category === '게임 리뷰'), hasAnalysis: h.posts.some(p => ['트렌드', '산업'].includes(p.data.category)), genres: h.seed?.genres ?? [], ccu: h.seed?.ccu ?? 0 })),
    posts: posts.map(p => ({
      id: p.id, title: p.data.title, description: p.data.description,
      category: categoryDisplayName(p.data.category), game: canonicalGameName(p.data.game ?? p.data.gameTitle), gameAliases: aliasesByKey.get(gameIdentityKey(p.data.game ?? p.data.gameTitle ?? '')) ?? [],
      tags: p.data.tags, thumb: postThumbnail(p), date: p.data.pubDate.toISOString(),
    })),
    // 검색어 없을 때의 추천은 실제 기사에 붙은 태그 빈도에서만 뽑는다.
    suggestions: [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag]) => tag),
  }), { headers: { 'content-type': 'application/json' } });
}
