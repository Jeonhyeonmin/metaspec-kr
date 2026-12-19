import type { Post } from './posts';
import { positiveRateOf, steamPositiveRate } from './steamRating';
export const cleanGameName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();
export function gameSlug(name: string): string {
  const cleaned = cleanGameName(name);
  const paren = name.match(/\(([^)]*)\)\s*$/)?.[1];
  const base = paren && /[a-zA-Z]/.test(paren) ? paren : cleaned;
  return base.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
}
const GENRE_OR_DEV = /(시뮬레이션|경쟁형\s*FPS|공포\s*게임|액션\s*게임|덱빌딩|오픈월드\s*RPG|장르|스팀\s*세일|PC·콘솔|OmniBook|LarianStudios|스튜디오$|Studios?$|게임즈$|Games$|^(스팀|steam|소니|밸브|닌텐도|마이크로소프트|에픽게임즈스토어|일렉트로닉아츠|일렉트로닉 아츠|xbox|xbox ?game ?pass|게임패스|playstation)$)/i;
/** 실제 단일 게임 타이틀만 허브로 만든다. 장르·플랫폼·개발사·하드웨어명은 제외한다. */
export function gameNameOf(post: Post): string | null {
  const name = (post.data.game ?? post.data.gameTitle ?? '').trim();
  if (!name || GENRE_OR_DEV.test(name)) return null;
  return name;
}
export interface GameHub { slug: string; name: string; posts: Post[]; approval: number | null; rumor: Post | null; spec: Post | null }
export function buildGameHubs(posts: Post[]): GameHub[] {
  const map = new Map<string, GameHub>();
  for (const post of posts) {
    const gameName = gameNameOf(post);
    if (!gameName) continue;
    const slug = gameSlug(gameName);
    if (!map.has(slug)) map.set(slug, { slug, name: cleanGameName(gameName), posts: [], approval: null, rumor: null, spec: null });
    const hub = map.get(slug)!;
    hub.posts.push(post);
    // 수집 파일 값이 있으면 그게 기준이다. 기사별 옛 수치가 먼저 잡혀도 덮는다.
    const live = steamPositiveRate(post.data.steamAppId ?? post.data.appId);
    const rate = positiveRateOf(post.data);
    if (live != null) hub.approval = live;
    else if (hub.approval == null && rate != null && rate > 0) hub.approval = rate;
    if (post.data.category === '유출 검증') hub.rumor = post;
    if (post.data.specMetrics) hub.spec = post;
  }
  return [...map.values()].sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name, 'ko'));
}
export function specRequirement(post: Post | null): { min: number; rec: number; vram: number; ram: number; known: boolean } {
  const text = `${post?.data.specMetrics?.optimizationTier ?? ''} ${post?.body ?? ''}`;
  if (/RTX 3060|RTX 2060/.test(text)) return { min: 45, rec: 60, vram: 8, ram: 16, known: true };
  if (/GTX 1660|RX 5600/.test(text)) return { min: 38, rec: 52, vram: 6, ram: 16, known: true };
  if (/GTX 1060|RX 580/.test(text)) return { min: 28, rec: 42, vram: 4, ram: 16, known: true };
  if (/GTX 960/.test(text)) return { min: 18, rec: 30, vram: 2, ram: 12, known: true };
  return { min: 40, rec: 58, vram: 8, ram: 16, known: false };
}

/** 허브에 실제로 보여줄 수 있는 데이터 항목 수. 없는 정보는 세지 않는다. */
export function hubDataPoints(hub: GameHub): number {
  const d = hub.posts[0]?.data;
  if (!d) return 0;
  return [hub.approval, d.priceKrw, d.releaseDate, d.developer, d.koreanSupport, d.appId ?? d.steamAppId, d.avgPlaytimeHours]
    .filter((v) => v !== undefined && v !== null && v !== '').length;
}
/**
 * 얇은 페이지 방지: 관련 기사 2편 이상이거나, 기사 1편이어도
 * 가격·평가·출시·개발사 등 실제 데이터가 2개 이상 있을 때만 허브를 연다.
 */
export const hubEligible = (hub: GameHub) => hub.posts.length >= 2 || hubDataPoints(hub) >= 2;
export const eligibleHubs = (posts: Post[]) => buildGameHubs(posts).filter(hubEligible);
