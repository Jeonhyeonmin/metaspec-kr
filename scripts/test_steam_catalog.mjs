import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 카탈로그 테이블·검색 API·SSR 허브(noindex)가 있다
assert.match(read('migrations/0008_steam_catalog.sql'), /CREATE TABLE IF NOT EXISTS steam_catalog/);
assert.match(read('functions/api/games/search.ts'), /FROM steam_catalog/);
const hub = read('functions/games/[slug]/index.ts');
assert.match(hub, /noindex,follow/);
assert.match(hub, /l=koreana/);
// 사이트맵은 기사 있는 게임 허브만 올린다
assert.match(read('astro.config.mjs'), /articleGameSlugs/);
// 소개문: 한국어만 화면에 나가고, 영어 원문은 번역 대기 필드에만 있다
const db = JSON.parse(read('src/data/games-db.json'));
const englishShown = db.games.filter((g) => g.description && !/[가-힣]/.test(g.description));
assert.equal(englishShown.length, 0, `영어 소개 노출 ${englishShown.length}개`);
assert.ok(db.games.some((g) => g.descriptionEn), '번역 대기 소개가 있어야 한다');
assert.match(read('src/pages/games/[slug].astro'), /\[가-힣\][\s\S]{0,40}hub\.seed\.description|\[가-힣\]\/\.test\(hub\.seed\.description\)/);
assert.match(read('scripts/crawl_calendar.py'), /translate_descriptions/);
assert.match(read('scripts/sync_steam_catalog.py'), /STEAM_API_KEY/);
console.log('steam catalog ok');
