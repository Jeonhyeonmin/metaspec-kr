import type { GameHub } from './games';

/**
 * 메타스펙 스코어: 확인 가능한 실제 점수만 100점 기준으로 환산해 평균 낸다.
 * 수집되지 않은 출처는 없는 것으로 두고 지어내지 않는다.
 * 스팀, 에픽게임즈, 구글 플레이, 애플 앱스토어, 갤럭시 스토어,
 * 오픈크리틱, 메타크리틱 중 확인된 점수만 평균에 포함된다.
 */
export interface ScoreSource { key: string; label: string; score: number; raw: string }
export interface MetaspecScore { score: number; display: string; sources: ScoreSource[]; sample: number }

const clamp100 = (v: number) => Math.max(0, Math.min(100, v));

export function metaspecScore(hub: GameHub): MetaspecScore | null {
  const seed: any = hub.seed ?? {};
  const sources: ScoreSource[] = [];
  const add = (key: string, label: string, value: unknown, scale: number, raw: (v: number) => string) => {
    const v = typeof value === 'number' ? value : null;
    if (v == null || !Number.isFinite(v) || v <= 0) return;
    sources.push({ key, label, score: clamp100((v / scale) * 100), raw: raw(v) });
  };
  add('steam', '스팀', hub.approval ?? seed.positiveRate, 100, (v) => `긍정률 ${Math.round(v)}%`);
  add('epic', '에픽게임즈', seed.epicRating, 5, (v) => `${v.toFixed(1)} / 5`);
  add('googlePlay', '구글 플레이', seed.googlePlayRating, 5, (v) => `${v.toFixed(1)} / 5`);
  add('apple', '애플 앱스토어', seed.appStoreRating, 5, (v) => `${v.toFixed(1)} / 5`);
  add('galaxy', '갤럭시 스토어', seed.galaxyRating, 5, (v) => `${v.toFixed(1)} / 5`);
  add('opencritic', '오픈크리틱', seed.opencriticScore, 100, (v) => `${Math.round(v)} / 100`);
  add('metacritic', '메타크리틱', seed.metacriticScore, 100, (v) => `${Math.round(v)} / 100`);
  if (!sources.length) return null;
  const score = sources.reduce((sum, s) => sum + s.score, 0) / sources.length;
  const sample = [seed.reviewCount, seed.epicRatingCount, seed.googlePlayRatingCount, seed.appStoreRatingCount, seed.galaxyRatingCount, seed.opencriticReviewCount].reduce((sum, v) => sum + (typeof v === 'number' ? v : 0), 0);
  return { score, display: (score / 10).toFixed(1), sources, sample };
}

export interface ScoredGame { hub: GameHub; score: MetaspecScore }

/** 표본이 너무 작은 게임이 100점으로 상위를 차지하지 않게 최소 표본을 둔다. */
const NON_GAME_GENRES = new Set(['유틸리티', '애니메이션과 모델링', '디자인과 일러스트레이션', '사진 편집', '오디오 제작', '동영상 제작', '소프트웨어 교육', '웹 퍼블리싱']);
const GAME_GENRES = new Set(['액션', '어드벤처', 'RPG', '인디', '시뮬레이션', '전략', '캐주얼', '대규모 멀티플레이어', '레이싱', '스포츠', 'Free To Play', '앞서 해보기']);
export const isNonGameTool = (hub: GameHub) => {
  const genres: string[] = hub.seed?.genres ?? [];
  return genres.some((g) => NON_GAME_GENRES.has(g)) && !genres.some((g) => GAME_GENRES.has(g) && g !== '캐주얼' && g !== '인디');
};
export function rankedByScore(hubs: GameHub[], limit = 100): ScoredGame[] {
  return hubs
    .filter((hub) => hub.seed?.metascoreEnabled && !isNonGameTool(hub))
    .map((hub) => ({ hub, score: metaspecScore(hub) }))
    .filter((x): x is ScoredGame => Boolean(x.score) && x.score!.sample >= 1000 && Boolean(x.hub.seed?.headerImage))
    .sort((a, b) => b.score.score - a.score.score || b.score.sample - a.score.sample)
    .slice(0, limit);
}

/**
 * 추천 기본 점수: 메타스펙 스코어만으로 줄 세우지 않고
 * 평가 표본·동접 인기도, 출시 신선도, 관련 기사 유무를 함께 본다.
 * 개인 기록이 있는 사용자는 화면에서 관심·최근 기록 가중치를 더해 다시 정렬한다.
 */
export function recommendationBase(item: ScoredGame, maxPopularity: number, now = Date.now()): number {
  const popularity = (Math.log10(1 + item.score.sample + (item.hub.seed?.ccu ?? 0) * 12) / Math.max(1, maxPopularity)) * 14;
  const release = Date.parse(item.hub.seed?.releaseDate ?? '');
  const ageYears = Number.isFinite(release) && release <= now ? (now - release) / (365.25 * 24 * 60 * 60 * 1000) : 99;
  const freshness = ageYears <= 1 ? 4 : ageYears <= 3 ? 2.5 : ageYears <= 6 ? 1 : 0;
  return item.score.score * 0.58 + popularity + freshness + (item.hub.posts.length > 0 ? 2 : 0);
}

/** 홈 추천순: 점수순이 아니라 추천 기본 점수순으로 후보를 고른다. */
export function recommendedByScore(hubs: GameHub[], limit = 8): ScoredGame[] {
  const ranked = rankedByScore(hubs, 500);
  const maxPopularity = Math.max(1, ...ranked.map((item) => Math.log10(1 + item.score.sample + (item.hub.seed?.ccu ?? 0) * 12)));
  const now = Date.now();
  return ranked
    .map((item) => ({ item, base: recommendationBase(item, maxPopularity, now) }))
    .sort((a, b) => b.base - a.base || b.item.score.score - a.item.score.score)
    .slice(0, limit)
    .map(({ item }) => item);
}
