import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
for(const p of ['src/components/editorial/LeadStory.astro','src/components/editorial/ArticleCard.astro','src/components/editorial/SectionHeading.astro','src/components/editorial/GameSpotlight.astro']) assert.ok(existsSync(new URL('../'+p,import.meta.url)),p);
const home=read('src/pages/index.astro');
for(const s of ['LeadStory','Deep Dive','Industry Watch','GameSpotlight','Latest']) assert.ok(home.includes(s),s);
assert.ok(!home.includes("Editor's Choice") || home.includes('featured'));
const cat=read('src/pages/category/[slug].astro');
assert.ok(cat.includes('variant="analysis"')&&cat.includes('variant="review-card"')&&cat.includes('mag-news-row')); // Section 7 유형별 목록
const tokens=read('src/styles/tokens.css');
for(const s of ['--container:1240px','--space-section','--leading-reading']) assert.ok(tokens.includes(s),s);
const layout=read('src/layouts/BaseLayout.astro');
assert.ok(layout.includes('ms-container')&&layout.includes('/category/trends/')&&layout.includes('/games/'));

// Phase 5 라이브 확인 후속: 할인 가격, 긍정률 기준, 대표 배지, 이미지 문구 대비
const hotDeals=read('src/components/HotDeals.astro');
assert.ok(hotDeals.includes('data-hotdeal-price')&&hotDeals.includes('/api/steam-prices')&&hotDeals.includes('한국 스토어'), '할인 위젯에 한국 스토어 가격이 없다');
assert.ok(existsSync(new URL('../functions/api/steam-prices.ts',import.meta.url)), '스팀 한국 가격 API가 없다');
const steamPrices=read('functions/api/steam-prices.ts');
assert.ok(steamPrices.includes('cc=KR')&&steamPrices.includes('price_overview')&&steamPrices.includes('finalKrw'), '스팀 가격 API가 원화 현재가를 쓰지 않는다');
assert.ok(home.includes('기사 제목의 수치는 발행 시점 기록')&&home.includes('steamCollectedLabel'), '홈 긍정률 기준 시점 구분이 없다');
assert.ok(!home.includes('metric={positiveRate(post)'), '홈 리뷰 카드에 배지와 중복되는 긍정률 지표가 남아 있다');
assert.ok(!cat.includes('metric={isReviews'), '리뷰 목록에 배지와 중복되는 긍정률 지표가 남아 있다');
assert.ok(cat.includes('<DataBadge data={posts[0].data}'), '목록 대표 기사 배지가 없다');
const lead=read('src/components/editorial/LeadStory.astro');
assert.ok(lead.includes('<DataBadge data={post.data}'), '대표 기사 배지가 없다');
assert.ok(lead.includes('via-dark/90')&&lead.includes('bg-dark/55')&&lead.includes('text-white/95'), '대표 이미지 문구 대비 보강이 없다');
console.log('phase5 core ui ok');
