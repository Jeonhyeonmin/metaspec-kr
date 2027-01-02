import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { INSTAGRAM_PUBLISHING_ENABLED, SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from '../functions/api/admin/publishing/_social-stop.js';

/* 2027-01-03 사용자 지시: 인스타그램만 재개, X와 Buffer와 Discord는 중단 유지 */
assert.equal(INSTAGRAM_PUBLISHING_ENABLED, true, '인스타그램 발행은 재개 상태여야 한다');
assert.equal(SNS_PUBLISHING_ENABLED, false, 'X·Buffer·Discord 발행은 중단 상태여야 한다');
assert.ok(SNS_STOPPED_REASON.includes('sns_publishing_stopped'));

const read = (p) => readFile(p, 'utf8');
const publish = await read('functions/api/admin/publishing/_publish.ts');
assert.ok(publish.includes('INSTAGRAM_PUBLISHING_ENABLED') && publish.includes('xQueued: false'), '기사 발행 시 인스타그램만 큐에 넣어야 한다');
assert.ok(!publish.includes('enqueueBufferPost'), '기사 발행 시 Buffer 큐 등록을 하면 안 된다');

const ops = await read('functions/api/admin/operations/index.ts');
assert.ok(ops.includes('"social_status"') && ops.includes('instagram_enabled_x_stopped'), '관리자 상태가 인스타그램 재개와 X 중단을 나눠 보여야 한다');
assert.ok(ops.includes('["x_flush"]'), 'x_flush는 중단 응답이어야 한다');
assert.ok(!ops.includes('enqueueBufferPost(db'), '백필과 큐 등록에서 Buffer에 새로 넣으면 안 된다');
assert.ok(ops.includes('cancelBufferOnce') && ops.includes('social_stop_state'), 'Buffer 예약 취소 기록이 보존돼야 한다');
assert.ok(!ops.includes('dispatch_update_content_test'), '1회 테스트 실행 창이 남아 있으면 안 된다');

const ig = await read('functions/api/admin/publishing/_instagram-post.ts');
assert.ok(ig.includes("if (!INSTAGRAM_PUBLISHING_ENABLED) return false"), '인스타그램 큐 등록 게이트가 있어야 한다');
assert.ok(ig.includes('instagram_global_cooldown'), '스팸·한도 차단 시 계정 전체 쿨다운이 있어야 한다');
assert.ok(ig.includes('2207051'), '차단 코드 판정이 있어야 한다');

const buffer = await read('functions/api/admin/publishing/_buffer-post.ts');
assert.ok(buffer.includes('BUFFER_X_AUTOMATION_ENABLED = false'), 'X Buffer 자동화는 꺼져 있어야 한다');

const x = await read('functions/api/admin/publishing/_x-post.ts');
assert.ok(x.includes('if (!SNS_PUBLISHING_ENABLED)'), 'X 직접 게시 flush가 막혀야 한다');

const video = await read('functions/api/admin/publishing/_video-dispatch.ts');
assert.ok(video.includes('INSTAGRAM_PUBLISHING_ENABLED'), '인스타그램 영상 dispatch가 열려야 한다');

const broadcast = await read('functions/api/admin/broadcast-webhooks.ts');
assert.ok(broadcast.includes('sns_publishing_stopped') && broadcast.includes('sent: 0'), 'Discord 웹훅 발송이 막혀야 한다');

const layout = await read('src/layouts/AdminLayout.astro');
assert.ok(layout.includes('인스타그램 발행 활성, X 중단 유지'), '관리자 화면에 재개 범위가 보여야 한다');
assert.ok(layout.includes('action: "social_backfill"'), '관리자 접속이 인스타그램 백필과 게시 시도를 돌려야 한다');

const xRoute = await read('src/pages/sns/[...slug].png.ts');
assert.ok(xRoute.includes('SNS_PUBLISHING_ENABLED = false') && xRoute.includes('return []'), 'X 카드뉴스 생성은 막혀야 한다');
const igRoute = await read('src/pages/sns/instagram/[slug]/[index].png.ts');
assert.ok(!igRoute.includes('SNS_PUBLISHING_ENABLED = false'), '인스타그램 캐러셀 슬라이드 생성이 열려야 한다');

console.log('test_sns_stopped ok (instagram enabled, x stopped)');
