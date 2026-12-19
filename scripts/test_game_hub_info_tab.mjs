// 게임 허브 정보 탭 회귀 검사.
// 정보 탭이 존재하지 않는 #hub-info 앵커를 가리켜 눌러도 허브 홈으로만
// 돌아오던 문제를 막는다. 탭은 전용 정보 페이지를 가리켜야 한다.
import { existsSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const tabs = readFileSync(new URL('../src/components/portal/GameTabs.astro', import.meta.url), 'utf8');
assert(!tabs.includes('#hub-info'), '정보 탭이 사라진 #hub-info 앵커를 가리키면 안 됩니다');
assert(tabs.includes('`/games/${slug}/info/`'), '정보 탭은 전용 정보 페이지를 가리켜야 합니다');

const infoPath = new URL('../src/pages/games/[slug]/info.astro', import.meta.url);
assert(existsSync(infoPath), '게임 허브 정보 페이지가 없습니다');
const info = readFileSync(infoPath, 'utf8');
assert(info.includes('active="info"'), '정보 페이지에서 정보 탭이 활성 상태여야 합니다');
assert(info.includes('getStaticPaths'), '정보 페이지는 게임마다 정적 생성돼야 합니다');

const header = readFileSync(new URL('../src/components/portal/GameHubHeader.astro', import.meta.url), 'utf8');
assert(header.includes("'info'"), '허브 헤더가 info 탭 상태를 받아야 합니다');

const config = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
assert(config.includes('(board|gallery|news|info)'), '정보 페이지는 사이트맵에서 제외돼야 합니다');

console.log('test_game_hub_info_tab 통과');
