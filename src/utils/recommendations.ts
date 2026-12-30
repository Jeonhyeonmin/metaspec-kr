import type { Post } from './posts';
import { cleanGameName, gameIdentityKey, gameNameOf } from './games';
import { categoryDisplayName } from './categories';
import { positiveRateOf } from './steamRating';

export interface DiscoveryItem { post: Post; reason: string; metric: string | null }

const norm = (s: string) => cleanGameName(s).toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
const gameKey = (p: Post) => { const name = gameNameOf(p); return name ? gameIdentityKey(name) : ''; };
const isSpec = (p: Post) => /사양|최적화|벤치마크|프레임|PC이식/.test(`${p.data.title} ${p.data.tags.join(' ')}`);
const GENERIC_TAG = /^(메타스펙|게임소식|게임리뷰|스팀게임리뷰|트렌드|유출검증|게임|스팀|steam|뉴스|업데이트|이벤트|공지|출시|할인|세일|리뷰|분석|데이터|pc|콘솔|모바일|rpg|액션|인디|멀티플레이|협동|fps)$/i;
const sharedTags = (a: Post, b: Post) => b.data.tags.filter((t) => a.data.tags.includes(t) && !GENERIC_TAG.test(t.replace(/\s/g, '')));

export function keyMetric(p: Post): string | null {
  const rate = positiveRateOf(p.data);
  if (rate != null) return `스팀 긍정률 ${rate}%`;
  if (p.data.metrics?.[0] && !/긍정률/.test(p.data.metrics[0].label)) return `${p.data.metrics[0].label} ${p.data.metrics[0].value}`;
  if (p.data.category === '유출 검증' && (p.data.credibility_score ?? p.data.rumor_score) != null)
    return `신빙성 ${p.data.credibility_score ?? p.data.rumor_score}/100`;
  if (p.data.priceKrw && p.data.avgPlaytimeHours)
    return `시간당 약 ${Math.round(p.data.priceKrw / p.data.avgPlaytimeHours).toLocaleString('ko-KR')}원`;
  return null;
}

/** 읽은 글의 다음 단계로 이어지는 기사 2~3건. 같은 게임, 다음 카테고리, 겹치는 태그 순으로 점수를 매긴다. */
export function nextReads(current: Post, all: Post[], limit = 3): DiscoveryItem[] {
  const flow: Record<string, string[]> = {
    '유출 검증': ['게임 소식', '게임 리뷰', '트렌드'],
    '게임 소식': ['게임 리뷰', '트렌드', '유출 검증'],
    '트렌드': ['게임 리뷰', '게임 소식', '유출 검증'],
    '게임 리뷰': ['트렌드', '게임 소식', '유출 검증'],
  };
  const desired = flow[current.data.category] ?? [];
  const scored = all.filter((p) => p.id !== current.id).map((p) => {
    const sameGame = gameKey(p) !== '' && gameKey(p) === gameKey(current);
    const sameDeveloper = Boolean(current.data.developer && p.data.developer && norm(current.data.developer) === norm(p.data.developer));
    const samePublisher = Boolean(current.data.publisher && p.data.publisher && norm(current.data.publisher) === norm(p.data.publisher));
    const tags = sharedTags(current, p);
    const flowRank = desired.indexOf(p.data.category);
    let score = (sameGame ? 100 : 0) + (sameDeveloper ? 45 : 0) + (samePublisher ? 30 : 0) + tags.length * 14;
    if (flowRank >= 0 && (sameGame || sameDeveloper || samePublisher || tags.length >= 2)) score += 42 - flowRank * 10;
    if ((current.data.category === '유출 검증' || current.data.category === '게임 소식') && isSpec(p)) score += 18;
    if (current.data.category === '게임 리뷰' && isSpec(p)) score += 18;
    const reason = sameGame
      ? `같은 타이틀의 ${isSpec(p) ? '사양 분석' : categoryDisplayName(p.data.category)}`
      : sameDeveloper ? `${current.data.developer} 관련 기사`
      : samePublisher ? `${current.data.publisher} 관련 기사`
      : tags.length >= 2 ? `공통 주제 ${tags.slice(0, 2).join(', ')}`
      : '';
    return { post: p, reason, metric: keyMetric(p), score };
  }).filter((x) => x.reason)
    .sort((a, b) => b.score - a.score || b.post.data.pubDate.valueOf() - a.post.data.pubDate.valueOf());

  const picked: typeof scored = [];
  for (const item of scored) {
    if (picked.length >= limit) break;
    // 첫 건 이후에는 카테고리나 게임이 겹치지 않는 후보를 먼저 채워 흐름을 넓힌다.
    if (picked.length > 0 && picked.some((x) => x.post.data.category === item.post.data.category && gameKey(x.post) === gameKey(item.post))) continue;
    picked.push(item);
  }
  for (const item of scored) {
    if (picked.length >= limit) break;
    if (!picked.includes(item)) picked.push(item);
  }
  return picked.map(({ post, reason, metric }) => ({ post, reason, metric }));
}

