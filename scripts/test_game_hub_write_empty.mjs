import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/styles/global.css', 'utf8');
// 모바일에서는 상단 글쓰기 버튼(hidden)이 하단 고정 버튼과 함께 보이면 안 되고,
// 데스크톱에서는 md:inline-flex 버튼만 다시 보여야 한다.
assert(css.includes(':is(.btn-primary,.btn-secondary,.btn-danger).hidden{display:none}'), 'hidden 버튼 숨김 규칙');
assert(css.includes('.hidden.md\\:inline-flex{display:inline-flex}'), '데스크톱 버튼 복원 규칙');
assert(css.includes('@media (min-width:768px){.write-fab{display:none}}'), '데스크톱 고정 버튼 숨김');

for (const page of ['board', 'gallery']) {
  const src = readFileSync(`src/pages/games/[slug]/${page}.astro`, 'utf8');
  assert(!src.includes('href="/community/write/?game=${hub.slug}'), `${page} 글쓰기 주소 보간`);
  assert(src.includes('btn-primary hidden shrink-0 md:inline-flex'), `${page} 상단 버튼`);
  assert(src.includes('class="write-fab"'), `${page} 모바일 고정 버튼`);
}

const board = readFileSync('src/components/portal/BoardList.astro', 'utf8');
const gallery = readFileSync('src/components/portal/GalleryGrid.astro', 'utf8');
assert(board.includes('아직 게시글이 없습니다. 회원 기능이 열리면 첫 글을 남길 수 있습니다.'), '게시판 빈 상태 문구');
assert(gallery.includes('아직 갤러리 이미지가 없습니다. 회원 기능이 열리면 첫 이미지를 올릴 수 있습니다.'), '갤러리 빈 상태 문구');
assert(!board.includes('지금은 기사와 게임 허브를 먼저 둘러보세요'), '게시판 옛 빈 상태 문구 제거');
assert(!gallery.includes('지금은 기사와 게임 허브를 먼저 둘러보세요'), '갤러리 옛 빈 상태 문구 제거');

console.log('game hub write/empty ok');
