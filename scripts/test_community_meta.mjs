import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const lib = read('functions/api/portal/_lib.ts');
const posts = read('functions/api/portal/posts.ts');
const detail = read('functions/community/posts/[id].ts');
const board = read('src/components/portal/BoardList.astro');
const home = read('src/pages/index.astro');
const write = read('src/pages/community/write.astro');

// 내부 주소 이름을 화면 표시명으로 바꾸고, 한국 시간으로 표시한다.
assert.match(lib, /'gta-6': 'GTA 6'/);
assert.match(lib, /game_name: displayGameName\(row\.game_slug, row\.game_name\)/);
assert.match(lib, /export function kstParts/);
assert.match(posts, /displayGameName\(gameSlug, picked/);
assert.match(write, /gameSlug: game\.value, gameName,/);
assert.doesNotMatch(posts, /gameName = gameSlug/);

// 목록 세 가지 보기 방식 모두 작성자·날짜와 댓글·추천·조회를 나눠 보여준다.
assert.match(board, /const authorLine=/);
assert.match(board, /댓글 <strong>/);
assert.match(board, /추천 <strong>/);
assert.match(board, /조회 <strong>/);
assert.match(board, /gallery-game/);
assert.match(board, /b-thumb-body/);

// 이미지 없는 게시글: 갤러리형에서는 숨기고, 썸네일형에서는 썸네일 없이 보여준다.
// 예시 썸네일(메타스펙 자리표시자)은 쓰지 않는다.
assert.doesNotMatch(board, /메타스펙<\/span>/);
assert.doesNotMatch(board, /board-gallery-empty/);
assert.match(board, /posts\.filter\(\(p:any\)=>p\.image_url\)\.map/);
assert.match(board, /if \(view === 'gallery'\) q\.set\('image', '1'\)/);
assert.match(board, /\$\{p\.image_url\?`<a class="board-thumb-img"/);
assert.match(posts, /searchParams\.get\('image'\) === '1'/);
assert.match(posts, /p\.image_url IS NOT NULL/);

// 상세는 게임 표시명 링크와 조회·추천·댓글을 한 줄 메타로 보여준다.
assert.match(detail, /displayGameName\(post\.game_slug, post\.game_name\)/);
assert.match(detail, /class="post-meta"/);
assert.match(detail, /avatarHtml\(post\.author_nickname/);
assert.match(detail, /kstLabel\(post\.created_at\)/);

// 인기 커뮤니티 카드는 게임 썸네일·게임 제목을 쓰고 최근 게시물을 오른쪽 아래에 나열한다.
assert.match(home, /image: info\?\.thumb \?\? null/);
assert.doesNotMatch(home, /cur\.image = post\.image_url/);
assert.match(home, /최근 게시물/);
assert.match(home, /mt-auto pt-3/);
assert.match(home, /\/games\/\$\{esc\(g\.slug\)\}\/board\//);

assert.match(home, /activityScore/);
assert.match(home, /filter\(\(g\) => g\.score > 0\)/);
assert.doesNotMatch(home, /sort\(\(a, b\) => \(b\.ccu/);

assert.match(home, /sort=popular&limit=50', \{ cache: 'no-store' \}/);

// 목록 닉네임은 소개 페이지로 연결하고, 탈퇴한 회원은 연결하지 않는다.
// 회원 ID는 공개 응답에 넣지 않는다.
assert.match(lib, /export function authorProfileHref/);
assert.match(lib, /author_profile_href: authorProfileHref\(row\)/);
assert.doesNotMatch(lib, /author_id: row\.author_id/);
assert.match(board, /const authorName=/);
assert.match(board, /p\.author_profile_href\.startsWith\('\/profile\/'\)/);
assert.match(board, /class="b-author" title="\$\{esc\(p\.author\)\}">\$\{authorName\(p\)\}/);

// 인기 커뮤니티 빈 문구는 실제 상태와 맞아야 한다.
// 글이 있어도 게임에 연결된 글이 없으면 "게시글이 없습니다"라고 하지 않는다.
assert.match(home, /게임 게시판에 올라온 글이 아직 없습니다/);
assert.match(home, /showGalleryEmpty\(!popular && !latest \? 'unavailable' : anyPost \? 'no-game-posts' : 'empty'\)/);

console.log('community meta ok');
