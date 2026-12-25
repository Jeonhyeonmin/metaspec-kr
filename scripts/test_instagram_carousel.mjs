import assert from 'node:assert/strict';
import { distinctImages, slideTexts, buildInstagramSlide } from '../src/lib/instagram-carousel.js';
import { buildInstagramCaption, distinctImageCount, instagramSlideUrl, instagramVideoUrl } from '../functions/api/admin/publishing/_instagram-post.ts';

// 배경 중복 금지: 같은 이미지의 크기 파라미터 차이는 중복이다.
const body = [
  '![a](https://cdn.example.com/a.jpg?w=800)',
  '![a2](https://cdn.example.com/a.jpg?w=1600)',
  '![b](https://cdn.example.com/b.1920x1080.jpg)',
  '![b2](https://cdn.example.com/b.600x338.jpg)',
  '<img src="https://cdn.example.com/c.png">',
  '![d](https://cdn.example.com/d.png)',
  '![e](https://cdn.example.com/e.png)',
  '![f](https://cdn.example.com/f.png)',
].join('\n');
assert.equal(distinctImages(body).length, 5);
assert.equal(distinctImageCount(body), 5);
assert.equal(new Set(distinctImages(body)).size, 5);

// 슬라이드 문구: 첫 장 제목, 이후 소제목+문장
const articleBody = `## 동접 하락\n\n${'스팀 동접이 크게 줄었습니다. '.repeat(4)}\n\n## 업데이트 반등\n\n${'업데이트 뒤 이용자가 다시 늘었습니다. '.repeat(4)}`;
const texts = slideTexts({ title: '제목 13% 하락', description: '요약', gameTitle: '게임', category: '게임 소식', body: articleBody }, 3);
assert.equal(texts[0].title, '제목 13% 하락');
assert.equal(texts[1].subtitle, '동접 하락');
assert.ok(texts.length >= 2);

// 레이아웃 고정: 제목 108px, 부제 42px, METASPEC은 첫 장에만
const first = JSON.stringify(buildInstagramSlide({ subtitle: '부제', title: '제목 13%', body: '', imageUrl: null, index: 0, total: 5 }));
const second = JSON.stringify(buildInstagramSlide({ subtitle: '부제', title: '제목', body: '본문', imageUrl: null, index: 1, total: 5, source: 'Steam' }));
assert.ok(first.includes('108px') && first.includes('42px') && first.includes('METASPEC'));
assert.ok(!second.includes('METASPEC'));
assert.ok(second.includes('2 / 5'));

// 캡션: 첫 줄 훅, 질문·저장·공유, 해시태그 5개 이하
const caption = buildInstagramCaption({
  title: '아크 레이더스 동접 13% 수준으로 하락',
  summary: '1,700만 장 팔렸습니다. 동접은 줄었습니다.',
  tags_json: JSON.stringify(['아크레이더스', '스팀', '동접']),
}, 'arc-raiders');
assert.ok(caption.startsWith('아크 레이더스'));
assert.ok(caption.includes('댓글') && caption.includes('저장') && caption.includes('공유'));
assert.equal((caption.match(/#/g) || []).length, 5);
assert.equal(instagramSlideUrl('arc-raiders', 1), 'https://metaspecdaily.com/sns/instagram/arc-raiders/1.png');

assert.equal(instagramVideoUrl('arc-raiders'), 'https://metaspecdaily.com/sns-video/arc-raiders.mp4');
import { readFile } from 'node:fs/promises';
const src = await readFile('functions/api/admin/publishing/_instagram-post.ts', 'utf8');
assert.ok(src.includes("media_type: 'VIDEO'") && src.includes('video_url: instagramVideoUrl(row.slug)'));
assert.ok(src.indexOf('children.push(videoChild)') < src.indexOf("media_type: 'CAROUSEL'"), '영상은 캐러셀 마지막 장');
console.log('instagram carousel tests passed');
