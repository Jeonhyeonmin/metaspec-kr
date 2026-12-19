import type { GameHub } from './games';

/**
 * 메타스펙 스코어: 확인 가능한 실제 점수만 100점 기준으로 환산해 평균 낸다.
 * 수집되지 않은 출처는 없는 것으로 두고 지어내지 않는다.
 * 현재 DB에 실제로 있는 출처는 스팀 긍정률과 애플 앱스토어 평점이며,
 * 나머지 출처 필드가 수집되면 자동으로 평균에 포함된다.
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
  const sample = (seed.reviewCount ?? 0) + (seed.appStoreRatingCount ?? 0);
  return { score, display: (score / 10).toFixed(1), sources, sample };
}

export interface ScoredGame { hub: GameHub; score: MetaspecScore }

/** 표본이 너무 작은 게임이 100점으로 상위를 차지하지 않게 최소 표본을 둔다. */
export function rankedByScore(hubs: GameHub[], limit = 100): ScoredGame[] {
  return hubs
    .filter((hub) => hub.seed?.metascoreEnabled)
    .map((hub) => ({ hub, score: metaspecScore(hub) }))
    .filter((x): x is ScoredGame => Boolean(x.score) && x.score!.sample >= 1000 && Boolean(x.hub.seed?.headerImage))
    .sort((a, b) => b.score.score - a.score.score || b.score.sample - a.score.sample)
    .slice(0, limit);
}

/** 홈 추천: 기사가 있는 고득점 게임을 먼저, 나머지는 고득점 순으로 채운다. */
export function recommendedByScore(hubs: GameHub[], limit = 8): ScoredGame[] {
  const ranked = rankedByScore(hubs, 300);
  const withArticle = ranked.filter((x) => x.hub.posts.length > 0);
  const rest = ranked.filter((x) => x.hub.posts.length === 0);
  const seen = new Set<string>();
  const out: ScoredGame[] = [];
  for (const item of [...withArticle, ...rest]) {
    if (seen.has(item.hub.slug)) continue;
    seen.add(item.hub.slug);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
