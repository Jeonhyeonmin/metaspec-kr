// 리뉴얼 회귀 테스트: 신뢰를 깎는 구조가 다시 들어오지 않게 고정한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const home = read('src/pages/index.astro');
const article = read('src/pages/posts/[...slug].astro');
const layout = read('src/layouts/BaseLayout.astro');
const trend = read('src/components/SteamTrendWidget.astro');
const deals = read('src/components/HotDeals.astro');

// 홈: 이중 카테고리 탭 없음, 순위표는 단일 지표(스팀 긍정률)만
assert.ok(!home.includes('data-feed-tab'), '홈 피드 카테고리 탭이 다시 생겼다');
assert.ok(home.includes('스팀 긍정률 높은 기사'), '단일 지표 순위표 제목이 없다');
assert.ok(!/parseFloat\(metricOf/.test(home), '서로 다른 단위를 섞어 정렬한다');
// 커버 중복은 서버 렌더에서 숨긴다
assert.ok(home.includes('homeHiddenIds.has(post.id) && "hidden"'), '커버 중복이 초기 렌더에 보인다');

// 기사: 범용 폴백 투표 없음, 자동 추출 요약 토글 없음
assert.ok(!article.includes('이번 소식, 어떻게 보십니까?'), '범용 폴백 투표가 다시 생겼다');
assert.ok(article.includes('const poll = post.data.poll ?? null'), '투표가 기사 설계 질문으로 제한되지 않았다');
assert.ok(!article.includes('briefing-card'), '자동 추출 요약 카드가 다시 생겼다');
assert.ok(!article.includes('data-read-mode'), '전문/요약 토글이 다시 생겼다');
// 대표 이미지 중복 제거 시 캡션까지 제거
assert.ok(article.includes("next.textContent.includes('이미지 출처')"), '고아 캡션 제거가 없다');
// 모바일 목차, 이전/다음 기사
assert.ok(article.includes('lg:hidden') && article.includes('>목차<'), '모바일 목차가 없다');
assert.ok(article.includes('이전 기사') && article.includes('다음 기사'), '이전/다음 기사 이동이 없다');
// 현재 카테고리 활성 표시
assert.ok(article.includes('activeCategory={post.data.category}'), '기사에서 카테고리 활성 표시가 없다');
assert.ok(layout.includes('activeCategory'), 'BaseLayout activeCategory prop이 없다');
// 독자 화면에 관리자 링크 노출 금지, 검색 결과 이스케이프
assert.ok(!layout.includes('href="/admin/"'), '드로어에 관리자 링크가 노출된다');
assert.ok(layout.includes('escHtml(p.title)'), '검색 드롭다운 제목 이스케이프가 없다');

// 데이터 위젯: 수집 기준 시점 표기, 현재 동접이라 부르지 않음
assert.ok(trend.includes('수집 기준'), '스팀 위젯에 수집 기준 시점이 없다');
assert.ok(!trend.includes('현재 동접'), '오래된 동접을 현재값이라 부른다');
// 할인 위젯: 실제 할인율 있는 항목만, 달러 가격 노출 없음
assert.ok(deals.includes('Number(d.savings) > 0'), '할인 없는 항목이 할인 위젯에 들어간다');
assert.ok(!deals.includes('할인 정보 확인 중'), '빈 할인 안내 문구가 남아 있다');
assert.ok(!deals.includes('$${price'), '달러 가격이 그대로 노출된다');


// 잔여 묶음: 약속 문구, 지표 출처, 투표 무결성, RSS·사이트맵, 댓글 상태
const discord = read('src/components/DiscordSubscribeModal.astro');
const sale = read('src/components/SaleCycleWidget.astro');
const library = read('src/components/LibrarySyncBanner.astro');
const steamApi = read('functions/api/steam-playtime.ts');
assert.ok(discord.includes('새 기사 자동 발송은 아직 연결되지 않았습니다'), '디스코드 자동 발송 약속이 실제보다 앞선다');
assert.ok(!discord.includes('바로 받아볼 수 있습니다'), '디스코드 즉시 수신 약속이 남아 있다');
assert.ok(sale.includes('자동 확인과 알림 발송은 아직'), '가격 알림 약속이 실제보다 앞선다');
assert.ok(!sale.includes('상단 배너로 알려드립니다'), '가격 배너 약속이 남아 있다');
assert.ok(steamApi.includes('독자 프로필 설정 문제가 아닙니다'), 'STEAM_API_KEY 부재가 독자 탓으로 읽힌다');
assert.ok(library.includes('data.message || data.error'), '라이브러리 화면이 서버 설정 안내를 버린다');

const config = read('src/content.config.ts');
const dataFeatures = read('functions/api/admin/_data-features.js');
assert.ok(config.includes('source: z.string().optional()') && config.includes('asOf: z.string().optional()'), '지표 출처·기준일 스키마가 없다');
assert.ok(dataFeatures.includes('m?.source') && dataFeatures.includes('m?.asOf'), '저장 입구가 지표 출처·기준일을 버린다');
assert.ok(article.includes('m.source') && article.includes('m.asOf'), '기사 지표 바가 출처·기준일을 표시하지 않는다');

for (const api of ['functions/api/engage.ts', 'functions/api/reactions.ts', 'functions/api/clash.ts']) {
  const text = read(api);
  assert.ok(text.includes('voterHash') && text.includes('ensureVoterColumn') && text.includes('ip_hash'), `${api} 중복 방지가 없다`);
  assert.ok(!/DELETE FROM \w+ WHERE rowid/.test(text), `${api}가 다른 독자의 표를 지울 수 있다`);
}
for (const ui of ['src/components/Engage.astro', 'src/components/Reactions.astro', 'src/components/CommunityClashWidget.astro']) {
  assert.ok(read(ui).includes('저장하지 못해 되돌렸습니다'), `${ui} 실패 롤백 안내가 없다`);
}

assert.ok(layout.includes('rssFeed') && layout.includes('application/rss+xml'), '카테고리 RSS head 선언 통로가 없다');
assert.ok(read('src/pages/category/[slug].astro').includes('category.rss'), '카테고리 RSS가 선언되지 않는다');
assert.ok(read('src/pages/rumors/index.astro').includes('/rss/rumors.xml'), '유출 검증 RSS가 선언되지 않는다');
const astroConfig = read('astro.config.mjs');
assert.ok(astroConfig.includes('hubMeta') && astroConfig.includes('categoryPaths'), '허브 사이트맵 lastmod가 없다');
assert.ok(astroConfig.includes('srcset=') && astroConfig.includes('sizes='), '본문 이미지 srcset이 없다');

const comments = read('src/components/CommentsBoard.astro');
assert.ok(comments.includes('댓글을 불러오는 중입니다') && comments.includes('아직 댓글이 없습니다') && comments.includes('댓글을 불러오지 못했습니다'), '댓글 상태 구분이 없다');
assert.ok(comments.includes("timeZone: 'Asia/Seoul'"), '댓글 시간이 한국 시간으로 표시되지 않는다');

const rail = home.slice(home.indexOf('<aside class="md:col-span-4">'), home.indexOf('</aside>'));
assert.ok(!rail.includes('<Countdown') && !rail.includes('<ServerPulseWidget') && !rail.includes('<QuickGameMatcher'), '홈 우측 레일이 다시 과적재됐다');
assert.ok(home.includes('aria-label="일정과 독자 도구"'), '레일에서 옮긴 블록이 사라졌다');
assert.ok(article.indexOf('<CorrectionLog') < article.indexOf('<Reactions'), '기사 꼬리 순서가 고정되지 않았다');
assert.ok(article.indexOf('<ShareBar') < article.indexOf('<DiscoveryBlocks'), '공유와 다음 읽을 거리 순서가 바뀌었다');
assert.ok(article.indexOf('<DiscoveryBlocks') < article.indexOf('<CommentsBoard'), '댓글 앞 순서가 바뀌었다');

// 조건별 게임 찾기: 예산은 감점이 아니라 제외 조건 (1만 원 이하에 62,860원 게임이 뜬 사례)
const matcher = read('src/components/QuickGameMatcher.astro');
assert.ok(matcher.includes("item.priceKrw <= 10000 ? 2 : null"), '예산 초과 항목이 제외되지 않는다');
assert.ok(!/budgetOk[\s\S]*?-2/.test(matcher), '예산이 감점으로만 처리돼 시간·장르 점수에 덮인다');
assert.ok(matcher.includes('budget === null') || matcher.includes('budgetScore === null'), '예산 제외가 결과 필터에 연결되지 않았다');

console.log('test_renewal: ok');
