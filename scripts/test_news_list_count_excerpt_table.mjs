import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const cat = readFileSync('src/pages/category/[slug].astro', 'utf8');
const card = readFileSync('src/components/editorial/ArticleCard.astro', 'utf8');
const css = readFileSync('src/styles/global.css', 'utf8');
// 더 보기 분모·분자에 대표 기사 포함
assert.match(cat, /const total = ordered\.length \+ leadCount/);
assert.match(cat, /Math\.min\(shown, ordered\.length\) \+ leadCount\}\/\$\{total\}/);
assert.doesNotMatch(cat, /기사 더 보기 \(\$\{shown\}\/\$\{ordered\.length\}\)/);
// 발췌 말줄임 전용 클래스
assert.match(css, /\.ms-excerpt \{[^}]*text-overflow: ellipsis/s);
assert.match(css, /\.ms-excerpt-2 \{ -webkit-line-clamp: 2/);
assert.equal((card.match(/ms-excerpt ms-excerpt-2/g) ?? []).length, 2);
assert.match(cat, /ms-excerpt ms-excerpt-3/);
// 사양표 첫 열 폭
assert.match(css, /\.prose th:first-child,\s*\.prose td:first-child \{[^}]*width: 30%[^}]*min-width: 6\.5rem/s);
console.log('news list count/excerpt/table ok');
