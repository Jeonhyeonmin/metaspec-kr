// 분석·트렌드 기사가 메인 카테고리와 홈 최신 기사에서 빠지지 않는지 검사한다.
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const categories = readFileSync('src/utils/categories.ts', 'utf8');
assert.match(categories, /mainCategoryName = \(name: string\) => \(name === '게임 리뷰' \? '게임 리뷰' : '게임 소식'\)/,
  '게임 리뷰만 리뷰로, 나머지는 게임 소식으로 보내는 단일 판정이 필요합니다');
assert.match(categories, /belongsToCategory/, '소속 판정 함수가 필요합니다');

const categoryPage = readFileSync('src/pages/category/[slug].astro', 'utf8');
assert.match(categoryPage, /belongsToCategory\(post\.data\.category, category\.name\)/,
  '카테고리 페이지는 단일 소속 판정을 써야 합니다');
assert.doesNotMatch(categoryPage, /post\.data\.category === category\.name/,
  '카테고리 정확 일치 필터가 남아 있으면 트렌드·분석 기사가 빠집니다');

const rss = readFileSync('src/utils/categoryRss.ts', 'utf8');
assert.match(rss, /belongsToCategory\(post\.data\.category, category\)/,
  '카테고리 RSS도 같은 소속 판정을 써야 합니다');

const home = readFileSync('src/pages/index.astro', 'utf8');
assert.match(home, /const latest = posts\.slice\(0, 8\);/,
  '홈 최신 기사는 대표·보조 제외 없이 전체를 날짜순으로 보여줘야 합니다');
assert.doesNotMatch(home, /const latest = take\(posts, 8\);/,
  '최신 기사에서 대표·보조를 제외하면 새 기사가 사라집니다');

// 실제 발행 기사 분포로 판정을 재현한다: 리뷰 외 전부가 게임 소식에 들어가야 한다.
const mainCategoryName = (name) => (name === '게임 리뷰' ? '게임 리뷰' : '게임 소식');
let news = 0, reviews = 0, trend = 0;
for (const file of readdirSync('src/content/posts').filter((f) => f.endsWith('.md'))) {
  const text = readFileSync(`src/content/posts/${file}`, 'utf8');
  const category = text.match(/^category:\s*"?([^"\n]+)"?/m)?.[1]?.trim();
  const status = text.match(/^status:\s*"?([^"\n]+)"?/m)?.[1]?.trim();
  // status 없는 기존 기사는 스키마 기본값 published로 간주된다.
  if (!category || (status && status !== 'published')) continue;
  if (category === '트렌드') trend += 1;
  if (mainCategoryName(category) === '게임 소식') news += 1; else reviews += 1;
}
assert.ok(trend > 0, '트렌드 발행 기사가 있어야 이 검사가 의미 있습니다');
assert.ok(news > trend, `게임 소식 목록(${news})에 트렌드 ${trend}편이 포함돼야 합니다`);
assert.ok(reviews > 0, '게임 리뷰 목록이 비면 안 됩니다');
console.log(`category exposure ok: news=${news} reviews=${reviews} trend=${trend}`);
