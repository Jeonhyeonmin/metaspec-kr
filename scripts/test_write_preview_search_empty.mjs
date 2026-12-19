import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync('src/styles/global.css', 'utf8');
assert.match(css, /\.write-preview h2\{[^}]*overflow-wrap:anywhere/, '긴 제목 미리보기 줄바꿈');
assert.match(css, /\.write-preview\{[^}]*min-width:0/, '미리보기 컨테이너 축소 허용');
const board = readFileSync('src/components/portal/BoardList.astro', 'utf8');
const catchBlock = board.slice(board.indexOf('} catch {'));
assert.match(catchBlock, /params\.get\('q'\) \? '검색 결과가 없습니다/, 'API 미연결 시에도 검색 문구 구분');
console.log('test_write_preview_search_empty ok');
