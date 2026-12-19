import calendarData from '../data/calendar.json';
import eventsData from '../data/events.json';
import scheduleData from '../data/schedule.json';
import gamesDb from '../data/games-db.json';
import { normalizeSearch } from './games';

export interface ScheduleItem {
  date: string;
  title: string;
  type: string;
  detail: string;
  link?: string;
  until?: string;
  image?: string;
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
    add({ date: e.at.slice(0, 10), title: e.name, type: e.type, detail: e.desc, link: e.link });
  }
  for (const e of calendarData as any[]) {
    add({ date: e.date, title: e.game, type: e.type, detail: e.platform, link: e.link });
  }
  for (const e of scheduleData as any[]) {
    add({ date: e.date, title: e.title, type: e.type, detail: e.detail, link: e.link, image: e.image, source: e.source, gameSlug: e.gameSlug });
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
    if (!item.title.includes('종료')) {
      const end = all.find((v) => v.link === item.link && v.title.includes('종료') && v.date > item.date);
      if (end) item.until = end.date;
    }
  }
  const slugs = new Set(posts.map((post) => post.id));
  const seedBySlug = new Map(((gamesDb as any).games ?? []).map((g: any) => [g.slug, g]));
  for (const item of all) {
    const seed = item.gameSlug ? seedBySlug.get(item.gameSlug) : null;
    item.search = normalizeSearch([item.title, item.detail, item.type, seed?.name ?? '', seed?.nameKo ?? '', ...(seed?.aliases ?? [])].join(' '));
  }
  return all
    .filter((item) => !item.title.includes('종료'))
    .map((item) => ({
      ...item,
      link: item.link && slugs.has(item.link.replace(/^\/posts\//, '').replace(/\/$/, '')) ? item.link : undefined,
    }));
}
