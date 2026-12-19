import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(p, 'utf8');
// 빈 상태 글쓰기 버튼이 헤더/FAB와 중복되지 않는다
for (const p of ['src/components/portal/BoardList.astro', 'src/components/portal/GalleryGrid.astro']) {
  assert.ok(!read(p).includes('btn-secondary'), p);
}
// 게임 수는 한 곳에서만, 전체/검색 결과를 구분해 표시한다
const games = read('src/pages/games/index.astro');
assert.equal((games.match(/게임 \{hubs\.length\}개/g) ?? []).length, 1);
assert.ok(games.includes('전체 게임 {hubs.length}개'));
assert.ok(games.includes('검색 결과 ${matched}개'));
// 준비 중 회원 화면은 입력란과 버튼이 함께 비활성화된다
for (const [p, ids] of [['src/pages/login.astro', ['login-email', 'login-password']], ['src/pages/signup.astro', ['signup-email', 'signup-nickname', 'signup-password']]]) {
  const t = read(p);
  for (const id of ids) assert.match(t, new RegExp(`id="${id}"[^>]*disabled`), `${p} ${id}`);
}
console.log('portal phase4 ui fix ok');
