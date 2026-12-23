import type { Post } from './posts';
import { positiveRateOf, steamPositiveRate } from './steamRating';
import gamesDb from '../data/games-db.json';

/** 매일 크롤링으로 등록되는 주요 게임 DB 항목. 실제 확인된 값만 담는다. */
export interface SeedGame {
  slug: string; name: string; steamAppId: number;
  /** 한국어 이름(공식 상점명·통용 표기). 없으면 표시하지 않는다. */
  nameKo?: string;
  /** 한·영 별칭. 한국어/영어 어느 쪽으로 검색해도 찾게 한다. */
  aliases?: string[];
  developer?: string; publisher?: string; genres?: string[]; platforms?: string[];
  releaseDate?: string; headerImage?: string; description?: string;
  positiveRate?: number | null; reviewCount?: number; priceKrw?: number; ccu?: number;
}
export const seedGames: SeedGame[] = ((gamesDb as any).games ?? []) as SeedGame[];
export const cleanGameName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').trim();
/** 띄어쓰기·구두점만 다른 표기를 같은 게임으로 묶는 식별 키. GTA6와 GTA 6가 갈라지지 않게 한다. */
export const gameIdentityKey = (name: string) => cleanGameName(name).toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
// 기존 허브 주소와 표시명을 고정해야 하는 대표 표기. 키는 gameIdentityKey 기준이다.
const CANONICAL_GAMES: Record<string, { name: string; slug: string }> = {
  // GTA 시리즈는 작품을 합치지 않고 표시명 언어만 영어로 통일한다.
  // 한국어·영어 정식명으로 들어와도 같은 작품 허브로 연결한다.
  gta6: { name: 'GTA 6', slug: 'gta-6' },
  grandtheftautovi: { name: 'GTA 6', slug: 'gta-6' },
  grandtheftauto6: { name: 'GTA 6', slug: 'gta-6' },
  '그랜드테프트오토6': { name: 'GTA 6', slug: 'gta-6' },
  gta5: { name: 'GTA 5', slug: 'grand-theft-auto-v-enhanced' },
  grandtheftautov: { name: 'GTA 5', slug: 'grand-theft-auto-v-enhanced' },
  grandtheftautovenhanced: { name: 'GTA 5', slug: 'grand-theft-auto-v-enhanced' },
  grandtheftauto5: { name: 'GTA 5', slug: 'grand-theft-auto-v-enhanced' },
  '그랜드테프트오토5': { name: 'GTA 5', slug: 'grand-theft-auto-v-enhanced' },
  gta4: { name: 'GTA 4', slug: 'grand-theft-auto-iv-the-complete-edition' },
  grandtheftautoiv: { name: 'GTA 4', slug: 'grand-theft-auto-iv-the-complete-edition' },
  grandtheftautoivthecompleteedition: { name: 'GTA 4', slug: 'grand-theft-auto-iv-the-complete-edition' },
  grandtheftauto4: { name: 'GTA 4', slug: 'grand-theft-auto-iv-the-complete-edition' },
  '그랜드테프트오토4': { name: 'GTA 4', slug: 'grand-theft-auto-iv-the-complete-edition' },
  grandtheftautosanandreas: { name: 'GTA: San Andreas', slug: 'grand-theft-auto-san-andreas-the-definitive-edition' },
  '그랜드테프트오토산안드레아스': { name: 'GTA: San Andreas', slug: 'grand-theft-auto-san-andreas-the-definitive-edition' },
  plateup: { name: 'PlateUp!', slug: 'plateup' },
};
export const canonicalGameName = (name: string) => CANONICAL_GAMES[gameIdentityKey(name)]?.name ?? cleanGameName(name);
/**
 * 게임 허브 대표 이미지. 기사와 완전히 독립적으로 운영한다.
 * 공식 헤더 이미지(수동 지정 > 게임 DB 공식 헤더)만 쓰고, 기사 본문·표지 이미지는
 * 새 기사가 나올 때마다 대표 이미지가 바뀌므로 절대 쓰지 않는다. 공식 이미지가
 * 없으면 기사 이미지로 메우지 않고 비운다.
 */
