import assert from 'node:assert';
import fs from 'node:fs';
// 홈 리뷰 카드: flex 행에서 이미지 w-full + shrink-0이면 텍스트 열이
// 화면 밖으로 밀려 모바일 가로 넘침이 생긴다. 모든 variant가 고정 폭이어야 한다.
const card = fs.readFileSync('src/components/editorial/ArticleCard.astro', 'utf8');
assert(!card.includes("'w-full'"), 'ArticleCard flex 이미지 폭에 w-full 금지');
for (const v of ['compact', 'review']) assert(card.includes(`variant === '${v}'`), v);
console.log('home mobile overflow ok');
