import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from '../functions/api/admin/publishing/_social-stop.js';

assert.equal(SNS_PUBLISHING_ENABLED, false, 'SNS 발행은 중단 상태여야 한다');
assert.ok(SNS_STOPPED_REASON.includes('sns_publishing_stopped'));

const read = (p) => readFile(p, 'utf8');
const publish = await read('functions/api/admin/publishing/_publish.ts');
assert.ok(publish.includes('if (!SNS_PUBLISHING_ENABLED)') && publish.includes('xQueued: false, instagramQueued: false'), '기사 발행 시 SNS 큐 등록을 하면 안 된다');

const ops = await read('functions/api/admin/operations/index.ts');
assert.ok(ops.includes('"social_status"') && ops.includes('stoppedSocialResult'), '관리자 상태와 중단 응답이 있어야 한다');
assert.ok(!ops.includes('"social_enqueue_latest", "x_flush", "instagram_flush"'), '수집 크론 후속 실행에 SNS가 남아 있으면 안 된다');
assert.ok(ops.includes('cancelBufferOnce') && ops.includes('social_stop_state'), 'Buffer 예약 취소가 1회 기록돼야 한다');
assert.ok(!ops.includes('dispatch_update_content_test') && !ops.includes('test-2026-12-30-sns-stop'), '1회 테스트 실행 창이 남아 있으면 안 된다');
assert.ok(ops.includes('hasOpsAccess(context)') && ops.includes('관리자 또는 운영 크론 인증이 필요합니다'), 'social_status는 인증을 요구해야 한다');
assert.ok(ops.includes('if (!detail) return base'), '인증 없는 중단 응답은 큐 상세를 숨겨야 한다');

const ig = await read('functions/api/admin/publishing/_instagram-post.ts');
assert.ok(ig.includes("if (!SNS_PUBLISHING_ENABLED) return false"), '인스타그램 큐 등록이 막혀야 한다');
assert.ok(ig.includes("waitReason: 'SNS 발행 중단(사용자 지시)'"), '인스타그램 flush는 중단 사유를 보여야 한다');

const buffer = await read('functions/api/admin/publishing/_buffer-post.ts');
assert.ok(buffer.includes('BUFFER_X_AUTOMATION_ENABLED = false'), 'X Buffer 자동화는 꺼져 있어야 한다');
assert.ok(buffer.includes('cancelScheduledBufferPosts') && buffer.includes('deletePost'), 'Buffer 기존 예약 취소 경로가 있어야 한다');
assert.ok(buffer.includes("status='cancelled'"), '취소한 큐 행은 삭제하지 않고 cancelled로 남겨야 한다');

const x = await read('functions/api/admin/publishing/_x-post.ts');
assert.ok(x.includes('if (!SNS_PUBLISHING_ENABLED)'), 'X 직접 게시 flush가 막혀야 한다');

const video = await read('functions/api/admin/publishing/_video-dispatch.ts');
assert.ok(video.includes('video_dispatch:disabled:sns_publishing_stopped'), 'SNS 영상 dispatch가 막혀야 한다');

const broadcast = await read('functions/api/admin/broadcast-webhooks.ts');
assert.ok(broadcast.includes('sns_publishing_stopped') && broadcast.includes('sent: 0'), 'Discord 웹훅 발송이 막혀야 한다');

const layout = await read('src/layouts/AdminLayout.astro');
assert.ok(layout.includes('SNS 발행 중단(사용자 지시)'), '관리자 화면에 중단 상태가 보여야 한다');
assert.ok(!layout.includes('action: "social_backfill"'), '관리자 접속이 백필을 실행하면 안 된다');

for (const p of ['src/pages/sns/[...slug].png.ts', 'src/pages/sns/instagram/[slug]/[index].png.ts']) {
  const route = await read(p);
  assert.ok(route.includes('SNS_PUBLISHING_ENABLED = false') && route.includes('return []'), `${p} 카드뉴스 생성이 막혀야 한다`);
}
const enqueue = await read('scripts/enqueue_social.py');
assert.ok(enqueue.includes('sns_publishing_stopped'), '자동 발행 SNS 큐 스크립트가 막혀야 한다');

console.log('test_sns_stopped ok');
