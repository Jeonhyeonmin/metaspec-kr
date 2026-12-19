import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const db = JSON.parse(read('src/data/games-db.json'));
const mobile = db.games.filter((g) => g.appStoreId);
assert.ok(mobile.length >= 100, `모바일 게임 100개 이상: ${mobile.length}`);
assert.ok(mobile.every((g) => g.storeUrl?.startsWith('https://apps.apple.com/')), '앱스토어 링크');
assert.ok(mobile.every((g) => g.platforms?.includes('iOS')), 'iOS 플랫폼');
assert.equal(new Set(db.games.map((g) => g.slug)).size, db.games.length, '슬러그 중복 없음');

const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
const find = (q) => db.games.filter((g) =>
  norm([g.name, g.nameKo ?? '', ...(g.aliases ?? [])].join(' ')).includes(norm(q))).map((g) => g.slug);
for (const [q, slug] of [
  ['리니지M', 'lineage-m'], ['Lineage M', 'lineage-m'],
  ['원신', 'genshin-impact'], ['Genshin Impact', 'genshin-impact'],
  ['블루 아카이브', 'blue-archive'], ['Blue Archive', 'blue-archive'],
  ['메이플 키우기', 'maplestory-idle-rpg'], ['MapleStory Idle', 'maplestory-idle-rpg'],
  ['운빨존많겜', 'lucky-defense'], ['Lucky Defense', 'lucky-defense'],
  ['배그모바일', 'pubg-mobile'], ['PUBG Mobile', 'pubg-mobile'],
  ['로블록스', 'roblox'], ['Roblox', 'roblox'],
]) assert.ok(find(q).includes(slug), `${q} -> ${slug}`);

const crawler = read('scripts/crawl_calendar.py');
assert.ok(crawler.includes('mobile_games') && crawler.includes('merge_mobile_games'), '매일 크롤링에 모바일 병합 연결');
assert.ok(read('scripts/mobile_games.py').includes('genre=6014'), '한국 앱스토어 게임 순위 수집');
assert.ok(read('src/pages/games/[slug].astro').includes('앱스토어 바로가기'), '허브 앱스토어 링크');
assert.ok(read('src/utils/games.ts').includes('mobileRanks'), '모바일 순위 정렬');
console.log(`mobile games ok: mobile=${mobile.length} total=${db.games.length}`);
