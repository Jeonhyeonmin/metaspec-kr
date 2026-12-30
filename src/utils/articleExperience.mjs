// MetaSpec 2.0 Phase 6: 기사 유형, 출처, 관련 기사, 게임 허브 연결 규칙.
// 화면 컴포넌트와 테스트가 같은 규칙을 쓰도록 순수 함수로 둔다.

export const ARTICLE_TYPE_META = {
  news: { label: '뉴스', purpose: '확인된 사실과 업계에 미치는 영향을 빠르게 읽는 기사입니다.' },
  review: { label: '리뷰', purpose: '플레이 경험과 평가 근거를 함께 보고 구매 판단을 돕는 기사입니다.' },
  analysis: { label: '분석', purpose: '문제 제기부터 근거, 사례, 해석까지 이어서 읽는 기사입니다.' },
  opinion: { label: '오피니언', purpose: '작성자의 관점과 핵심 주장, 그 논거를 구분해 읽는 기사입니다.' },
  industry: { label: '산업', purpose: '기업과 시장의 변화가 게임과 독자에게 주는 영향을 읽는 기사입니다.' },
  guide: { label: '가이드', purpose: '조건과 선택지를 비교해 실제 결정을 돕는 기사입니다.' },
  'fact-check': { label: '유출 검증', purpose: '주장과 물증, 출처 전적을 나눠 신빙성을 판단하는 기사입니다.' },
};

const cleanGame = (name = '') => String(name).replace(/\s*\([^)]*\)\s*$/, '').trim();
const norm = (value = '') => cleanGame(value).toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
const gameKey = (post) => {
  const name = post?.data?.game ?? post?.data?.gameTitle ?? '';
  if (/(시뮬레이션|경쟁형\s*FPS|공포\s*게임|액션\s*게임|덱빌딩|오픈월드\s*RPG|장르|스팀\s*세일|PC·콘솔|OmniBook|LarianStudios|스튜디오$|Studios?$|게임즈$|Games$|^(스팀|steam|소니|밸브|닌텐도|마이크로소프트|에픽게임즈\s*스토어|일렉트로닉\s*아츠|rusty\s*lake|xbox|xbox\s*game\s*pass|게임패스|playstation|위쳐|halo|스타워즈|젤다의\s*전설)$)/i.test(String(name).trim())) return '';
  return norm(name);
};

/** 명시된 articleType이 우선이다. 없을 때만 기존 카테고리에서 파생한다. */
export function articleTypeOf(postOrData) {
  const data = postOrData?.data ?? postOrData ?? {};
  if (data.articleType && ARTICLE_TYPE_META[data.articleType]) return data.articleType;
  if (data.category === '게임 리뷰') return 'review';
  if (data.category === '유출 검증') return 'fact-check';
  const text = `${data.title ?? ''} ${(data.tags ?? []).join(' ')}`;
  // 공개 카테고리는 그대로 두고 내부 유형만 분리한다. 실적·공시 기사는 분석 목록 안의 산업 기사로 읽힌다.
  if (/실적|공시|분기\s*매출|영업이익|순이익|SEC\s*EDGAR/i.test(text)) return 'industry';
  if (data.category === '트렌드') return /가이드|기준|비교|사양|최적화/.test(text) ? 'guide' : 'analysis';
  return 'news';
}

const stripMarkdown = (text = '') => text
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/[*_`>#]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * 본문 출처 절의 링크를 우선 추출한다. 출처 절이 없으면 본문 외부 링크 중
 * 이미지와 자사 링크를 제외한다. 없는 출처를 만들지 않는다.
 */
export function extractArticleSources(body = '', limit = 8) {
  const sourceSection = String(body).match(/^##\s*출처\s*$([\s\S]*?)(?=^##\s|\s*$)/m)?.[1]
    ?? String(body).match(/^출처\s*:\s*(.+)$/m)?.[1]
    ?? '';
  const scope = sourceSection || String(body);
  const seen = new Set();
  const sources = [];
  for (const match of scope.matchAll(/(?<!!)\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const label = stripMarkdown(match[1]);
    let url;
    try { url = new URL(match[2]); } catch { continue; }
    if (/(^|\.)metaspecdaily\.com$/i.test(url.hostname)) continue;
    if (/\.(png|jpe?g|webp|gif|svg)$/i.test(url.pathname)) continue;
    const key = `${url.origin}${url.pathname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push({ label: label || url.hostname.replace(/^www\./, ''), url: url.href, host: url.hostname.replace(/^www\./, '') });
    if (sources.length >= limit) break;
  }
  return sources;
}

/* 읽는 시간: 산문만 센다. 링크 URL·이미지·캡션·출처 목록·표·
   소제목·차트 JSON을 세면 짧은 단신도 몇 분으로 부풀려진다.
   한국어 웹 기사 기준 분당 약 800자로 계산한다. */