const ENGINES: [RegExp, string][] = [
  [/언리얼\s*엔진\s*5|Unreal\s*Engine\s*5|\bUE5\b/i, '언리얼 엔진 5 기반'],
  [/언리얼\s*엔진\s*4|Unreal\s*Engine\s*4|\bUE4\b/i, '언리얼 엔진 4 기반'],
  [/\bUnity\b|유니티\s*엔진/i, 'Unity 기반'],
  [/Source\s*2|소스\s*2\s*엔진/i, 'Source 2 기반'],
  [/REDengine/i, 'REDengine 기반'],
  [/id\s*Tech/i, 'id Tech 기반'],
  [/Godot|고도\s*엔진/i, 'Godot 기반'],
];
const GENRES = ['액션', 'RPG', 'FPS', '슈팅', '시뮬레이션', '전략', '공포', '격투', '레이싱', '플랫폼', '로그라이크', '덱빌딩', '오픈월드', '멀티플레이', '협동', '인디', '어드벤처', '퍼즐', '스포츠', '축구', '비행슈팅', '파티게임', '캐주얼', '경영', '도시건설', 'e스포츠'];

function enginesOf(p: Post): string[] {
  const found = new Set<string>();
  if (p.data.engine) found.add(`${p.data.engine} 기반`);
  const text = `${p.data.title} ${p.data.tags.join(' ')} ${p.body ?? ''}`;
  for (const [re, label] of ENGINES) if (re.test(text)) found.add(label);
  return [...found];
}
function genresOf(p: Post): string[] {
  const text = `${p.data.gameTitle} ${p.data.tags.join(' ')}`;
  return GENRES.filter((g) => text.toLocaleLowerCase('ko-KR').includes(g.toLocaleLowerCase('ko-KR')));
}

/** 다른 게임 중 같은 엔진, 개발사, 장르를 공유하는 기사. 확인된 근거가 있을 때만 라벨을 붙인다. */
export function clusterReads(current: Post, all: Post[], excludeIds: Set<string>, limit = 3): DiscoveryItem[] {
  const curEngines = enginesOf(current);
  const curGenres = genresOf(current);
  const scored = all
    .filter((p) => p.id !== current.id && !excludeIds.has(p.id) && gameKey(p) !== gameKey(current))
    .map((p) => {
      const engine = enginesOf(p).find((e) => curEngines.includes(e));
      const sameDev = Boolean(current.data.developer && p.data.developer && norm(current.data.developer) === norm(p.data.developer));
      const genres = genresOf(p).filter((g) => curGenres.includes(g));
      const tags = sharedTags(current, p);
      const score = (engine ? 60 : 0) + (sameDev ? 55 : 0) + genres.length * 16 + tags.length * 8;
      const reason = engine ?? (sameDev ? `${current.data.developer} 개발` : genres.length ? `${genres.slice(0, 2).join('/')} 계열` : tags.length ? `공통 주제 ${tags[0]}` : '');
      return { post: p, reason, metric: keyMetric(p), score };
    })
    .filter((x) => x.score > 0 && x.reason)
    .sort((a, b) => b.score - a.score || b.post.data.pubDate.valueOf() - a.post.data.pubDate.valueOf());
  const picked: typeof scored = [];
  const seenGames = new Set<string>();
  for (const item of scored) {
    if (picked.length >= limit) break;
    const key = gameKey(item.post);
    if (key && seenGames.has(key)) continue;
    seenGames.add(key);
    picked.push(item);
  }
  return picked.map(({ post, reason, metric }) => ({ post, reason, metric }));
}
