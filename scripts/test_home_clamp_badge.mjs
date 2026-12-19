import assert from 'node:assert'; import { readFileSync } from 'node:fs';
// block/md:block은 line-clamp의 display:-webkit-box를 덮어 말줄임이 사라지고
// 대표 기사 오버레이가 컨테이너 밖으로 넘쳐 배지·제목이 잘린다.
for (const f of ['src/components/editorial/LeadStory.astro', 'src/pages/index.astro', 'src/pages/weekly.astro']) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/class="([^"]*line-clamp[^"]*)"/g)) {
    assert(!/(^|\s)(sm:|md:|lg:)?block(\s|$)/.test(m[1]), `${f}: line-clamp와 block 동시 사용 금지 - ${m[1]}`);
  }
}
const lead = readFileSync('src/components/editorial/LeadStory.astro', 'utf8');
assert(lead.includes('aspect-video w-full object-cover') && lead.includes('text-balance'), '모바일 대표 기사 비율과 균형 줄바꿈');
assert(lead.includes('inline-flex items-center bg-accent') && lead.includes('inline-flex items-center bg-white'), '배지 높이·여백 통일');
console.log('home clamp badge ok');
