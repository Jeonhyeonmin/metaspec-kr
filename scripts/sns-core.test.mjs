import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContent, validateContent, canPublish } from '../functions/api/admin/_sns-core.js';
const article = { title: '신작 게임 사양 공개', description: '권장 사양과 가격을 정리했다.', url: 'https://metaspec-kr.pages.dev/blog/example/', tags: ['신작', 'PC게임'] };
test('X 콘텐츠는 280자 이내이고 기사 URL을 포함한다', () => {
  const c = buildContent('x', article);
  assert.ok(c.length <= 280); assert.ok(c.includes(article.url));
  assert.equal(validateContent('x', c, article.url).ok, true);
});
test('Instagram 콘텐츠는 2200자 이내이다', () => {
  const c = buildContent('instagram', article);
  assert.ok(c.length <= 2200); assert.equal(validateContent('instagram', c, article.url).ok, true);
});
test('승인 전 작업은 게시할 수 없다', () => {
  assert.equal(canPublish({ status: 'pending_approval' }, '2026-12-14T00:00:00Z').ok, false);
  assert.equal(canPublish({ status: 'rejected' }, '2026-12-14T00:00:00Z').ok, false);
});
test('승인·예약 도래·승인 후 실패 재시도만 게시 가능하다', () => {
  assert.equal(canPublish({ status: 'approved' }, '2026-12-14T00:00:00Z').ok, true);
  assert.equal(canPublish({ status: 'scheduled', scheduled_at: '2026-12-14T00:00:00Z' }, '2026-12-14T01:00:00Z').ok, true);
  assert.equal(canPublish({ status: 'scheduled', scheduled_at: '2026-12-15T00:00:00Z' }, '2026-12-14T01:00:00Z').ok, false);
  assert.equal(canPublish({ status: 'failed', approved_at: '2026-12-14' }, '2026-12-14T01:00:00Z').ok, true);
  assert.equal(canPublish({ status: 'failed' }, '2026-12-14T01:00:00Z').ok, false);
  assert.equal(canPublish({ status: 'published' }, '2026-12-14T01:00:00Z').ok, false);
});
test('품질검증은 URL 누락과 금지 표현을 잡는다', () => {
  const q = validateContent('x', '무조건 성공', article.url);
  assert.equal(q.ok, false); assert.ok(q.issues.includes('missing_article_url'));
});
