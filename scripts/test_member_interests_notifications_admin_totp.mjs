import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { totpCode, totpSecretValid, verifyTotp } from '../src/lib/admin-totp.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// RFC 6238 시험 벡터: 비밀값 "12345678901234567890", 59초 시점 8자리 94287082.
const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
assert.equal(await totpCode(secret, 1, 8), '94287082');
assert.equal(await totpCode(secret, 1), '287082');
assert.equal(await verifyTotp(secret, '287082', 59000), 1);
assert.equal(await verifyTotp(secret, '000000', 59000), null);
assert.equal(await verifyTotp(secret, '28708', 59000), null);
assert.equal(totpSecretValid(secret), true);
assert.equal(totpSecretValid('JBSWY3DPEHPK3PXP'), false, 'short secret must be rejected');
assert.equal(totpSecretValid('not-base32!'), false);

const adminLib = read('functions/api/admin/_lib.ts');
const adminSession = read('functions/api/admin/session.ts');
const adminLayout = read('src/layouts/AdminLayout.astro');
assert.match(adminLib, /ADMIN_TOTP_SECRET/);
assert.match(adminLib, /session\.mfa !== true/, 'old sessions must die when TOTP is enabled');
assert.match(adminLib, /claimTotpCounter/);
assert.match(adminLib, /admin_totp_used/);
assert.match(adminLib, /consumeAdminLoginLimit/);
assert.match(adminSession, /verifyTotp\(env\.ADMIN_TOTP_SECRET/);
assert.match(adminSession, /claimTotpCounter\(env, counter\)/);
assert.match(adminLayout, /login-totp/);
assert.match(adminLayout, /one-time-code/);
assert.match(adminLib, /adminMfaConfigError/, 'session key must differ from password when TOTP is on');
assert.match(adminLib, /authAt/, 'absolute session expiry');
const broadcast = read('functions/api/admin/broadcast-webhooks.ts');
const comments = read('functions/api/comments.ts');
assert.doesNotMatch(broadcast, /x-admin-password/, 'no password-only broadcast path');
assert.doesNotMatch(comments, /ADMIN_PASSWORD/, 'no password-only comment delete path');

const interests = read('functions/api/portal/interests.ts');
const notifications = read('functions/api/portal/notifications.ts');
const portalLib = read('functions/api/portal/_lib.ts');
const postDetail = read('functions/api/portal/posts/[id].ts');
const withdraw = read('functions/api/auth/_lib.ts');
const migration = read('migrations/0013_member_interests_notifications.sql');
assert.match(interests, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.match(interests, /MAX_INTERESTS = 200/);
assert.match(interests, /action === 'sync'/);
assert.match(interests, /WHERE user_id = \?/, 'interests are owner-scoped');
assert.match(notifications, /materializeReleaseAlerts/);
assert.match(notifications, /release_alert = 1/);
assert.match(notifications, /WHERE id = \? AND user_id = \?/, 'read marking is owner-scoped');
assert.match(portalLib, /member_interest_games/);
assert.match(portalLib, /member_notifications/);
assert.match(portalLib, /UNIQUE\(user_id, dedupe_key\)/);
assert.match(portalLib, /href\.startsWith\('\/\/'\)/, 'notification href must stay internal');
assert.match(postDetail, /notifyMember/);
assert.doesNotMatch(postDetail, /body: text/, 'comment body must not be copied into notifications');
assert.match(withdraw, /DELETE FROM member_interest_games/);
assert.match(withdraw, /DELETE FROM member_notifications/);
assert.match(migration, /admin_totp_used/);

const posts = read('functions/api/portal/posts.ts');
const shell = read('src/components/portal/CommunityShell.astro');
const board = read('src/components/portal/BoardList.astro');
const hub = read('src/pages/games/[slug].astro');
assert.match(posts, /game_name/, 'community search covers game names');
assert.match(posts, /ESCAPE/, 'search wildcards are literal');
assert.match(shell, /\/community\/info\//, 'info tab matches write categories');
assert.match(board, /useParams/);
assert.match(hub, /data-release-alert/);
assert.match(hub, /category="guide"/, 'game hub links guide posts');
assert.match(hub, /member-action/);
console.log('test_member_interests_notifications_admin_totp ok');

assert.match(interests, /action === 'set-alert' \? body\.releaseAlert === true : true/, 'adding an interest turns alerts on');
assert.match(interests, /releaseAlert === false \? 0 : 1/, 'syncing a new interest turns alerts on');
assert.match(notifications, /materializeNewsAlerts/);
assert.match(read('src/pages/settings.astro'), /새 소식 알림/);
assert.match(hub, /새 소식 알림/);
