import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const detail = await readFile(new URL('../functions/community/posts/[id].ts', import.meta.url), 'utf8');
const write = await readFile(new URL('../src/pages/community/write.astro', import.meta.url), 'utf8');
const api = await readFile(new URL('../functions/api/portal/posts/[id].ts', import.meta.url), 'utf8');
const shell = await readFile(new URL('../functions/_site-shell.ts', import.meta.url), 'utf8');

// 수정·삭제는 점 세 개 메뉴 안에 있고, 수정은 새 글쓰기 에디터로 간다.
assert.match(detail, /id="post-menu-button"[^>]*aria-label="게시글 메뉴"/);
assert.match(detail, /id="post-menu" role="menu" hidden/);
assert.match(detail, /href="\/community\/write\/\?edit=\$\{id\}">수정<\/a>/);
assert.match(detail, /id="post-delete"[^>]*>삭제<\/button>/);
assert.doesNotMatch(detail, /post-edit-form|rich-toolbar|게시글 수정<\/h2>/);

// 추천은 본문 아래 중앙에 아이콘과 함께 크게 보인다.
assert.match(detail, /class="recommend-zone"[\s\S]*id="react"[\s\S]*<span>추천<\/span>/);
assert.match(detail, /\.recommend-zone\{[^}]*align-items:center/);
assert.match(detail, /reacted_by_me/);

// 상단 메뉴는 사이트 공통 헤더와 같은 구성이다.
assert.match(detail, /siteHeader\('community'\)/);
assert.match(detail, /siteFooter\(\)/);
assert.match(shell, /class="shell-inner mobile-nav"/);
assert.match(shell, /label: '홈'[\s\S]*label: '게임 소식'[\s\S]*label: '게임 리뷰'[\s\S]*label: '커뮤니티'/);
assert.match(shell, /viewBox="0 0 36 28"/);
assert.doesNotMatch(detail, /<a href="\/community\/">커뮤니티<\/a><a href="\/games\/">게임<\/a>/);

// 닉네임 앞에 프로필이 있고, 댓글은 답글·글자 수·등록 상태를 갖춘다.
assert.match(detail, /avatarHtml\(post\.author_nickname, post\.author_profile_token\)/);
assert.match(detail, /avatarHtml\(c\.author_nickname, c\.author_profile_token, 'avatar-sm'\)/);
assert.match(detail, /data-reply-open>답글<\/button>/);
assert.match(detail, /id="comment-count">0\/2000/);
assert.match(detail, /placeholder="댓글을 입력하세요"/);

// 새 에디터가 기존 글을 불러오고 edit-post로 저장한다.
assert.match(write, /const editId = Number\(params\.get\('edit'\)/);
assert.match(write, /fetch\(`\/api\/portal\/posts\/\$\{editId\}`/);
assert.match(write, /action: 'edit-post'/);
assert.match(write, /submit\.textContent = '수정 완료'/);
assert.match(write, /post\.media \?\? \[\]/);
assert.match(api, /reacted_by_me: Boolean\(reacted\)/);
assert.match(api, /game_slug = \?, game_name = \?/);
assert.match(api, /본문에 남은 사진만 최종 첨부/);

console.log('post detail ui ok');
