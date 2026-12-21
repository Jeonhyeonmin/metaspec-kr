import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const games = readFileSync('src/pages/games/index.astro', 'utf8');
const card = readFileSync('src/components/portal/GameCard.astro', 'utf8');
const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
const shell = readFileSync('functions/_site-shell.ts', 'utf8');

// 검색·정렬 행: portal-input의 width:100%가 flex에서 검색칸을 눌러 버리므로 grid 열로 폭을 고정한다.
assert.match(games, /grid grid-cols-\[minmax\(0,1fr\)_128px\]/, '게임 탐색 검색·정렬 행은 grid여야 한다');
assert.doesNotMatch(games, /id="game-sort" class="portal-input w-/, '정렬칸에 width 유틸리티를 겹치지 않는다');

// 썸네일 로드 실패 시 카드 상단이 빈 공간으로 남지 않는다.
assert.doesNotMatch(card, /parentElement\.style\.display/, '썸네일 실패 시 앵커를 숨기지 않는다');
assert.doesNotMatch(games, /closest\('li'\)\.hidden/, '썸네일 실패 시 카드를 숨기지 않는다');
assert.match(card, /onerror="this\.remove\(\)"/);
assert.match(games, /onerror="this\.remove\(\)"/);

// 전체 메뉴 자식 항목은 실제 페이지로만 연결한다.
const menuHrefs = new Set();
for (const src of [layout, shell]) {
  for (const m of src.matchAll(/id="menu-children-[^"]*"[\s\S]*?<\/ul>/g)) {
    for (const a of m[0].matchAll(/href="([^"]+)"/g)) menuHrefs.add(a[1]);
  }
}
assert.ok(menuHrefs.size >= 10, `메뉴 자식 항목을 찾지 못했다: ${menuHrefs.size}`);
for (const href of menuHrefs) {
  const path = href.split('#')[0].replace(/^\/|\/$/g, '');
  const candidates = [
    `src/pages/${path}.astro`,
    `src/pages/${path}/index.astro`,
    `functions/${path}.ts`,
    `functions/${path}/index.ts`,
  ];
  assert.ok(candidates.some((c) => existsSync(c)), `메뉴 링크 ${href}에 해당하는 페이지가 없다`);
}
for (const dead of ['랭킹', '공지사항', '출석 체크', '게임 등록', '리뷰 쓰기']) {
  assert.ok(!layout.includes(dead) && !shell.includes(dead), `없는 메뉴 항목 ${dead}가 남아 있다`);
}
console.log(`games mobile + menu links ok (${menuHrefs.size} links)`);
