import type { Post } from './posts';
export const cleanGameName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();
export function gameSlug(name: string): string {
  const cleaned = cleanGameName(name);
  const paren = name.match(/\(([^)]*)\)\s*$/)?.[1];
  const base = /[a-zA-Z]/.test(cleaned) && !/[가-힣]/.test(cleaned) ? cleaned : (paren ?? cleaned);
  return base.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
}
export interface GameHub { slug: string; name: string; posts: Post[]; approval: number | null; rumor: Post | null; spec: Post | null }
export function buildGameHubs(posts: Post[]): GameHub[] {
  const map = new Map<string, GameHub>();
  for (const post of posts) {
    const slug = gameSlug(post.data.gameTitle);
    if (!map.has(slug)) map.set(slug, { slug, name: cleanGameName(post.data.gameTitle), posts: [], approval: null, rumor: null, spec: null });
    const hub = map.get(slug)!;
    hub.posts.push(post);
    const score = Number.parseFloat(post.data.specScore?.match(/(\d+(?:\.\d+)?)/)?.[1] ?? '');
    if (score > 0) hub.approval = score;
    if (post.data.category === '유출 검증') hub.rumor = post;
    if (post.data.specMetrics) hub.spec = post;
  }
  return [...map.values()].sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name, 'ko'));
}
export function specRequirement(post: Post | null): { min: number; rec: number; vram: number; ram: number } {
  const text = `${post?.data.specMetrics?.optimizationTier ?? ''} ${post?.body ?? ''}`;
  if (/RTX 3060|RTX 2060/.test(text)) return { min: 45, rec: 60, vram: 8, ram: 16 };
  if (/GTX 1660|RX 5600/.test(text)) return { min: 38, rec: 52, vram: 6, ram: 16 };
  if (/GTX 1060|RX 580/.test(text)) return { min: 28, rec: 42, vram: 4, ram: 16 };
  if (/GTX 960/.test(text)) return { min: 18, rec: 30, vram: 2, ram: 12 };
  return { min: 40, rec: 58, vram: 8, ram: 16 };
}
