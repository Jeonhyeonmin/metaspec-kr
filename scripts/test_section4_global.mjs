import assert from 'node:assert'; import fs from 'node:fs';
const css=fs.readFileSync('src/styles/global.css','utf8'), tok=fs.readFileSync('src/styles/tokens.css','utf8'), lay=fs.readFileSync('src/layouts/BaseLayout.astro','utf8');
for(const c of ['.breadcrumb','.portal-select','.dropdown-menu','.modal-panel','.pagination','.loading-state','.error-state','.footer-col']) assert(css.includes(c),c);
assert(tok.includes('--z-header:40')&&tok.includes('--color')===false);
for(const t of ['주요 메뉴','콘텐츠','운영 정책','site-header',"e.key === 'Tab'"]) assert(lay.includes(t),t);
// 글로벌 메뉴 왼쪽 여백: 햄버거 아이콘 왼쪽 끝이 오른쪽 글자 끝 여백과 같아야 한다.
assert(lay.includes('id="menu-open"') && lay.includes('-ml-[13px]'), '햄버거 버튼 왼쪽 여백 보정(-ml-[13px])이 없습니다');
console.log('section4 global ok');
