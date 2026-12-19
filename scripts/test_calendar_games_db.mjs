import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const db = JSON.parse(read('src/data/games-db.json'));
assert.ok(db.games.length >= 400, `주요 게임 DB 400개 이상: ${db.games.length}`);
assert.ok(db.games.every((g) => g.name && g.slug && (g.steamAppId || g.appStoreId)), '게임 이름·슬러그·상점 앱ID 필수');
assert.equal(new Set(db.games.map((g) => g.slug)).size, db.games.length, '슬러그 중복 없음');

const schedule = JSON.parse(read('src/data/schedule.json'));
assert.ok(schedule.some((e) => e.source), '크롤링 일정 존재');
assert.ok(schedule.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date)), '일정 날짜 형식');

const crawler = read('scripts/crawl_calendar.py');
for (const src of ['steamspy.com', 'featuredcategories', 'freeGamesPromotions', 'appdetails']) {
  assert.ok(crawler.includes(src), `크롤러 출처 ${src}`);
}
assert.ok(read('scripts/update_schedule.py').includes('crawl_calendar'), '기존 워크플로에서 매일 크롤링 연결');
assert.ok(existsSync(new URL('../.github/workflows/daily-calendar.yml', import.meta.url)), '매일 크론 워크플로');
assert.ok(read('migrations/0007_games_calendar.sql').includes('CREATE TABLE IF NOT EXISTS games'), 'D1 games 테이블');

const calendar = read('src/pages/calendar.astro');
assert.ok(calendar.includes('data-cal-months') && calendar.includes('cal-search'), '월 선택과 검색');
assert.ok(calendar.includes('관련 뉴스 보기') && calendar.includes('item.image'), '썸네일과 뉴스 연결');
assert.ok(calendar.includes('data-cal-grid') && calendar.includes('data-cal-day'), '월별 달력 격자와 날짜 선택');
assert.ok(calendar.includes('grid-cols-6') && !calendar.includes('overflow-x-auto'), '모바일 월 탭 12개 전부 표시(가로 스크롤 잘림 없음)');
assert.ok(calendar.includes('mt-1.5 flex items-center gap-1') && !calendar.includes('absolute bottom-1.5'), '날짜 건수는 셀 흐름 안에 표시(오늘 배지와 겹침 없음)');

const games = read('src/utils/games.ts');
assert.ok(games.includes('seedGames') && games.includes('Boolean(hub.seed)'), '사전 세팅 허브 개방');
const lead = read('src/components/editorial/LeadStory.astro');
assert.ok(lead.includes('text-balance') && lead.includes('word-break:keep-all'), '대표 기사 한 글자 줄바꿈 방지');
assert.ok(!lead.includes('overflow-wrap:anywhere'), 'anywhere 줄바꿈 제거');
console.log(`calendar/games-db ok: games=${db.games.length} schedule=${schedule.length}`);
