import assert from 'node:assert/strict';
import fs from 'node:fs';

const schedule = JSON.parse(fs.readFileSync('src/data/schedule.json', 'utf8'));
const events = JSON.parse(fs.readFileSync('src/data/events.json', 'utf8'));
const calendar = fs.readFileSync('src/pages/calendar.astro', 'utf8');
const crawler = fs.readFileSync('scripts/crawl_calendar.py', 'utf8');

// 무명 스팀 출시 예정이 다시 쌓이면 실패
for (const junk of ['Netherwyn', 'No Face No Case', 'GymVally', 'SpaceRabbit', 'Spheromania']) {
  assert(!schedule.some((e) => e.title.includes(junk)), `망겜 일정 잔존: ${junk}`);
}
assert(!crawler.includes('"coming_soon"'), 'coming_soon 무조건 등록이 남아 있음');
// 할인 종료는 날짜별 한 건으로 통합
const saleEnds = schedule.filter((e) => e.type === '할인' && e.title.includes('할인 종료'));
assert(saleEnds.length <= 3, `할인 종료가 쪼개짐: ${saleEnds.length}건`);
// 플랫폼 구조화
assert(schedule.every((e) => Array.isArray(e.platforms)), 'platforms 없는 일정');
assert(schedule.some((e) => e.platforms.includes('PS')), 'PS 일정 없음');
assert(schedule.some((e) => e.platforms.includes('Nintendo')), '닌텐도 일정 없음');
assert(events.some((e) => (e.platforms ?? []).includes('Mobile')), '모바일 일정 없음');
// 한국 행사·쇼케이스·업데이트 확충
for (const name of ['로스트아크 2026 윈터 쇼케이스', '2026 던파 페스티벌', '메이플스토리 겨울 업데이트', '마비노기 모바일 시즌3 용의 피']) {
  assert(events.some((e) => e.name === name), `한국 일정 누락: ${name}`);
}
// 12월 정보량 (수집 + 수동)
const dec = [...schedule, ...events.map((e) => ({ date: e.at.slice(0, 10) }))].filter((e) => e.date.startsWith('2026-12'));
assert(dec.length >= 45, `12월 일정 부족: ${dec.length}건`);
// 화면: 플랫폼 표식, 다가오는 일정 전부, 오늘 태그, 인디 요청 버튼
assert(calendar.includes('platformChips'), '플랫폼 표식 없음');
assert(!calendar.includes(').slice(0, 3)'), '다가오는 일정이 3개로 잘림');
assert(calendar.includes('인디게임 일정 추가 요청'), '인디 일정 요청 버튼 없음');
assert(calendar.includes('진행 중') && calendar.includes('오늘'), '오늘/진행 중 태그 없음');
console.log(`calendar quality ok: schedule ${schedule.length}, events ${events.length}, Dec ${dec.length}`);
