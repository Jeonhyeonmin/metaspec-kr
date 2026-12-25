import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { buildCardNews, cardDate, firstImageSource } from '../src/lib/cardnews.js';

// 확정 템플릿 요소가 빠지지 않았는지
const el = buildCardNews({ title: '제목', summary: '요약', pubDate: '2026-12-24T00:00:00Z', imageUrl: 'https://example.com/a.jpg', source: 'Steam' });
const flat = JSON.stringify(el);
for (const x of ['METASPEC NEWS', 'METASPEC', '2026.12.24', '이미지 출처: Steam', '#FF5500', '1080px', '1350px']) assert.ok(flat.includes(x), x);
assert.equal(cardDate('2026-12-24T15:00:00Z'), '2026.12.24');
assert.equal(firstImageSource('*이미지 출처: 조선비즈*'), '조선비즈');

// 실제 렌더링: 1080x1350 PNG가 나오는지
const font = await readFile('src/assets/fonts/Pretendard-Bold.otf');
const imgRes = await fetch('https://biz.chosun.com/resizer/v2/PWODFU7UGVEIJJLTG3RM2HIQ6E.jpg?auth=868dd4708dcc9b6cd353e10e5b085e360a753129a3c00e4723c7b7a84eb7e8de&width=1200&height=630&smart=true');
const imgBuf = Buffer.from(await imgRes.arrayBuffer());
const svg = await satori(buildCardNews({
  title: '아크 레이더스, 1,700만 장 팔고도 스팀 동접은 13% 수준으로 하락',
  summary: '1월 24만 명에서 최근 30일 평균 3.1만 명으로. 업데이트 반등도 한 달 만에 꺾였다.',
  pubDate: '2026-12-24T00:00:00Z',
  imageUrl: `data:image/jpeg;base64,${imgBuf.toString('base64')}`, 
  source: '조선비즈',
}), { width: 1080, height: 1350, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] });
const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng();
assert.equal(png.readUInt32BE(16), 1080);
assert.equal(png.readUInt32BE(20), 1350);
await import('node:fs').then(fs => fs.writeFileSync('/tmp/cardnews-test.png', png));

// 발행 훅과 옛 SNS 제거 확인
const publish = await readFile('functions/api/admin/publishing/_publish.ts', 'utf8');
assert.ok(publish.includes('enqueueXPost') && publish.includes('flushXQueue'));
const xpost = await readFile('functions/api/admin/publishing/_x-post.ts', 'utf8');
assert.ok(xpost.includes('api.x.com/2/media/upload/initialize') && xpost.includes('api.x.com/2/tweets'));
assert.ok(xpost.includes('config_missing:'));
assert.ok(xpost.includes('api.x.com/2/oauth2/token') && xpost.includes("grant_type: 'refresh_token'"));
assert.ok(xpost.includes('x_oauth_token') && xpost.includes('X_REFRESH_TOKEN') && xpost.includes('X_CLIENT_ID'));
for (const gone of ['src/pages/admin/sns.astro', 'functions/api/admin/sns.ts', 'functions/api/admin/_sns.ts']) {
  await assert.rejects(readFile(gone), gone);
}
console.log('test_x_cardnews ok');
