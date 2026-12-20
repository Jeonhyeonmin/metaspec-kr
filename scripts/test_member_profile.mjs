import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const profile = await readFile(new URL('../functions/profile/[username].ts', import.meta.url), 'utf8');
const api = await readFile(new URL('../functions/api/portal/member-profile.ts', import.meta.url), 'utf8');
const detail = await readFile(new URL('../functions/community/posts/[id].ts', import.meta.url), 'utf8');
const layout = await readFile(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
const authLib = await readFile(new URL('../functions/api/auth/_lib.ts', import.meta.url), 'utf8');

// 소개 페이지: 커버·아바타·소개·링크·활동 통계·관심 게임·글/댓글 탭.
assert.match(profile, /id="profile-cover"/);
assert.match(profile, /id="profile-bio"/);
assert.match(profile, /id="profile-link"/);
assert.match(profile, /받은 추천/);
assert.match(profile, /관심 게임/);
assert.match(profile, /id="tab-posts"[\s\S]*id="tab-comments"/);
assert.match(profile, /member_public_profiles/);
assert.match(profile, /member_interest_games/);
// 개인정보는 공개 프로필에 넣지 않는다.
assert.doesNotMatch(profile, /select=[^`]*email/);
assert.match(profile, /select=id,nickname,status,created_at/);
assert.doesNotMatch(profile, /age_checks|consents/);

// 본인만 꾸미고, 설정은 프로필 안에서 따로 들어간다.
assert.match(profile, /data\?\.user\?\.nickname !== nickname/);
assert.match(profile, /id="profile-edit-open"[^>]*>프로필 꾸미기<\/button>/);
assert.match(profile, /href="\/settings\/">설정<\/a>/);
assert.match(profile, /\/api\/portal\/member-profile/);

// 저장 API: 본인 인증·같은 출처·https 링크만·커버 허용 목록.
assert.match(api, /requireSameOrigin\(request\)/);
assert.match(api, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.match(api, /parsed\.protocol !== 'https:'/);
assert.match(api, /PROFILE_COVER_STYLES/);
assert.match(api, /cleanText\(body\.bio, 300\)/);

// 게시글·댓글 작성자 프로필과 닉네임이 소개 페이지로 간다. 탈퇴 회원은 제외.
assert.match(detail, /const profileHref = \(nickname: unknown, authorId: unknown\)/);
assert.match(detail, /profileHref\(post\.author_nickname, post\.author_id\)/);
assert.match(detail, /profileHref\(c\.author_nickname, c\.author_id\)/);
assert.match(detail, /author-link/);

// 헤더 프로필 아이콘은 설정이 아니라 내 소개 페이지로 간다.
assert.match(layout, /data-auth-profile[\s\S]*ownProfile/);
assert.match(layout, /'\/profile\/' \+ encodeURIComponent\(data\.user\.nickname\)/);

// 탈퇴하면 공개 소개도 지운다.
assert.match(authLib, /DELETE FROM member_public_profiles WHERE user_id = \?/);

console.log('member profile tests passed');