export function readingMinutes(body = '') {
  let inSources = false;
  const lines = [];
  for (const raw of String(body).replace(/```[\s\S]*?```/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      inSources = /^(출처|원본 출처|참고 자료|독자 판단)$/.test(line.replace(/^#+\s*/, '').trim());
      continue;
    }
    if (inSources || line.startsWith('|') || line.startsWith('![') || line.startsWith('>')) continue;
    if (line.includes('이미지 출처') || /^\*[^*]+\*$/.test(line)) continue;
    lines.push(line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[*_`]/g, ''));
  }
  const chars = lines.join(' ').replace(/\s+/g, ' ').trim().length;
  return Math.max(1, Math.ceil(chars / 800));
}

const GENERIC_TAGS = /^(메타스펙|게임소식|게임리뷰|스팀게임리뷰|트렌드|유출검증|게임|스팀|steam|뉴스|업데이트|이벤트|공지|출시|할인|세일|리뷰|분석|데이터|pc|콘솔|모바일|rpg|액션|인디|멀티플레이|협동|fps)$/i;
export function isGenericTag(tag) {
  return GENERIC_TAGS.test(String(tag || '').replace(/\s/g, ''));
}
function sharedTags(a, b) {
  return (b.data.tags ?? []).filter((tag) => (a.data.tags ?? []).includes(tag) && !isGenericTag(tag));
}

/**
 * 관련 기사는 무작위가 아니라 같은 게임, 개발사·퍼블리셔, 공통 태그,
 * 같은 콘텐츠 유형 순으로 점수를 매기고 이유를 함께 반환한다.
 */
export function relatedArticles(current, all, { excludeIds = new Set(), limit = 3 } = {}) {
  const currentGame = gameKey(current);
  const currentType = articleTypeOf(current);
  return all
    .filter((post) => post.id !== current.id && !excludeIds.has(post.id))
    .map((post) => {
      const sameGame = Boolean(currentGame && gameKey(post) === currentGame);
      const sameDeveloper = Boolean(current.data.developer && post.data.developer && norm(current.data.developer) === norm(post.data.developer));
      const samePublisher = Boolean(current.data.publisher && post.data.publisher && norm(current.data.publisher) === norm(post.data.publisher));
      const sameEngine = Boolean(current.data.engine && post.data.engine && norm(current.data.engine) === norm(post.data.engine));
      const tags = sharedTags(current, post);
      const sameType = articleTypeOf(post) === currentType;
      const sameCategory = post.data.category === current.data.category;
      const ageDays = Math.max(0, (Date.now() - post.data.pubDate.valueOf()) / 86400000);
      const score = (sameGame ? 120 : 0) + (sameDeveloper ? 45 : 0) + (samePublisher ? 30 : 0)
        + (sameEngine ? 10 : 0) + Math.min(tags.length, 4) * 14
        + Math.max(0, 10 - ageDays / 30);
      // 같은 카테고리·유형·엔진만으로는 연관 기사로 올리지 않는다.
      // 같은 게임, 개발사, 퍼블리셔, 또는 구체 태그 2개 이상만 근거다.
      const reason = sameGame ? '같은 게임 기사'
        : sameDeveloper ? `${current.data.developer} 관련 기사`
        : samePublisher ? `${current.data.publisher} 관련 기사`
        : tags.length >= 2 ? `공통 주제 ${tags.slice(0, 2).join(', ')}`
        : '';
      return { post, reason, score, sameGame, tags };
    })
    .filter((item) => item.reason && item.score >= 28)
    .sort((a, b) => b.score - a.score || b.post.data.pubDate.valueOf() - a.post.data.pubDate.valueOf())
    .slice(0, limit);
}

/** 게임 허브의 산업 연결: 같은 개발사·퍼블리셔 기사만 근거로 삼는다. */
export function hubIndustryArticles(hub, all, limit = 3) {
  const hubIds = new Set(hub.posts.map((post) => post.id));
  const developers = new Set(hub.posts.map((post) => norm(post.data.developer ?? '')).filter(Boolean));
  const publishers = new Set(hub.posts.map((post) => norm(post.data.publisher ?? '')).filter(Boolean));
  return all
    .filter((post) => !hubIds.has(post.id))
    .map((post) => {
      const developer = norm(post.data.developer ?? '');
      const publisher = norm(post.data.publisher ?? '');
      const sameDeveloper = developer && developers.has(developer);
      const samePublisher = publisher && publishers.has(publisher);
      if (!sameDeveloper && !samePublisher) return null;
      const industryText = `${post.data.title ?? ''} ${(post.data.tags ?? []).join(' ')}`;
      const isIndustry = articleTypeOf(post) === 'industry'
        || /실적|공시|매출|시장|업계|산업|정책|인수|합병|구조조정|개발\s*인력|인공지능\s*도구|AI\s*도구/i.test(industryText);
      if (!isIndustry) return null;
      return {
        post,
        reason: sameDeveloper ? `${post.data.developer} 관련 기사` : `${post.data.publisher} 관련 기사`,
        score: (sameDeveloper ? 2 : 0) + (samePublisher ? 1 : 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || b.post.data.pubDate.valueOf() - a.post.data.pubDate.valueOf())
    .slice(0, limit);
}

/** 실제 패치 기록만 업데이트로 반환한다. 없으면 빈 배열이다. */
export function hubUpdateEntries(hub) {
  return hub.posts.flatMap((post) => (post.data.patchHistory ?? []).map((entry) => ({ ...entry, post })))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
