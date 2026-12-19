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
  /** 한·영 별칭 검색 색인 */
  search?: string;
}

/**
 * 홈 일정과 월별 캘린더가 같은 데이터를 쓴다.
 * calendar/events 수동 등록 + AI 추출 schedule.json + 발행 기사 releaseDate 자동 파생.
 * 연결될 기사가 실제로 있을 때만 링크를 남기고, 없으면 링크 없이 표시한다.
 */
export function buildSchedule(posts: { id: string; data: any }[]): ScheduleItem[] {
  const map = new Map<string, ScheduleItem>();
  const add = (item: ScheduleItem) => {
    const dup = [...map.values()].some((v) => v.date === item.date && v.title === item.title && v.type === item.type);
    if (!dup) map.set(`${item.link ?? ''}|${item.date}|${item.title}`, item);
  };
  for (const e of eventsData as any[]) {
    add({ date: e.at.slice(0, 10), title: e.name, type: e.type, detail: e.desc, link: e.link, official: e.official, until: e.until, image: e.image, imageBg: e.imageBg, imageFit: e.imageFit, gameSlug: e.gameSlug });
  }
  for (const e of calendarData as any[]) {
    add({ date: e.date, title: e.game, type: e.type, detail: e.platform, link: e.link, official: e.official, until: e.until, gameSlug: e.gameSlug });
  }
  for (const e of scheduleData as any[]) {
    add({ date: e.date, title: e.title, type: e.type, detail: e.detail, link: e.link, official: e.official, until: e.until, image: e.image, imageBg: e.imageBg, imageFit: e.imageFit, source: e.source, gameSlug: e.gameSlug });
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
  const all = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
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
      ?? seedByName.get(normalizeSearch(item.title.replace(/\s*(할인 종료|에픽 무료 배포.*|정식 출시)$/, '')));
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
    item.search = normalizeSearch([item.title, item.detail, item.type, seed?.name ?? '', seed?.nameKo ?? '', ...(seed?.aliases ?? [])].join(' '));
  }
  return all
    .filter((item) => !item.title.includes('종료'))
    .map((item) => ({
      ...item,
      link: item.link && slugs.has(item.link.replace(/^\/posts\//, '').replace(/\/$/, '')) ? item.link : undefined,
    }));
}
