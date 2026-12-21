import { readFileSync } from 'node:fs';
const assert = (cond, msg) => { if (!cond) { console.error(msg); process.exit(1); } };
const util = readFileSync('src/utils/metaspecScore.ts', 'utf8');
const home = readFileSync('src/pages/index.astro', 'utf8');
const page = readFileSync('src/pages/score.astro', 'utf8');
for (const label of ['스팀', '에픽게임즈', '구글 플레이', '애플 앱스토어', '갤럭시 스토어', '오픈크리틱', '메타크리틱']) {
  assert(util.includes(label), `출처 누락: ${label}`);
}
assert(util.includes('sources.length'), '평균 계산이 없습니다');
assert(home.includes('메타스펙 스코어') && home.includes('snap-x') && home.includes('/score/'), '홈 스와이프 섹션이 없습니다');
assert(page.includes('rankedByScore') && page.includes('검증한 평가를 하나의 점수로 정리한 게임 추천입니다') && !page.includes('현재 수집된 출처는'), '전용 페이지가 없습니다');
assert(page.includes('holo-strip') && page.includes('holo-flow') && page.includes('prefers-reduced-motion') && page.includes('VERIFIED') && page.includes('OFFICIAL STANDARD') && !page.includes('Anton') && page.includes("'Pretendard Variable'") && page.includes('width: 100vw') && page.includes('height: 48px') && page.includes('holo-flow 44s'), '홀로그램 띠가 없습니다');
const admin = readFileSync('src/pages/admin/games.astro', 'utf8');
const api = readFileSync('functions/api/admin/score.ts', 'utf8');
const collect = readFileSync('scripts/collect_metaspec_scores.py', 'utf8');
assert(admin.includes('game-search') && admin.includes('메타스코어 활성화') && admin.includes('기본 활성화'), '관리자 검색/활성화가 없습니다');
assert(api.includes("datetime('now', '-1 day')"), '24시간 재수집 방지가 없습니다');
assert(collect.includes('DEFAULT_ENABLED = 500') && collect.includes('DAILY_BATCH = 50'), '기본 500개 회전 수집이 없습니다');
assert(util.includes('if (v == null'), '평점 없는 매체 제외가 없습니다');
console.log('test_metaspec_score 통과');

const hubHeader = readFileSync('src/components/portal/GameHubHeader.astro', 'utf8');
assert(hubHeader.includes('md:absolute md:right-6 md:top-6'), 'PC에서 스코어가 이미지 오른쪽 상단에 있지 않습니다');
assert(hubHeader.includes('metascoreEnabled') && !hubHeader.includes('absolute right-4 top-4') && hubHeader.includes('justify-between') && hubHeader.includes('메타스펙 스코어'), '허브 오른쪽 위 스코어가 없습니다');
const hubPage = readFileSync('src/pages/games/[slug].astro', 'utf8');
assert(hubPage.includes("'steam-approval'") && hubHeader.includes("key === 'steam-approval' && scoreEnabled"), '스코어 켜진 게임에서 긍정률을 숨기지 않습니다');
assert(util.includes('hub.seed?.metascoreEnabled'), '홈·전용 페이지 순위가 활성화 기준을 쓰지 않습니다');
const publicApi = readFileSync('functions/api/score.ts', 'utf8');
assert(publicApi.includes("searchParams.get('slug')") && hubHeader.includes('/api/score?slug='), '관리자 활성화가 허브에 동기화되지 않습니다');
assert(util.includes('positiveRate') || util.includes('approval'), '스코어 계산에서 스팀 긍정률이 빠졌습니다');
assert(hubHeader.includes('aspect-[460/215]') && hubHeader.includes('object-cover') && !hubHeader.includes('blur-2xl') && !hubHeader.includes('object-contain') && hubHeader.includes('md:min-h-full') && hubHeader.includes('mask-image:linear-gradient(to_right,transparent'), '모바일 비율 프레임·PC 그라데이션 썸네일이 아닙니다');
const scorePage = readFileSync('src/pages/score.astro', 'utf8');
assert(!scorePage.includes('holo-logos') && !scorePage.includes('sourceLogos'), '홀로그램 띠에 기업 로고가 남아 있습니다');
assert(scorePage.includes('M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z') && !scorePage.includes('<span class="holo-mark">M'), 'M 마크가 공식 지오메트릭 로고 패스가 아닙니다');
const termsPage = readFileSync('src/pages/terms.astro', 'utf8');
assert(!scorePage.includes('제휴나 보증을 의미하지 않습니다') && !termsPage.includes('각 로고는 평가 데이터 제공처를 나타내며') && !termsPage.includes('기업과의 제휴나 보증을 의미하지 않습니다'), '로고 구분 문구가 남아 있습니다');

