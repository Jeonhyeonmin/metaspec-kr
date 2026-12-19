import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = (p) => readFileSync(p, 'utf8');
const layout = read('src/layouts/BaseLayout.astro');
assert.match(layout, /커뮤니티.*\/community\//s, '상단 메뉴 6개에 커뮤니티가 있어야 한다');
assert.match(layout, /bg-dark/, '헤더는 다크 존이어야 한다');
assert.doesNotMatch(layout, /grid-cols-5/, '모바일 카테고리 스트립은 제거돼야 한다');
for (const page of [
  'src/pages/community/index.astro', 'src/pages/community/free.astro', 'src/pages/community/question.astro',
  'src/pages/community/guide.astro', 'src/pages/community/discussion.astro', 'src/pages/community/gallery.astro',
  'src/pages/community/write.astro', 'src/pages/login.astro', 'src/pages/signup.astro', 'src/pages/settings.astro',
  'src/pages/admin/games.astro', 'src/pages/games/[slug]/news.astro', 'src/pages/games/[slug]/board.astro',
  'src/pages/games/[slug]/gallery.astro', 'functions/community/posts/[id].ts',
]) assert.ok(existsSync(page), `${page}가 있어야 한다`);
const board = read('src/components/portal/BoardList.astro');
assert.match(board, /\/api\/portal\/posts/, '게시판은 Phase 5 API 연동 지점을 가져야 한다');
assert.match(board, /회원 기능이 열리면 첫 글을 남길 수 있습니다/, 'API 미연결 상태를 정직하게 표시해야 한다');
const css = read('src/styles/global.css');
assert.match(css, /\.board-row\{grid-template-columns:72px minmax\(320px,1fr\) 120px 88px 64px 56px/, '게시판 열 너비는 설계값이어야 한다');
assert.match(read('src/styles/tokens.css'), /--container:1240px/);
const ssr = read('functions/community/posts/[id].ts');
assert.match(ssr, /canonical/, '게시글 상세 SSR은 canonical을 가져야 한다');
assert.doesNotMatch(ssr, /가짜|샘플 게시글/, '가짜 게시글을 만들지 않는다');
console.log('portal phase4 ui ok');
