import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { articleTypeOf, extractArticleSources, relatedArticles, hubIndustryArticles, hubUpdateEntries } from '../src/utils/articleExperience.mjs';

const post = (id, data) => ({ id, data: { title: id, tags: [], pubDate: new Date('2026-12-19'), ...data } });
assert.equal(articleTypeOf(post('a', { category: '게임 리뷰' })), 'review');
assert.equal(articleTypeOf(post('b', { category: '트렌드', title: 'PC 사양 가이드' })), 'guide');
assert.equal(articleTypeOf(post('c', { category: '게임 소식', articleType: 'opinion' })), 'opinion');

const sources = extractArticleSources('## 출처\n- [공식 발표](https://example.com/news)\n- [이미지](https://example.com/a.jpg)\n- [자사](https://metaspecdaily.com/posts/x/)');
assert.deepEqual(sources.map((s) => s.label), ['공식 발표']);

const current = post('current', { category: '게임 소식', gameTitle: 'Game A', developer: 'Studio', tags: ['액션'] });
const sameGame = post('same', { category: '게임 리뷰', gameTitle: 'Game A', tags: [] });
const sameDev = post('dev', { category: '트렌드', gameTitle: 'Game B', developer: 'Studio', tags: [] });
const unrelated = post('other', { category: '유출 검증', gameTitle: 'Game C', tags: [] });
const related = relatedArticles(current, [current, sameDev, unrelated, sameGame]);
assert.equal(related[0].post.id, 'same');
assert.equal(related[0].reason, '같은 게임 기사');
assert.ok(!related.some((x) => x.post.id === 'other'));

const hub = { posts: [current] };
assert.equal(hubIndustryArticles(hub, [current, sameDev])[0].post.id, 'dev');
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
