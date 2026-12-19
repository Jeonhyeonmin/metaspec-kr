import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { articleTypeOf, extractArticleSources, relatedArticles, hubIndustryArticles, hubUpdateEntries } from '../src/utils/articleExperience.mjs';

const post = (id, data) => ({ id, data: { title: id, tags: [], pubDate: new Date('2026-12-19'), ...data } });
assert.equal(articleTypeOf(post('a', { category: '게임 리뷰' })), 'review');
assert.equal(articleTypeOf(post('b', { category: '트렌드', title: 'PC 사양 가이드' })), 'guide');
assert.equal(articleTypeOf(post('c', { category: '게임 소식', articleType: 'opinion' })), 'opinion');
assert.equal(articleTypeOf(post('ea', { category: '트렌드', title: 'EA 분기 매출과 SEC EDGAR 공시' })), 'industry');

const sources = extractArticleSources('## 출처\n- [공식 발표](https://example.com/news)\n- [이미지](https://example.com/a.jpg)\n- [자사](https://metaspecdaily.com/posts/x/)');
assert.deepEqual(sources.map((s) => s.label), ['공식 발표']);
assert.deepEqual(extractArticleSources('본문\n\n출처: [공식 발표](https://example.com/news), [보도](https://example.org/story)').map((s) => s.label), ['공식 발표', '보도']);

const current = post('current', { category: '게임 소식', gameTitle: 'Game A', developer: 'Studio', tags: ['액션'] });
const sameGame = post('same', { category: '게임 리뷰', gameTitle: 'Game A', tags: [] });
const sameDev = post('dev', { category: '트렌드', gameTitle: 'Game B', developer: 'Studio', tags: [] });
const unrelated = post('other', { category: '유출 검증', gameTitle: 'Game C', tags: [] });
const related = relatedArticles(current, [current, sameDev, unrelated, sameGame]);
assert.equal(related[0].post.id, 'same');
assert.equal(related[0].reason, '같은 게임 기사');
assert.ok(!related.some((x) => x.post.id === 'other'));

const gtaA = post('gta-a', { category: '게임 소식', gameTitle: 'GTA 6', tags: [] });
const gtaB = post('gta-b', { category: '트렌드', gameTitle: 'GTA6', tags: [] });
assert.equal(relatedArticles(gtaA, [gtaA, gtaB])[0].reason, '같은 게임 기사');
const franchiseA = post('fr-a', { category: '게임 소식', gameTitle: '젤다의전설', tags: [] });
const franchiseB = post('fr-b', { category: '게임 소식', gameTitle: '젤다의 전설', tags: [] });
assert.ok(!relatedArticles(franchiseA, [franchiseA, franchiseB]).some((x) => x.reason === '같은 게임 기사'));

const hub = { posts: [current] };
assert.equal(hubIndustryArticles(hub, [current, sameDev]).length, 0, '같은 개발사라는 이유만으로 산업 기사로 분류하면 안 된다');
const industryPost = post('industry', { category: '게임 소식', articleType: 'industry', gameTitle: 'Game C', developer: 'Studio', tags: [] });
assert.equal(hubIndustryArticles(hub, [current, industryPost])[0].post.id, 'industry');
assert.deepEqual(hubUpdateEntries(hub), []);
assert.equal(hubUpdateEntries({ posts: [post('p', { category: '게임 소식', gameTitle: 'Game A', patchHistory: [{ version: '1.1', date: '2026-12-19', summary: '수정' }] })] }).length, 1);

for (const p of ['src/components/editorial/ArticleTypeGuide.astro', 'src/components/editorial/ArticleSources.astro']) {
  assert.ok(existsSync(new URL('../' + p, import.meta.url)), p);
}
const article = readFileSync(new URL('../src/pages/posts/[...slug].astro', import.meta.url), 'utf8');
for (const s of ['ArticleTypeGuide', 'ArticleSources', 'relatedArticles', '읽는 시간', '메타스펙 편집부']) assert.ok(article.includes(s), s);
const hubPage = readFileSync(new URL('../src/pages/games/[slug].astro', import.meta.url), 'utf8');
for (const s of ['대표 리뷰와 분석', '확인된 데이터', '업데이트와 기사 기록', '관련 산업 기사', 'hubIndustryArticles']) assert.ok(hubPage.includes(s), s);
console.log('phase6 editorial hub ok');

const gamesUtil = readFileSync(new URL('../src/utils/games.ts', import.meta.url), 'utf8');
for (const s of ['gameIdentityKey', "gta6: { name: 'GTA 6', slug: 'gta-6' }", 'hub.posts.some']) assert.ok(gamesUtil.includes(s), s);
const redirects = readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8');
assert.ok(redirects.includes('/games/gta6/ /games/gta-6/ 301'));
assert.ok(!article.includes('`/?q=${encodeURIComponent(hubName)}`'));
assert.ok(article.includes('/search/?q='));
