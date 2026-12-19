import assert from 'node:assert/strict';
import fs from 'node:fs';

const schedule = JSON.parse(fs.readFileSync('src/data/schedule.json', 'utf8'));
const events = JSON.parse(fs.readFileSync('src/data/events.json', 'utf8'));
const calendar = fs.readFileSync('src/pages/calendar.astro', 'utf8');
const crawler = fs.readFileSync('scripts/crawl_calendar.py', 'utf8');
const activityApi = fs.readFileSync('functions/api/calendar-activity.ts', 'utf8');
const baseLayout = fs.readFileSync('src/layouts/BaseLayout.astro', 'utf8');
const homePage = fs.readFileSync('src/pages/index.astro', 'utf8');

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
assert(calendar.includes('next.map((item) => card(item))'), '다가오는 일정이 목록 카드와 다른 디자인');
assert(calendar.includes('인디게임 일정 추가 요청'), '인디 일정 요청 버튼 없음');
assert(calendar.includes('진행 중인 일정'), '진행 중인 일정 제목 없음');
assert(!calendar.includes('다가오는 일정'), '다가오는 일정 제목 잔존');
assert(calendar.includes('visible().filter((item) => isToday(item))'), '진행 중인 일정만 표시하지 않음');
assert(!calendar.includes('진행 중 · ~'), '카드에 진행 중 문구 잔존');
console.log(`calendar quality ok: schedule ${schedule.length}, events ${events.length}, Dec ${dec.length}`);

// 썸네일 필수: 수집 일정은 전부 실제 이미지, 수동 일정은 이미지 또는 게임 DB 연결
assert(schedule.every((e) => e.image), `이미지 없는 수집 일정: ${schedule.filter((e) => !e.image).map((e) => e.title)}`);
assert(events.every((e) => e.image || e.gameSlug), `이미지 없는 수동 일정: ${events.filter((e) => !e.image && !e.gameSlug).map((e) => e.name)}`);
assert(crawler.includes('def find_image'), '크롤러 이미지 보강 없음');
// 플랫폼은 텍스트 박스가 아니라 실제 로고 아이콘(단색), 행 오른쪽 끝
for (const bad of ['>PS<', '>XBOX<', '>NS<']) assert(!calendar.includes(bad), `플랫폼 텍스트 박스 잔존: ${bad}`);
assert(!/>\s*PC\s*<\/span>/.test(calendar), '플랫폼 텍스트 박스 잔존: PC');
assert(calendar.includes('ml-auto flex shrink-0 items-center gap-2 text-faint'), '플랫폼 아이콘 위치가 행 오른쪽이 아님');
assert((calendar.match(/fill="currentColor"/g) ?? []).length >= 5, '플랫폼 로고 단색 아이콘 부족');
console.log('calendar thumbnail/platform ok');

