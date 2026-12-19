import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(p,'utf8');
const layout=read('src/layouts/BaseLayout.astro');
assert.match(layout,/<header data-pagefind-ignore/);
assert.match(layout,/<footer data-pagefind-ignore/);
const post=read('src/pages/posts/[...slug].astro');
assert.match(post,/<h1 data-pagefind-body/);
assert.match(post,/id="article-body" data-pagefind-body/);
assert.match(post,/aria-label="연관 기사"/);
const cat=read('src/pages/category/[slug].astro');
assert.match(cat,/data-list-lead data-tags=/);
assert.match(cat,/lead\.hidden = !leadVisible/);
// 대표 기사는 grid라서 hidden만으로는 사라지지 않는다. 전역 규칙이 표시 유틸리티를 이겨야 한다.
const css=read('src/styles/global.css');
assert.match(css,/\[hidden\]\s*\{\s*display:\s*none\s*!important;/);
for(const p of ['public/_redirects','astro.config.mjs']){
 const s=read(p);
 assert.ok(!s.includes('counter-strike-2-pgl-singapore-major-final'),p);
 assert.ok(!s.includes('hp-omnibook-ultra-16-rtx-spark-laptop-review'),p);
}
console.log('phase8 qa fix ok');
