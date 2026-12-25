import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { buildScenes, extractNumbers, narrationText } from '../src/lib/x-video.js';

const scenes = buildScenes({
  title: '아크 레이더스, 1,700만 장 팔고도 동접 13%',
  summary: '동접이 241,197명에서 21,256명으로 줄었다. 업데이트 반등도 꺾였다.',
  metrics: [{ label: '동접', value: '241,197명' }],
  gameTitle: 'ARC Raiders',
});
assert.equal(scenes.length, 4);
assert.ok(scenes[1].headline.includes('241,197명'));
assert.ok(scenes[3].headline.includes('A.') && scenes[3].headline.includes('B.'));
assert.deepEqual(extractNumbers('판매 1,700만 장, 동접 13%'), ['1,700만 장', '13%']);
assert.ok(narrationText({ title: '제목', summary: '요약이다.' }).includes('답글'));

const xpost = await readFile('functions/api/admin/publishing/_x-post.ts', 'utf8');
for (const s of [
  'sns-video/', 'media/upload/initialize', '/append', '/finalize', 'command=STATUS',
  'media/metadata', 'alt_text', 'in_reply_to_tweet_id', '/likes', 'video_not_ready',
  'A. 진짜 변화다', '북마크',
]) assert.ok(xpost.includes(s), s);
assert.ok(!xpost.includes('buildXText(row.title, row.slug)'), '링크는 본문이 아닌 셀프 댓글');

const gen = await readFile('scripts/generate_x_video.mjs', 'utf8');
for (const s of ['edge_tts', 'ko-KR-InJoonNeural', 'synthBgmWav', 'ffmpeg', 'libx264', 'aac']) {
  assert.ok(gen.includes(s), s);
}
const wf = await readFile('.github/workflows/x-video.yml', 'utf8');
assert.ok(wf.includes('src/content/posts/*.md') && wf.includes('generate_x_video.mjs'));
console.log('test_x_video ok');
