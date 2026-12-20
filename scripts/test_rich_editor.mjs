import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  editableRichHtml, parseVideoUrl, renderStoredBody, richBodyPlainText, sanitizeRichHtml, storedRichBody,
} from '../functions/api/portal/_rich.ts';

const dirty = sanitizeRichHtml(`
  <p onclick="alert(1)" style="font-size:20px;color:#ff5500;background-color:rgb(255,243,191);text-align:center;position:fixed">
    <strong>굵게</strong> <em>기울임</em> <u>밑줄</u> <s>취소선</s>
    <script>alert(1)</script><svg onload="alert(1)"></svg>
    <a href="javascript:alert(1)">위험한 링크</a>
    <a href="https://example.com/path" onclick="alert(1)">안전한 링크</a>
  </p>
  <ul><li>목록</li></ul><blockquote>인용</blockquote>
  <img src="https://evil.example/x.png" onerror="alert(1)">
  <img src="/api/portal/media/123e4567-e89b-12d3-a456-426614174000" data-media-id="7" alt="사진" onerror="alert(1)">
  <div data-video-provider="youtube" data-video-id="abcDEF12345"><iframe src="https://evil.example"></iframe></div>
  <iframe src="https://www.youtube.com/embed/abcDEF12345"></iframe>
`);
assert.match(dirty.html, /font-size:20px/);
assert.match(dirty.html, /color:#ff5500/);
assert.match(dirty.html, /background-color:rgb\(255, 243, 191\)/);
assert.match(dirty.html, /text-align:center/);
assert.match(dirty.html, /<strong>굵게<\/strong>/);
assert.match(dirty.html, /<u>밑줄<\/u>/);
assert.match(dirty.html, /<s>취소선<\/s>/);
assert.match(dirty.html, /youtube-nocookie\.com\/embed\/abcDEF12345/);
assert.deepEqual(dirty.mediaTokens, ['123e4567-e89b-12d3-a456-426614174000']);
assert.doesNotMatch(dirty.html, /onclick|onerror|javascript:|<script|<svg|evil\.example|position:fixed/);
assert.match(dirty.text, /굵게/);

assert.deepEqual(parseVideoUrl('https://youtu.be/abcDEF12345?t=3'), { provider: 'youtube', id: 'abcDEF12345' });
assert.deepEqual(parseVideoUrl('https://vimeo.com/123456789'), { provider: 'vimeo', id: '123456789' });
assert.equal(parseVideoUrl('http://youtu.be/abcDEF12345'), null);
assert.equal(parseVideoUrl('https://evil.example/watch?v=abcDEF12345'), null);

const stored = storedRichBody('<p><span style="font-size:24px">제목처럼</span></p>');
assert.match(renderStoredBody(stored.stored), /font-size:24px/);
assert.equal(richBodyPlainText(stored.stored), '제목처럼');
assert.match(renderStoredBody('기존 **글**\n둘째 줄'), /<strong>글<\/strong><br>둘째 줄/);
assert.equal(editableRichHtml('첫 문단\n\n둘째 문단'), '<p>첫 문단</p><p>둘째 문단</p>');

const write = await readFile(new URL('../src/pages/community/write.astro', import.meta.url), 'utf8');
for (const label of ['글자 크기', '굵게', '기울임', '밑줄', '취소선', '글자 색상', '배경 색상',
  '왼쪽 정렬', '가운데 정렬', '오른쪽 정렬', '글머리 목록', '번호 목록', '인용', '링크 넣기',
  '사진 넣기', '동영상 넣기', 'contenteditable="true"']) {
  assert.ok(write.includes(label), `write editor missing ${label}`);
}
const detail = await readFile(new URL('../functions/community/posts/[id].ts', import.meta.url), 'utf8');
assert.ok(detail.includes('/community/write/?edit=${id}'), 'edit goes to the new write editor');
assert.ok(write.includes("params.get('edit')"), 'write editor loads the post being edited');
assert.ok(detail.includes('renderStoredBody'));
const create = await readFile(new URL('../functions/api/portal/posts.ts', import.meta.url), 'utf8');
assert.ok(create.includes('storedRichBody(body.body)'));
assert.ok(create.includes('rich.mediaTokens.some'));
const edit = await readFile(new URL('../functions/api/portal/posts/[id].ts', import.meta.url), 'utf8');
assert.ok(edit.includes('storedRichBody(body.body)'));
assert.ok(edit.includes('byToken.has(token)'), 'edit only allows attached or newly uploaded media');

const styled = sanitizeRichHtml('<p style="font-family:Georgia,\'Noto Serif KR\',\'Apple SD Gothic Neo\',serif;line-height:1.8;letter-spacing:0.02em">명조</p><h4>소제목</h4><pre><code>const a = 1;</code></pre><table><tr><th>항목</th><td onclick="x()">값</td></tr></table><p style="font-family:evil;line-height:99">차단</p>');
assert.match(styled.html, /font-family:Georgia/);
assert.match(styled.html, /line-height:1\.8/);
assert.match(styled.html, /letter-spacing:0\.02em/);
assert.match(styled.html, /<h4>소제목<\/h4>/);
assert.match(styled.html, /<pre><code>const a = 1;<\/code><\/pre>/);
assert.match(styled.html, /<table><tr><th>항목<\/th><td>값<\/td><\/tr><\/table>/);
assert.doesNotMatch(styled.html, /evil|line-height:99|onclick/);
for (const label of ['게임 검색', '저장한 글', '실행 취소', '다시 실행', 'draft-count', 'game-search-close', '사진은 최대 20장', '표 넣기', '코드 넣기', '체크 목록', '글꼴', '줄 간격', '자간', '들여쓰기', 'ms-write-drafts-v1']) {
  assert.ok(write.includes(label), `write editor missing ${label}`);
}

assert.ok(!write.includes('다시 하기'), 'awkward redo label remains');
assert.ok(create.includes('mediaIds.length > 20'), 'create post photo limit is not 20');
assert.ok(edit.includes('> 20'), 'edit post photo limit is not 20');

console.log('rich editor ok');
