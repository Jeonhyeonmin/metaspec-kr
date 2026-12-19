import calendarData from '../data/calendar.json';
import eventsData from '../data/events.json';
import scheduleData from '../data/schedule.json';
import gamesDb from '../data/games-db.json';
import { normalizeSearch } from './games';
import { postThumbnail } from './posts';

export interface ScheduleItem {
  date: string;
  title: string;
  type: string;
  detail: string;
  link?: string;
  /** 공식 이벤트·스토어 사이트 (외부) */
  official?: string;
  until?: string;
  image?: string;
  /** 흰 로고 등 어두운 배경이 필요한 이미지 */
  imageBg?: string;
  /** 로고형 이미지면 'contain', 그 외 썸네일은 프레임을 채우는 cover */
  imageFit?: string;
  source?: string;
  gameSlug?: string;
  /** PC·PS·Xbox·Nintendo·Mobile */
  platforms?: string[];
  priority?: number;
  korean?: boolean;
  indie?: boolean;
  koreanSupport?: boolean;
  popularity?: number;
  popularityLabel?: string;
  genres?: string[];
  priceKrw?: number;
  free?: boolean;
  discountRate?: number;
  /** 한·영 별칭 검색 색인 */
  search?: string;
}

/**
 * 홈 일정과 월별 캘린더가 같은 데이터를 쓴다.
 * calendar/events 수동 등록 + AI 추출 schedule.json + 발행 기사 releaseDate 자동 파생.
 * 연결될 기사가 실제로 있을 때만 링크를 남기고, 없으면 링크 없이 표시한다.
 */

// 대한민국 국민으로서 기억해야 할 날. 게임 일정과 구분되는 '기념일' 유형으로
// 매년 자동 생성한다. 날짜·사실은 국가보훈부·천문연구원 달력자료 기준.
const MEMORIAL_DAYS: Array<[string, string, string]> = [
  ['03-01', '3·1절', '1919년 3·1운동으로 독립 의지를 세계에 알린 날'],
  ['03-26', '천안함 피격', '2010년 북한 어뢰 공격으로 천안함 용사 46명이 전사하고 구조 중 한주호 준위가 순직한 날'],
  ['04-16', '세월호 참사', '2014년 세월호 침몰로 304명이 희생된 날'],
  ['04-19', '4·19혁명 기념일', '1960년 부정선거에 맞서 민주주의를 지킨 날'],
  ['05-18', '5·18민주화운동 기념일', '1980년 광주에서 민주화를 위해 희생한 이들을 기리는 날'],
  ['06-06', '현충일', '나라를 위해 목숨을 바친 순국선열과 호국영령을 기리는 날'],
  ['06-10', '6·10민주항쟁 기념일', '1987년 민주화를 이뤄낸 6월 항쟁을 기리는 날'],
  ['06-25', '6·25전쟁일', '1950년 북한의 남침으로 한국전쟁이 시작된 날'],
  ['06-29', '제2연평해전', '2002년 서해를 지키다 윤영하 소령 등 6명이 전사한 날'],
  ['07-17', '제헌절', '1948년 대한민국 헌법이 공포된 날'],
  ['08-15', '광복절', '1945년 일제 강점에서 해방되고 1948년 대한민국 정부가 수립된 날'],
  ['10-03', '개천절', '단군이 고조선을 세운 날을 기리는 국경일'],
  ['10-09', '한글날', '세종대왕이 한글을 창제해 반포한 날'],
  ['11-23', '연평도 포격전', '2010년 북한의 포격 도발에 해병대가 맞서 싸운 날, 해병 2명과 민간인 2명 희생'],
];

