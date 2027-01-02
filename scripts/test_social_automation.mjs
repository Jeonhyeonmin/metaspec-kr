import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { reelsSentences, normalizeVoiceText } from './generate_reels_video.mjs';
import { backgroundRiskScore, distinctImages } from '../src/lib/instagram-carousel.js';

const ig = await readFile('functions/api/admin/publishing/_instagram-post.ts', 'utf8');
assert.ok(ig.includes("const DEFAULT_USER_ID = '17841447057684785'"), '인스타그램 기본 ID는 공식 계정 내부 ID여야 한다');
assert.ok(!ig.includes('47158280589'), '옛 잘못된 ID가 남아 있으면 안 된다');
assert.ok(ig.includes("media_type: 'REELS'") && ig.includes("share_to_feed: 'false'"), '릴스는 REELS로 게시하고 메인 그리드에서 빼야 한다');
assert.ok(ig.includes('reels_status') && ig.includes('flushReels'), '릴스 게시 상태가 큐에 남아야 한다');
assert.ok(ig.includes("like_status='unsupported_api'"), '하트 API 불가 로그가 남아야 한다');
assert.ok(!ig.includes('72 * 3600'), '영상 대기로 72시간 막으면 안 된다');

const x = await readFile('functions/api/admin/publishing/_x-post.ts', 'utf8');
assert.ok(!x.includes('72 * 3600'), 'X도 영상 대기로 72시간 막으면 안 된다');

const gen = await readFile('scripts/generate_x_video.mjs', 'utf8');
assert.ok(gen.includes('maxBuffer: 64 * 1024 * 1024'), 'ffmpeg 출력 버퍼 초과로 죽으면 안 된다');
assert.ok(gen.includes('generateReelsVideo'), 'X 영상 실행에서 릴스 영상도 만들어야 한다');

const ops = await readFile('functions/api/admin/operations/index.ts', 'utf8');
assert.ok(ops.includes('social_enqueue_latest') && ops.includes('backfillSocialQueue'), '운영 크론은 SNS 큐 백필을 해야 한다');
assert.ok(!ops.includes('7 * 3600'), '백필에 나이 제한이 있으면 안 된다');
assert.ok(ops.includes('WHERE slug = ? OR title = ?'), '백필은 슬러그·제목으로 중복 등록을 막아야 한다');
assert.ok(ops.includes('backfillAndFlushSocial') && ops.includes('[social-backfill]'), '백필 결과가 관리자 응답과 로그에 남아야 한다');

const sentences = reelsSentences({
  title: '테스트 기사 제목입니다',
  description: '첫 번째 설명 문장입니다. 두 번째 설명 문장입니다.',
  body: '본문 첫 문단 문장입니다. 본문 두 번째 문장입니다.\n\n다음 문단 문장입니다.',
});
assert.equal(sentences.length, 7, '릴스 v7은 7장면이어야 한다');
assert.ok(sentences[sentences.length - 1].includes('댓글'), '마지막 장면은 댓글 유도여야 한다');


const reels = await readFile('scripts/generate_reels_video.mjs', 'utf8');
assert.ok(reels.includes('REELS_TEMPLATE_V9') && reels.includes("rate=-8%") && reels.includes('atempo=1.12') && reels.includes('ko-KR-HyunsuMultilingualNeural') && reels.includes('sidechaincompress'), '릴스 v9 음성 속도·이름·BGM 덕킹이 코드에 있어야 한다');
assert.equal(normalizeVoiceText('긍정률 66%입니다.'), '긍정률 66퍼센트입니다.');
assert.ok(reels.includes('rankBackgroundsByTextZone') && reels.includes('edgedetect'), '릴스 배경 검수 자동화가 있어야 한다');
assert.ok(backgroundRiskScore('https://x/hud-menu.png') > backgroundRiskScore('https://x/keyart.png'), 'UI 배경은 키아트보다 위험도가 높아야 한다');
assert.equal(distinctImages('![카드 선택 화면](https://x/card.png)\n![풍경](https://x/scene.png)', 'https://x/cover.png')[1], 'https://x/scene.png');
assert.ok(reels.includes('진행 바') && !reels.includes('${index + 1} / ${total}'), '릴스 v7은 페이지 번호 대신 진행 바를 써야 한다');
assert.ok(ops.includes('ensureArticleVideo(context.env, slug)'), '발행 직후 영상 제작을 깨워야 한다');
const publish = await readFile('functions/api/admin/publishing/_publish.ts', 'utf8');
assert.ok(publish.includes('ensureArticleVideo(env, slug)'), '관리자 발행도 영상 제작을 깨워야 한다');
const dispatch = await readFile('functions/api/admin/publishing/_video-dispatch.ts', 'utf8');
assert.ok(dispatch.includes('-reels.mp4') && dispatch.includes('carousel?.ok && reels?.ok'), '캐러셀·릴스 영상이 모두 있을 때만 준비 완료여야 한다');
assert.ok(ig.includes('instagram_rate_limit') && ig.includes('next_attempt_at'), '스팸·한도 차단 시 쿨다운 뒤 재시도해야 한다');
assert.ok(ig.includes('globalCooldownUntil') && ig.includes('instagram_global_cooldown'), '차단 중에는 계정 전체 쿨다운으로 API 호출을 멈춰야 한다');

console.log('test_social_automation ok');

// 슬라이드 없는 오래된 대기 건이 앞을 막으면 안 된다.
assert.ok(ig.includes('carouselReady') && ig.includes('skipped: true'), '준비 안 된 건은 건너뛰고 준비된 다음 건을 시도해야 한다');
assert.ok(ig.includes('slug ? 1 : 25'), 'flush는 준비된 건을 찾을 만큼 큐를 훑어야 한다');
assert.ok(!ig.includes('attempts < 200'), '준비 확인만으로 attempts가 쌓여 영구 제외되면 안 된다');
const layout = await readFile('src/layouts/AdminLayout.astro', 'utf8');
assert.ok(layout.includes('!x.skipped'), '관리자 화면은 건너뛴 건이 아니라 실제 시도 결과를 보여줘야 한다');
console.log('instagram skip-not-ready ok');
