import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { maskNickname, seededShuffle, sha256Hex } from '../src/lib/event-draw.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 추첨 재현성: 같은 시드·같은 응모자면 같은 순서, 다른 시드면 달라진다.
const entrants = Array.from({ length: 50 }, (_, i) => `user-${i}`);
const seed = 'ab'.repeat(32);
const first = await seededShuffle(entrants, seed);
const second = await seededShuffle(entrants, seed);
assert.deepEqual(first, second);
assert.deepEqual([...first].sort(), [...entrants].sort());
const other = await seededShuffle(entrants, 'cd'.repeat(32));
assert.notDeepEqual(first, other);
assert.equal((await sha256Hex(seed)).length, 64);
assert.equal(maskNickname('메타스펙'), '메**펙');
assert.equal(maskNickname('ab'), 'a*');

const winner = read('functions/api/portal/_winner.ts');
const winners = read('functions/api/portal/winners.ts');
const adminPortal = read('functions/api/admin/portal.ts');
const media = read('functions/api/portal/media.ts');
const mediaFile = read('functions/api/portal/media/[id].ts');
const profile = read('functions/profile/[username].ts');
const posts = read('functions/api/portal/posts.ts');
const campaigns = read('functions/api/portal/campaigns.ts');
const migration = read('migrations/0012_event_draw_media.sql');

// 당첨자 정보: 암호문만, 키 없으면 수집 차단, 주민등록번호 없음, 파기.
assert.match(winner, /AES-GCM/);
assert.match(winner, /WINNER_INFO_KEY/);
assert.match(winner, /purgeExpiredWinnerInfo/);
assert.match(winner, /encryptSeed/, 'seed stored encrypted while frozen');
assert.match(winner, /entrantTokens/);
assert.match(winner, /redraw_reason: draw\.redraw_reason/);
assert.doesNotMatch(winners, /body\?\.(resident|rrn)|주민등록번호.*input/i);
assert.match(winners, /winnerInfoReady/);
assert.match(winners, /PRIZE_TAX_THRESHOLD_KRW/);
assert.match(winners, /w\.user_id = \?/, 'winner info is owner-only');
assert.match(adminPortal, /redraw_reason_required/);
assert.match(adminPortal, /redraw_info_submitted/);
assert.match(adminPortal, /draw_not_ended/);
assert.match(adminPortal, /winner_info_view/);
assert.match(campaigns, /publicDraw/);
assert.doesNotMatch(campaigns, /SELECT user_id, nickname FROM campaign_entries[\s\S]{0,200}return json/);

// 갤러리 업로드: R2 없으면 차단, 매직 바이트 판정, 소유자 확인, 고아 정리.
assert.match(media, /gallery_upload_unavailable/);
assert.match(media, /sniffImage/);
assert.match(media, /cleanupOrphans/);
assert.match(media, /stripMetadata/);
assert.match(media, /public_token/);
assert.match(media, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.doesNotMatch(media, /file\.type/, 'do not trust client content type');
assert.match(mediaFile, /post_status === 'published'/);
assert.match(mediaFile, /nosniff/);
assert.match(posts, /owner_id = \? AND status = 'uploaded'/);
assert.doesNotMatch(posts, /body\.image/);

// 프로필 SSR: 개방 전 준비 중, 개인정보 미노출, 실제 집계.
assert.match(profile, /portalOpen\(env\)/);
assert.match(profile, /회원 기능 개방을 준비하고 있습니다/);
assert.doesNotMatch(profile, /select=[^']*email|consents\?|age_checks\?/i);
assert.match(profile, /COUNT\(\*\) FROM portal_posts/);
assert.match(migration, /campaign_draws/);
assert.match(migration, /winner_info/);
assert.match(migration, /portal_media/);
console.log('test_event_draw_media_profile ok');