const MANUAL_HUB_IMAGES: Record<string, string> = {
  // Rockstar 공식 사이트 대표 키아트. 스팀에 없어 게임 DB 헤더가 없는 게임.
  'gta-6': 'https://cms-static-prod.ros.rockstargames.com/images/18izrhn535ym/4Y9ndYVEuDqZwNHX8BBQDw/bb6935bf1cfe88539720ba62536f1278/5JWPvGRU4Kht1msf5Dz8tD.jpg?w=1200&fm=webp',
};
const seedImageBySlug = new Map(seedGames.filter((g) => g.headerImage).map((g) => [g.slug, g.headerImage!]));
const seedImageByKey = new Map<string, string>();
for (const g of seedGames) {
  if (!g.headerImage) continue;
  for (const n of [g.name, g.nameKo, ...(g.aliases ?? [])]) {
    if (n && !seedImageByKey.has(gameIdentityKey(n))) seedImageByKey.set(gameIdentityKey(n), g.headerImage);
  }
}
export const hubImage = (hub: GameHub): string | null =>
  MANUAL_HUB_IMAGES[hub.slug] ?? hub.seed?.headerImage ?? seedImageBySlug.get(hub.slug)
  ?? seedImageByKey.get(gameIdentityKey(hub.name)) ?? seedImageByKey.get(gameIdentityKey(hub.displayName)) ?? null;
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
export interface GameHub { key: string; slug: string; name: string; displayName: string; nameKo?: string; aliases: string[]; posts: Post[]; approval: number | null; rumor: Post | null; spec: Post | null; seed?: SeedGame }
/** 기사에서 파생된 허브의 한·영 별칭. 시드 DB에 없는 게임도 양쪽으로 찾게 한다. */
const HUB_ALIASES: Record<string, string[]> = {
  'gta-6': ['그랜드 테프트 오토 6', 'GTA6', '지티에이6', '그타6', 'Grand Theft Auto VI', 'Grand Theft Auto 6'],
  'plateup': ['플레이트업', 'Plate Up'],
};
const addAlias = (hub: GameHub, value?: string | null) => {
  const v = (value ?? '').trim();
  if (v && v !== hub.name && !hub.aliases.includes(v)) hub.aliases.push(v);
};
/** 검색어 정규화: 띄어쓰기·구두점·대소문자를 무시한다. '도타2'와 '도타 2', 'eldenring'과 'ELDEN RING'을 같게 본다. */
export const normalizeSearch = (value: string) => value.toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
export const gameSearchText = (hub: GameHub) =>
  normalizeSearch([hub.name, hub.nameKo ?? '', ...hub.aliases, hub.seed?.developer ?? '', hub.slug].join(' '));
