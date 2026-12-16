import { getPublishedPosts, postThumbnail } from '../utils/posts';
import { buildGameHubs } from '../utils/games';
export const prerender = true;
export async function GET() {
  const posts = await getPublishedPosts();
  const hubs = buildGameHubs(posts);
  return new Response(JSON.stringify({
    games: hubs.map(h => ({ slug: h.slug, name: h.name, count: h.posts.length })),
    posts: posts.map(p => ({ id: p.id, title: p.data.title, category: p.data.category, game: p.data.gameTitle, tags: p.data.tags, thumb: postThumbnail(p) })),
  }), { headers: { 'content-type': 'application/json' } });
}
