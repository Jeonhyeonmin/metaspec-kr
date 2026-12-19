import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const search = read('src/pages/search.astro');
for (const needle of ['data-scope="games"', 'data-sort', 'data-more', 'data-suggestions', '결과가 없습니다', 'maxlength="80"'])
  assert.ok(search.includes(needle), `search missing ${needle}`);
const index = read('src/pages/search-index.json.ts');
assert.ok(index.includes('eligibleHubs'), 'search index must only link eligible hubs');
assert.ok(index.includes('suggestions'), 'search index suggestions');
const category = read('src/pages/category/[slug].astro');
for (const needle of ['data-list-controls', 'data-tag', 'data-list-sort', 'data-list-more', 'aria-live'])
  assert.ok(category.includes(needle), `category missing ${needle}`);
const post = read('src/pages/posts/[...slug].astro');
assert.ok(post.includes('/search/?q=${encodeURIComponent(tag)}'), 'tag links go to search');
assert.ok(!post.includes('`/?q=${encodeURIComponent(tag)}'), 'old tag link removed');
const headers = read('public/_headers');
assert.ok(headers.includes('Cross-Origin-Opener-Policy'), 'COOP header');
assert.ok(headers.includes('X-Content-Type-Options: nosniff'), 'nosniff kept');
const games = read('src/pages/games/index.astro');
assert.ok(games.includes('수집 기준'), 'games data provenance note');
console.log('phase7 platform ok');
