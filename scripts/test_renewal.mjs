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

console.log('test_renewal: ok');