export function buildSchedule(posts: { id: string; data: any }[]): ScheduleItem[] {
  const map = new Map<string, ScheduleItem>();
  const add = (item: ScheduleItem) => {
    const dup = [...map.values()].some((v) => v.date === item.date && v.type === item.type && (v.title === item.title || (item.gameSlug && v.gameSlug === item.gameSlug && (item.priority ?? 0) <= (v.priority ?? 0))));
    if (!dup) map.set(`${item.link ?? ''}|${item.date}|${item.title}`, item);
  };
  for (const e of eventsData as any[]) {
    add({ date: e.at.slice(0, 10), title: e.name, type: e.type, detail: e.desc, link: e.link, official: e.official, until: e.until, image: e.image, imageBg: e.imageBg, imageFit: e.imageFit, gameSlug: e.gameSlug, platforms: e.platforms, priority: 80 });
  }
  for (const e of calendarData as any[]) {
    add({ date: e.date, title: e.game, type: e.type, detail: e.platform, link: e.link, official: e.official, until: e.until, image: e.image, gameSlug: e.gameSlug, platforms: e.platforms, priority: 80 });
  }
  for (const e of scheduleData as any[]) {
    add({ date: e.date, title: e.title, type: e.type, detail: e.detail, link: e.link, official: e.official, until: e.until, image: e.image, imageBg: e.imageBg, imageFit: e.imageFit, source: e.source, gameSlug: e.gameSlug, platforms: e.platforms, priority: e.priority });
  }
  const today = new Date().toISOString().slice(0, 10);
  for (const post of posts) {
    const release = post.data.releaseDate;
    if (!release || !/^\d{4}-\d{2}-\d{2}$/.test(release) || release < today) continue;
    const haystack = `${post.data.title} ${JSON.stringify(post.data.metrics ?? [])}`;
    const type = haystack.includes('할인') ? '이벤트'
      : haystack.includes('개봉') || haystack.includes('영화') || haystack.includes('쇼케이스') || haystack.includes('다이렉트') ? '행사'
      : haystack.includes('테스트') ? '테스트'
      : haystack.includes('업데이트') ? '업데이트' : '출시';
    add({
      date: release,
      title: post.data.gameTitle && post.data.gameTitle.toLowerCase() !== 'steam' ? post.data.gameTitle : post.data.title,
      type,
      detail: post.data.title,
      link: `/posts/${post.id}/`,
    });
  }
  const years = new Set([...map.values()].map((item) => Number(item.date.slice(0, 4))));
  for (const year of years) {
    for (const [md, title, detail] of MEMORIAL_DAYS) {
      add({ date: `${year}-${md}`, title, type: '기념일', detail, platforms: [], priority: 85, image: 'https://upload.wikimedia.org/wikipedia/commons/0/09/Flag_of_South_Korea.svg', imageFit: 'contain' });
    }
  }
  const all = [...map.values()].sort((a, b) => a.date.localeCompare(b.date) || (b.priority ?? 0) - (a.priority ?? 0) || a.title.localeCompare(b.title, 'ko'));
  for (const item of all) {
    if (!item.title.includes('종료') && !item.until && item.link) {
      const end = all.find((v) => v.link === item.link && v.title.includes('종료') && v.date > item.date);
      if (end) item.until = end.date;
    }
  }
  const slugs = new Set(posts.map((post) => post.id));
  const seedBySlug = new Map(((gamesDb as any).games ?? []).map((g: any) => [g.slug, g]));
  const seedByName = new Map<string, any>();
  for (const g of (gamesDb as any).games ?? []) {
    for (const name of [g.name, g.nameKo ?? '', ...(g.aliases ?? [])]) {
      const key = normalizeSearch(name);
      if (key && !seedByName.has(key)) seedByName.set(key, g);
    }
  }
  const postById = new Map(posts.map((post) => [post.id, post]));
  for (const item of all) {
    // 썸네일 보장: 일정 이미지 → 연결 기사 대표 이미지 → 게임 DB 헤더 이미지 순으로 채운다.
    const seed = (item.gameSlug ? seedBySlug.get(item.gameSlug) : null)
      ?? seedByName.get(normalizeSearch(item.title.replace(/\s*(할인 종료|에픽 무료 배포.*|정식 출시)$/, '')))
      ?? [...seedByName.entries()]
        .filter(([key, g]) => key.length >= 3 && g.headerImage && normalizeSearch(item.title).startsWith(key))
        .sort((a, b) => b[0].length - a[0].length)[0]?.[1];
    if (!item.image && item.link) {
      const post = postById.get(item.link.replace(/^\/posts\//, '').replace(/\/$/, ''));
      if (post) item.image = postThumbnail(post as any) ?? undefined;
    }
    if (!item.image && seed?.headerImage) item.image = seed.headerImage;
    if (!item.gameSlug && seed) item.gameSlug = seed.slug;
    // 공식 링크 보장: 등록값 → 스팀 상점(게임 DB appid/이미지 appid) → 플랫폼 공식 스토어.
    // 그래도 없으면 gameSlug로 우리 게임 정보(/games/[slug]/)에 연결한다.
    if (!item.official) {
      const appid = seed?.steamAppId ?? item.image?.match(/steam\/apps\/(\d+)\//)?.[1];
      if (item.source === 'Epic Games' || /에픽/.test(item.title + item.detail)) item.official = 'https://store.epicgames.com/ko/free-games';
      else if (appid) item.official = `https://store.steampowered.com/app/${appid}/`;
      else if (item.source === 'Steam' || /스팀|Steam/.test(item.title + item.detail)) item.official = 'https://store.steampowered.com/';
    }
    if (!item.platforms?.length) {
      const text = `${item.title} ${item.detail} ${item.source ?? ''} ${(seed?.platforms ?? []).join(' ')}`;
      const inferred: string[] = [];
      if (/PC|Windows|macOS|Linux|스팀|Steam|에픽/.test(text)) inferred.push('PC');
      if (/PS4|PS5|PlayStation|플레이스테이션/.test(text)) inferred.push('PS');
      if (/Xbox|엑스박스/.test(text)) inferred.push('Xbox');
      if (/Switch|Nintendo|닌텐도/.test(text)) inferred.push('Nintendo');
      if (/iOS|Android|모바일|Mobile/.test(text) || seed?.appStoreId) inferred.push('Mobile');
      item.platforms = inferred;
    }
    const credit = `${item.title} ${item.detail} ${seed?.publisher ?? ''} ${seed?.developer ?? ''}`;
    item.korean = /넥슨|넷마블|엔씨소프트|NC소프트|스마일게이트|크래프톤|펄어비스|카카오게임즈|컴투스|데브시스터즈|시프트업|조이시티|라인게임즈|위메이드|로스트아크|메이플스토리|마비노기|던전앤파이터|던파|세븐나이츠|인조이|프리스타일|왈츠앤잼|Nexon|Netmarble|NCSoft|Smilegate|Krafton|Pearl Abyss|Kakao Games|Com2uS|Devsisters|Shift Up|Joycity/i.test(credit);
    item.indie = (item.type === '출시' || item.type === '정식 출시') && (item.priority ?? 0) < 70 && (item.platforms?.length ?? 0) <= 2;
    item.koreanSupport = Boolean(seed?.nameKo) || /예약|한국어/.test(item.detail);
    if (seed && ((seed.ccu ?? 0) > 0 || (seed.reviewCount ?? 0) > 0)) {
      item.popularity = (seed.ccu ?? 0) * 10 + (seed.reviewCount ?? 0);
      item.popularityLabel = seed.ccu ? `동접 ${seed.ccu.toLocaleString('ko-KR')}명` : `스팀 리뷰 ${(seed.reviewCount ?? 0).toLocaleString('ko-KR')}건`;
    }
    item.genres = seed?.genres ?? [];
    const priceMatch = String(item.detail ?? '').match(/([0-9][0-9,]*)\s*원/);
    item.priceKrw = priceMatch ? Number(priceMatch[1].replace(/,/g, '')) : seed?.priceKrw;
    item.free = /무료/.test(`${item.title} ${item.detail}`) || (item.genres ?? []).includes('무료 플레이') || item.priceKrw === 0;
    const discountMatch = String(item.detail ?? '').match(/(\d+)%\s*할인/);
    item.discountRate = discountMatch ? Number(discountMatch[1]) : undefined;
    item.search = normalizeSearch([item.title, item.detail, item.type, ...(item.platforms ?? []), seed?.name ?? '', seed?.nameKo ?? '', ...(seed?.aliases ?? [])].join(' '));
  }
  return all
    .filter((item) => !item.title.includes('종료'))
    .map((item) => ({
      ...item,
      link: item.link && slugs.has(item.link.replace(/^\/posts\//, '').replace(/\/$/, '')) ? item.link : undefined,
    }));
}