assert(scorePage.includes('id="score-search"') && scorePage.includes('게임 이름 검색 (한글/영어)') && scorePage.includes('id="score-genre"') && scorePage.includes('id="score-platform"') && scorePage.includes('id="score-min"') && scorePage.includes('기사 있는 게임만') && scorePage.includes('관심 게임만'), '스코어 검색·필터가 없습니다');
assert(scorePage.includes('<option value="personal" selected>개인 추천순</option>') && scorePage.includes("sort.value = 'personal'") && scorePage.includes('data-personal') || scorePage.includes('dataset.personal'), '개인 추천순 기본 정렬이 없습니다');
assert(scorePage.includes("localStorage.getItem('ms-interest-games')") || scorePage.includes("'ms-interest-games'"), '관심 게임 개인화 신호가 없습니다');
assert(scorePage.includes("'ms-gallery-visits'") && scorePage.includes("'metaspec-recent-reads'"), '최근 기록 개인화 신호가 없습니다');

assert(home.includes('id="home-score-list"') && home.includes('data-home-score-item') && home.includes('rankLabel={`추천 ${i + 1}`}') && home.includes("'ms-interest-games'") && home.includes("'ms-gallery-visits'") && home.includes("'metaspec-recent-reads'") && home.includes('dataset.personal'), '홈 메타스펙 스코어 개인 추천순이 없습니다');
// PC에서는 숨긴 스크롤바 대신 세로 휠·마우스 드래그로 좌우 이동할 수 있어야 한다.
assert(home.includes("list.addEventListener('wheel'") && home.includes("list.addEventListener('pointerdown'") && home.includes("event.pointerType !== 'mouse'"), '홈 스코어 PC 좌우 스크롤이 없습니다');
// 천천히 자동 왕복하되 조작·호버 시 멈추고 모션 감소 설정에서는 꺼져야 한다.
assert(home.includes('prefers-reduced-motion') && home.includes('requestAnimationFrame(step)') && home.includes('direction = -1') && home.includes("list.addEventListener('pointerenter'"), '홈 스코어 자동 좌우 이동이 없습니다');
// 연속 휠이 스냅에 막히지 않고, 이미지 위 드래그도 네이티브 드래그에 끊기지 않아야 한다.
assert(home.includes("list.addEventListener('dragstart'") && home.includes("img.style.pointerEvents = 'none'") && home.includes('event.deltaMode'), '홈 스코어 휠·이미지 드래그 처리가 없습니다');
assert(util.includes('recommendationBase') && util.includes('추천 기본 점수순'), '홈 추천 기본 정렬이 점수순으로 남아 있습니다');

const card = readFileSync('src/components/MetaspecScoreCard.astro', 'utf8');
assert(home.includes('MetaspecScoreCard') && page.includes('MetaspecScoreCard'), '홈·스코어 카드가 같은 컴포넌트가 아닙니다');
assert(!card.includes('긍정률') && !card.includes('출처 평균') && !card.includes('score.sources'), '카드 하단에 긍정률·출처 평균이 남아 있습니다');
for (const label of ['출시일', '플랫폼', '가격', '한국어']) assert(card.includes(`>${label}<`), `카드 하단 정보 누락: ${label}`);
for (const fn of ['collect_apple_search', 'collect_package_store', 'collect_epic', 'collect_opencritic', 'collect_metacritic', 'collect_steam_details']) {
  assert(collect.includes(`def ${fn}`), `수집기 출처 누락: ${fn}`);
}
for (const fn of ['collectApple', 'collectPackageStore', 'collectEpic', 'collectOpencritic', 'collectMetacritic']) {
  assert(api.includes(`function ${fn}`), `관리자 API 출처 누락: ${fn}`);
}
assert(collect.includes('exact_name') && api.includes('function exact'), '정확한 제목 검증이 없습니다');
assert(admin.includes('data-english') && admin.includes('englishName: btn.dataset.english'), '관리자 다중 출처 매칭 정보가 없습니다');