export const matchesGameQuery = (hub: GameHub, query: string) => {
  const q = normalizeSearch(query);
  return !q || gameSearchText(hub).includes(q);
};
export function buildGameHubs(posts: Post[]): GameHub[] {
  const map = new Map<string, GameHub>();
  for (const post of posts) {
    const gameName = gameNameOf(post);
    if (!gameName) continue;
    const identity = gameIdentityKey(gameName);
    const key = CANONICAL_GAMES[identity]?.slug ?? identity;
    if (!map.has(key)) map.set(key, { key, slug: gameSlug(gameName), name: canonicalGameName(gameName), displayName: canonicalGameName(gameName), aliases: [], posts: [], approval: null, rumor: null, spec: null });
    const hub = map.get(key)!;
    // 대표 표기는 띄어쓰기가 있는 쪽을 우선해 GTA6보다 GTA 6를 남긴다.
    const candidateName = canonicalGameName(gameName);
    if (!CANONICAL_GAMES[identity] && candidateName.includes(' ') && !hub.name.includes(' ')) {
      hub.name = candidateName;
      hub.slug = gameSlug(gameName);
    }
    hub.posts.push(post);
    addAlias(hub, gameName);
    // 수집 파일 값이 있으면 그게 기준이다. 기사별 옛 수치가 먼저 잡혀도 덮는다.
    const live = steamPositiveRate(post.data.steamAppId ?? post.data.appId);
    const rate = positiveRateOf(post.data);
    if (live != null) hub.approval = live;
    else if (hub.approval == null && rate != null && rate > 0) hub.approval = rate;
    if (post.data.category === '유출 검증') hub.rumor = post;
    if (post.data.specMetrics) hub.spec = post;
  }
  // 주요 게임 DB 사전 세팅: 기사가 없어도 허브·게시판·갤러리·정보가 미리 열린다.
  const usedSlugs = new Set([...map.values()].map((h) => h.slug));
  // 기사 허브를 이름·별칭·주소로 한 번만 색인한다. 시드마다 전체를 훑으면 빌드가 느려진다.
  const hubByIdentity = new Map<string, GameHub>();
  for (const hub of map.values()) {
    for (const n of [hub.name, hub.slug, ...hub.aliases]) {
      const k = gameIdentityKey(n);
      if (!hubByIdentity.has(k)) hubByIdentity.set(k, hub);
    }
  }
  for (const seed of seedGames) {
    const key = gameIdentityKey(seed.name);
    // 한국어 정식명으로 먼저 만들어진 기사 허브와 같은 작품이면 주소로 합친다.
    const existing = map.get(key) ?? [seed.slug, seed.nameKo, ...(seed.aliases ?? [])].filter(Boolean).map((n) => hubByIdentity.get(gameIdentityKey(n as string))).find(Boolean);
    if (existing) {
      existing.seed = seed;
      existing.nameKo = seed.nameKo;
      addAlias(existing, seed.name);
      for (const alias of seed.aliases ?? []) addAlias(existing, alias);
      if (existing.approval == null && seed.positiveRate != null) existing.approval = seed.positiveRate;
      continue;
    }
    let slug = seed.slug;
    if (usedSlugs.has(slug)) slug = `${slug}-${seed.steamAppId}`;
    usedSlugs.add(slug);
    map.set(key, { key, slug, name: seed.name, displayName: seed.name, nameKo: seed.nameKo, aliases: [...(seed.aliases ?? [])], posts: [], approval: seed.positiveRate ?? null, rumor: null, spec: null, seed });
  }
  for (const hub of map.values()) for (const alias of HUB_ALIASES[hub.slug] ?? []) addAlias(hub, alias);
  // 표시명은 한국 매체에서 많이 보는 명칭 하나만. 검색은 name·nameKo·aliases 전부로 된다.
  for (const hub of map.values()) hub.displayName = hub.nameKo && /[가-힣]/.test(hub.nameKo) ? hub.nameKo : hub.name;
  unifySeriesDisplayNames([...map.values()]);
  return [...map.values()].sort((a, b) =>
    b.posts.length - a.posts.length
    || (b.seed?.ccu ?? 0) - (a.seed?.ccu ?? 0)
    || a.name.localeCompare(b.name, 'ko'));
}
/**
 * 시리즈 표시명 언어 통일. 같은 시리즈 안에서 한국어 표기와 영어 표기가
 * 섞이면 안 된다(GTA 6 옆에 그랜드 테프트 오토 5가 붙는 식).
 * - GTA 시리즈는 국내 통용 표기인 영어 GTA N으로 통일한다.
 * - 그 외에는 한국어 표기가 있는 시리즈를 한국어로 통일한다. 한국어 이름이
 *   없는 작품은 형제 작품의 한국어 어간에 번호·부제를 붙여 만든다.
 *   잘못 연결된 한국어 이름(어간이 시리즈와 다른 경우)도 함께 바로잡는다.
 */
