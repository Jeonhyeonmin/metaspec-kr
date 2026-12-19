import assert from 'node:assert'; import fs from 'node:fs';
const css=fs.readFileSync('src/styles/global.css','utf8'), tok=fs.readFileSync('src/styles/tokens.css','utf8'), lay=fs.readFileSync('src/layouts/BaseLayout.astro','utf8');
for(const c of ['.breadcrumb','.portal-select','.dropdown-menu','.modal-panel','.pagination','.loading-state','.error-state','.footer-col']) assert(css.includes(c),c);
assert(tok.includes('--z-header:40')&&tok.includes('--color')===false);
for(const t of ['주요 메뉴','콘텐츠','운영 정책','site-header',"e.key === 'Tab'"]) assert(lay.includes(t),t);
console.log('section4 global ok');
