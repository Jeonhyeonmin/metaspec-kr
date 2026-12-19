import type { Post } from './posts';
import { positiveRateOf, steamPositiveRate } from './steamRating';
export const cleanGameName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();
/** 띄어쓰기·구두점만 다른 표기를 같은 게임으로 묶는 식별 키. GTA6와 GTA 6가 갈라지지 않게 한다. */
export const gameIdentityKey = (name: string) => cleanGameName(name).toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
// 기존 허브 주소와 표시명을 고정해야 하는 대표 표기. 키는 gameIdentityKey 기준이다.
const CANONICAL_GAMES: Record<string, { name: string; slug: string }> = {
  gta6: { name: 'GTA 6', slug: 'gta-6' },
  plateup: { name: 'PlateUp!', slug: 'plateup' },
};
export const canonicalGameName = (name: string) => CANONICAL_GAMES[gameIdentityKey(name)]?.name ?? cleanGameName(name);
export function gameSlug(name: string): string {
  const canonical = CANONICAL_GAMES[gameIdentityKey(name)];
  if (canonical) return canonical.slug;
  const cleaned = cleanGameName(name);
  const paren = name.match(/\(([^)]*)\)\s*$/)?.[1];
  const base = paren && /[a-zA-Z]/.test(paren) ? paren : cleaned;
  return base.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
}
const GENRE_OR_DEV = /(시뮬레이션|경쟁형\s*FPS|공포\s*게임|액션\s*게임|덱빌딩|오픈월드\s*RPG|장르|스팀\s*세일|PC·콘솔|OmniBook|LarianStudios|스튜디오$|Studios?$|게임즈$|Games$|^(스팀|steam|소니|밸브|닌텐도|마이크로소프트|에픽게임즈 ?스토어|일렉트로닉 ?아츠|rusty ?lake|xbox|xbox ?game ?pass|게임패스|playstation|위쳐|halo|스타워즈|젤다의 ?전설)$)/i;
/** 실제 단일 게임 타이틀만 허브로 만든다. 장르·플랫폼·개발사·하드웨어명은 제외한다. */
export function gameNameOf(post: Post): string | null {
  const name = (post.data.game ?? post.data.gameTitle ?? '').trim();
  if (!name || GENRE_OR_DEV.test(name)) return null;
  return name;
}
export interface GameHub { key: string; slug: string; name: string; posts: Post[]; approval: number | null; rumor: Post | null; spec: Post | null }
export function buildGameHubs(posts: Post[]): GameHub[] {
  const map = new Map<string, GameHub>();
  for (const post of posts) {
    const gameName = gameNameOf(post);
    if (!gameName) continue;
    const key = gameIdentityKey(gameName);
    if (!map.has(key)) map.set(key, { key, slug: gameSlug(gameName), name: canonicalGameName(gameName), posts: [], approval: null, rumor: null, spec: null });
    const hub = map.get(key)!;
    // 대표 표기는 띄어쓰기가 있는 쪽을 우선해 GTA6보다 GTA 6를 남긴다.
    const candidateName = canonicalGameName(gameName);
    if (!CANONICAL_GAMES[key] && candidateName.includes(' ') && !hub.name.includes(' ')) {
      hub.name = candidateName;
      hub.slug = gameSlug(gameName);
    }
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
  const has = (field: string) => hub.posts.some((post) => {
    const value = (post.data as any)[field];
    return value !== undefined && value !== null && value !== '';
  });
  return [hub.approval != null, has('priceKrw'), has('releaseDate'), has('developer'), has('koreanSupport'),
    hub.posts.some((post) => post.data.appId ?? post.data.steamAppId), has('avgPlaytimeHours')]
    .filter(Boolean).length;
}
/**
 * 얇은 페이지 방지: 관련 기사 2편 이상이거나, 기사 1편이어도
 * 가격·평가·출시·개발사 등 실제 데이터가 2개 이상 있을 때만 허브를 연다.
 */
export const hubEligible = (hub: GameHub) => hub.posts.length >= 2 || hubDataPoints(hub) >= 2;
export const eligibleHubs = (posts: Post[]) => buildGameHubs(posts).filter(hubEligible);