const ROMAN_TO_ARABIC: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13', xiv: '14', xv: '15', xvi: '16' };
const EDITION_WORDS = /\b(enhanced|complete|definitive|remastered|remake|goty|game of the year|director'?s cut|special|deluxe|ultimate|anniversary|edition|reloaded|intergrade|windows|hd|vr)\b/gi;
function seriesStem(name: string): string {
  const head = cleanGameName(name).replace(/[®™]/g, '').replace(/\s*\([^)]*\)\s*$/, '').split(/[:–—]|\s-\s/)[0];
  return head.replace(EDITION_WORDS, '').replace(/\s+(?:[\d,]+|[IVX]+)\s*$/i, '').replace(/[®™]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function koreanStem(display: string): string {
  const words = display.replace(/[®™]/g, '').split(/[:–—]|\s-\s/)[0].split(/\s+/).filter(Boolean);
  const cut = words.findIndex((w, i) => i > 0 && /^(?:\d+|RE\d+|[IVX]+)$/i.test(w));
  return (cut > 0 ? words.slice(0, cut) : words).join(' ');
}
const SERIES_KO_STEM: Record<string, string> = { ark: '아크', warhammer: '워해머', batman: '배트맨', mafia: '마피아', 'total war': '토탈워', 'age of empires': '에이지 오브 엠파이어', 'the elder scrolls': '엘더스크롤', 'call of duty': '콜 오브 듀티' };
function unifySeriesDisplayNames(hubs: GameHub[]): void {
  const groups = new Map<string, GameHub[]>();
  for (const hub of hubs) {
    const stem = seriesStem(hub.name) === 'gta' ? 'grand theft auto' : seriesStem(hub.name);
    if (stem.replace(/\s/g, '').length < 3) continue;
    if (!groups.has(stem)) groups.set(stem, []);
    groups.get(stem)!.push(hub);
  }
  const koCounts = new Map<string, number>();
  for (const h of hubs) if (h.nameKo) koCounts.set(h.nameKo, (koCounts.get(h.nameKo) ?? 0) + 1);
  for (const [stem, group] of groups) {
    if (group.length < 2) continue;
    // 어간이 일반 단어라 별개 게임이 섞이는 경우는 시리즈로 보지 않는다.
    if (['left', 'the', 'life', 'code', 'love', 'foundation', 'trails'].includes(stem)) continue;
    if (stem === 'grand theft auto' || group.some((h) => h.slug === 'gta-6')) {
      for (const hub of group) {
        const m = hub.name.match(/\b(VI|IV|V|\d+)\b/) ?? hub.displayName.match(/(\d+)\s*$/);
        const num = m ? (ROMAN_TO_ARABIC[m[1].toLowerCase()] ?? m[1]) : null;
        hub.displayName = hub.slug === 'gta-6' ? 'GTA 6'
          : /san andreas/i.test(hub.name) ? 'GTA: San Andreas'
          : num ? `GTA ${num}` : 'GTA';
        addAlias(hub, hub.nameKo);
      }
      continue;
    }
    // 영어 제목 뒤에 한국어 제목을 붙인 이름은 한쪽 언어로 정리한다.
    // 형제 작품이 한국어면 한국어 부분만, 영어면 영어 원제만 쓴다.
    const hasPureKorean = group.some((h) => /^[가-힣]/.test(h.displayName));
    for (const hub of group) {
      if (!/^[A-Za-z]/.test(hub.displayName) || !/[가-힣]/.test(hub.displayName)) continue;
      addAlias(hub, hub.displayName);
      hub.displayName = hasPureKorean
        ? hub.displayName.slice(hub.displayName.search(/[가-힣]/)).trim()
        : cleanGameName(hub.name);
    }
    const korean = group.filter((h) => /[가-힣]/.test(h.displayName));
    if (!korean.length || korean.length === group.length && group.every((h) => koreanStem(h.displayName) === koreanStem(korean[0].displayName))) continue;
    // 시리즈 한국어 어간은 형제 작품들에서 가장 많이 쓰인 어간으로 정한다.
    const stemCount = new Map<string, number>();
    for (const h of korean) stemCount.set(koreanStem(h.displayName), (stemCount.get(koreanStem(h.displayName)) ?? 0) + 1);
    const koStem = SERIES_KO_STEM[stem] ?? [...stemCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
    for (const hub of group) {
      if (/[가-힣]/.test(hub.displayName) && (koCounts.get(hub.nameKo ?? '') ?? 0) < 2) continue;
      if (/[가-힣]/.test(hub.displayName) && koreanStem(hub.displayName) === koStem && !(hub.nameKo !== koStem && !/\d|[IVX]+\s*$/.test(hub.name))) continue;
      const rest = cleanGameName(hub.name).replace(/[®™]/g, '').split(/\s+/).slice(stem.split(' ').length).join(' ').replace(/^[\s:\-–—]+/, '').replace(EDITION_WORDS, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
      const words = rest.split(' ').map((w) => ROMAN_TO_ARABIC[w.replace(/:$/, '').toLowerCase()] ?? w.replace(/:$/, '')).filter((w) => w && !['-','–','—'].includes(w) && !/^[\d,]{4,}$/.test(w));
      const suffix = words.join(' ').trim();
      hub.displayName = suffix ? `${koStem} ${suffix}` : koStem;
      if (!hub.nameKo) hub.nameKo = hub.displayName;
    }
  }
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
 * 주요 게임 DB에 사전 세팅된 게임은 기사 없이도 허브·게시판·갤러리를 연다.
 * 그 외 기사 파생 게임은 얇은 페이지 방지 기준을 그대로 적용한다.
 */
export const hubEligible = (hub: GameHub) => Boolean(hub.seed) || hub.posts.length >= 2 || hubDataPoints(hub) >= 2;
export const eligibleHubs = (posts: Post[]) => buildGameHubs(posts).filter(hubEligible);