// 썸네일 없는 일정 9건: 해시 없는 추측 헤더가 아니라 실제 헤더 이미지여야 한다
for (const name of ['레이맨 레전드 리톨드', '시프: 더 다크 프로젝트 리마스터', '프리스타일 풋볼 2',
  '드래곤 퀘스트 몬스터즈 4', '크로노스: 라자루스', '워해머 40,000: 던 오브 워 4',
  'Dumpster Gang', '레이튼 교수와 증기의 신세계', 'Stage Tour']) {
  const item = schedule.find((e) => e.title === name);
  assert(item, `일정 누락: ${name}`);
  assert(/\/apps\/\d+\/[0-9a-f]{32,}\//.test(item.image ?? ''), `실제 썸네일 아님: ${name} ${item.image}`);
}
// 크롤러는 추측 주소를 만들지 않고, 썸네일 없으면 등록하지 않는다
assert(!crawler.includes('/header.jpg"'), '크롤러가 추측 헤더 주소를 만듦');
assert(crawler.includes('def steam_header_image'), '실제 헤더 조회 없음');
assert(crawler.includes('썸네일 없어 일정 제외'), '썸네일 없는 일정 차단 없음');
// 진행 중 상태는 태그 하나로만
assert(calendar.includes("const status = isToday(item) ? '' : dday(item)"), '진행 중 중복 표시 잔존');
console.log('calendar thumbnail repair ok');

// 이번 달은 오늘 기준 남은 일정만, 이전 달은 전체 일정을 보여준다
assert(calendar.includes("const isCurrentMonth = monthPrefix === todayStr.slice(0, 7)"), '이번 달 판정 없음');
assert(calendar.includes('(!isCurrentMonth || (item.until ?? item.date) >= todayStr)'), '이전 달 전체 표시·이번 달 오늘 기준 없음');
assert(calendar.includes('item.date <= selectedDay && (item.until ?? item.date) >= selectedDay'), '날짜 클릭 시 지난 일정 표시 없음');
// 진행 중·오늘 태그는 유형을 반복하지 않는다
assert(!calendar.includes('진행 중 · ${item.type}'), '태그에 유형 중복');
assert(!calendar.includes('오늘 · ${item.type}'), '오늘 태그에 유형 중복');
console.log('calendar past-events ok');

// 추측 헤더(해시 없는 .../apps/{appid}/header.jpg)가 하나도 남으면 안 된다.
// 신규 앱은 404라 썸네일이 사라진다. 11월 6건이 이 경우였다.
const guessed = /\/apps\/\d+\/header(_koreana)?\.jpg$/;
for (const item of [...schedule, ...events]) {
  assert(!guessed.test(item.image ?? ''), `추측 썸네일 잔존: ${item.title ?? item.name} ${item.image}`);
}
for (const name of ['Hull Rupture', 'Football Manager 27', 'Warhammer Survivors', 'Barbie Rewind', 'Sonic Pico Park']) {
  const item = schedule.find((e) => e.title === name);
  assert(item && /\/apps\/\d+\/[0-9a-f]{32,}\//.test(item.image ?? ''), `11월 실제 썸네일 아님: ${name}`);
}
// 기념일 태극기는 열리는 주소여야 한다 (640px 썸네일은 400)
const scheduleTs = fs.readFileSync('src/utils/schedule.ts', 'utf8');
assert(scheduleTs.includes('commons/0/09/Flag_of_South_Korea.svg'), '기념일 태극기 주소 오류');
assert(!scheduleTs.includes('640px-Flag_of_South_Korea'), '기념일 태극기 깨진 주소 잔존');
// 날짜 안내 문구는 두지 않는다
assert(!calendar.includes('날짜를 누르면 그날 일정만 봅니다'), '날짜 안내 문구 잔존');
console.log('calendar guessed-thumbnail ok');

// 유형 필터는 네 묶음, 기념일은 필터 없이 일정으로만 남긴다
assert(calendar.includes("const types = ['전체', '출시', '업데이트', '행사', '할인']"), '유형 필터가 간추려지지 않음');
assert(calendar.includes('TYPE_GROUP'), '유형 묶음 매핑 없음');
assert(calendar.includes('data-cal-detail-filter') && calendar.includes('상세 필터'), '상세 필터 없음');
for (const key of ['korean', 'indie', 'interest', 'discount', 'koreanSupport']) {
  assert(calendar.includes(`'${key}'`), `상세 필터 항목 없음: ${key}`);
}
assert(calendar.includes('data-cal-opt-platform'), '플랫폼 상세 필터 없음');
assert(!calendar.includes('hideMemorial') && !calendar.includes('기념일 숨기기'), '기념일 필터 잔존');
assert(scheduleTs.includes("type: '기념일'"), '기념일 일정이 사라짐');
console.log('calendar filter ok');

// 월 탭 줄은 가로 스와이프만 받고 세로 스크롤은 페이지로 통과해야 한다.
// overflow-y를 비워두면 auto로 계산돼 세로 스크롤까지 잡아 화면이 끊긴다.
const monthsTag = calendar.match(/<div data-cal-months class="([^"]+)"/)?.[1] ?? '';
assert(monthsTag.includes('overflow-x-auto'), '월 탭 가로 스크롤 없음');
assert(monthsTag.includes('overflow-y-hidden'), '월 탭 세로 스크롤 차단 없음');
assert(monthsTag.includes('touch-pan-x'), '월 탭 touch-action pan-x 없음');
console.log('calendar month-scroll ok');

// 진행 중·오늘은 주황 배경 태그 없이 회색 흐린 텍스트로만 표시한다
assert(calendar.includes('text-[11px] font-extrabold leading-none tabular-nums text-faint">${label}'), '진행 중·오늘 회색 텍스트 표시 없음');
assert(!calendar.includes('bg-accent px-1.5 py-0.5'), '진행 중·오늘 주황 배경 태그 잔존');
console.log('calendar today-tag ok');

// 내년 말까지 일정이 이어지고, 확정 날짜 없는 일정은 만들지 않는다
const allDates = [...schedule.map((e) => e.date), ...events.map((e) => e.at.slice(0, 10))];
for (const month of ['2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']) {
  assert(allDates.some((d) => d.startsWith(month)), `${month} 일정 없음`);
}
assert(crawler.includes('date(today.year + 1, 12, 31)'), '크롤러 수집 범위가 내년 말이 아님');
// 매일 가볍게 확인: 6시간 워크플로 안에서 하루 한 번, 일정만
assert(crawler.includes('def light_calendar_check'), '가벼운 일정 확인 없음');
const fetchParse = fs.readFileSync('scripts/fetch_and_parse.py', 'utf8');
assert(fetchParse.includes('light_calendar_check()'), '워크플로 실행이 가벼운 확인을 쓰지 않음');
assert(!fetchParse.includes('crawl_calendar.main()'), '6시간마다 전체 크롤링이 돎');
assert(fetchParse.includes('kst_hour != 9'), '하루 한 번 제한 없음');
// 검색 문구는 짧게, 홈 카드 진행 중·유형은 연한 색상
assert(calendar.includes('게임 이름 검색 (한글/영어)'), '캘린더 검색 문구가 짧지 않음');
const home = fs.readFileSync('src/pages/index.astro', 'utf8');
assert(home.includes('bg-[#F2F4F7] px-2 py-0.5 text-xs font-extrabold tabular-nums text-faint" data-dday'), '홈 진행 중 표시가 연한 색상이 아님');
assert(home.includes('<span class="text-xs font-extrabold text-faint">{item.type}</span>'), '홈 유형 색상이 연한 색상이 아님');
console.log('calendar horizon/light/home-color ok');

// 카드 상태 구분은 가운데 점이 아니라 공백이다 (예: D-177 ~06/21)
assert(calendar.includes(".join(' ')"), '카드 상태 공백 구분 없음');
assert(!calendar.includes(".join(' · ')"), '카드 상태 가운데 점 구분 잔존');
assert(!home.includes('장 · 좋아요'), '홈 갤러리 가운데 점 구분 잔존');
console.log('calendar status separator ok');

// 진행 중인 일정은 전부 표시한다
assert(!calendar.includes('isToday(item)).slice(0, 3)'), '진행 중인 일정 3건 제한 잔존');
console.log('calendar ongoing all ok');

// 상단 HOT 순위: 기념일 제외, MetaSpec 안 활동으로만 매기고 한 줄 바로 접는다
assert(calendar.includes('data-cal-hot'), 'HOT 순위 영역 없음');
assert(calendar.includes("item.type !== '기념일'"), '기념일이 HOT 순위에서 제외되지 않음');
assert(!calendar.includes('hotTimer') && !calendar.includes('data-hot-d'), 'HOT 타이머 잔존');
assert(!calendar.includes('조회 ${a.views}'), '조회수 표시 잔존');
assert(calendar.includes('grid-cols-1') && calendar.includes('md:grid-cols-2') && calendar.includes('md:grid-flow-col'), 'HOT 순위 모바일 1열·PC 2열 아님');
assert(calendar.includes('▲') && calendar.includes('▼') && calendar.includes('NEW'), '순위 변동 표시 없음');
assert(calendar.includes('activity?.previous') && activityApi.includes("'-7 day'"), '지난주 순위 비교 없음');
assert(calendar.includes('사이트 안 활동 합산 순위입니다'), '짧은 순위 기준 문구 없음');
assert(!calendar.includes('기념일은 제외합니다'), '순위 기준 문구에 기념일 제외 문장 잔존');
assert(calendar.includes('/api/calendar-activity'), '사이트 내 활동 집계 API 연결 없음');
assert(!calendar.includes('item.popularity'), '동접 지표가 HOT 순위에 남아 있음');
assert(calendar.includes('아직 사이트 내 활동이 없어 순위를 매기지 않았습니다'), '활동 없음 정직 표시 없음');
assert(calendar.includes('data-hot-panel hidden'), 'HOT 영역이 접힌 상태로 시작하지 않음');
assert(calendar.includes('data-hot-info hidden'), '접힌 상태에서 순위 기준 i 버튼이 보임');
assert(calendar.includes('info.hidden = !open'), '펼쳤을 때만 순위 기준 i 버튼이 보이지 않음');
assert(calendar.includes('.slice(0, 10)'), 'HOT 순위 10위까지 표시되지 않음');
assert(calendar.includes('data-hot-current') && calendar.includes('hotIndex = (hotIndex + 1) % hot.length'), '접힌 HOT 순위 순차 반복 없음');
assert(calendar.includes('hot.length < 2') && calendar.includes('stopHotRotate()'), '활동 있는 순위만 순환하거나 펼침 시 정지하지 않음');
assert(calendar.includes('data-hot-criteria hidden'), '순위 기준이 펼쳐진 채 표시됨');
// 전체 활동 점수제: 허브 진입·공식 클릭·게시판·갤러리·좋아요·댓글·투표·반응·조회
assert(calendar.includes('officialClicks') && calendar.includes('hubEntries'), '공식 클릭·허브 진입이 순위에 합산되지 않음');
assert(calendar.includes('a.posts * 3') && calendar.includes('a.gallery * 3') && calendar.includes('a.votes * 2') && calendar.includes('a.views * 0.1'), '활동 점수제 누락');
assert(activityApi.includes('calendar_clicks') && activityApi.includes('ON CONFLICT(key, day)'), '가벼운 날짜별 카운터 저장 없음');
assert(baseLayout.includes('data-official-click') && baseLayout.includes('hub:${hub[1]}'), '공식 클릭·허브 진입 수집 없음');
assert(homePage.includes('data-official-click'), '홈 공식 사이트 클릭 수집 없음');
assert(calendar.includes('data-hot-toggle') && calendar.includes('h-10 w-10') && calendar.includes('text-[22px]'), 'HOT 펼침 화살표가 작음');
assert(!calendar.includes('act.label') && !calendar.includes('공식 클릭 ${a.officialClicks}') && !calendar.includes('허브 진입 ${a.hubEntries}'), 'HOT 순위에 활동 수치 표시 잔존');
assert(calendar.includes('hotMeta(item)') && calendar.includes('item.detail'), 'HOT 순위에 날짜와 짧은 설명 없음');
assert(calendar.includes('font-extrabold tabular-nums text-ink') && calendar.includes('raw.slice(0, 26)') && calendar.includes('min-w-0 truncate font-medium text-faint'), 'HOT 순위 날짜 굵게·설명 한 줄 자르기 없음');
console.log('calendar hot ranking ok');

// 상세 필터 확장: 실제 데이터로 가능한 것만, 기본 화면은 접힌 채 단순하게
for (const key of ['koreanSupportOnly','freeOnly','articleOnly','officialOnly','multiPlatform','showPrice','period','subtype','genre','price','discountFilter']) {
  assert(calendar.includes(key), `상세 필터 확장 항목 없음: ${key}`);
}
assert(calendar.includes('data-cal-filter-reset') && calendar.includes('필터 초기화'), '필터 초기화 없음');
assert(calendar.includes('data-cal-filter-count'), '적용 중 필터 개수 표시 없음');
assert(scheduleTs.includes('item.genres') && scheduleTs.includes('item.priceKrw') && scheduleTs.includes('item.free') && scheduleTs.includes('item.discountRate'), '필터용 실제 데이터 필드 없음');
assert(!calendar.includes('기념일 숨기기'), '기념일 필터 재등장');
console.log('calendar detail filters ok');
