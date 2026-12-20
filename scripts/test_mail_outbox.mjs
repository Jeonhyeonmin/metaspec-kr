import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  enqueueMail, flushMailOutbox, mailConfigured, mailOutboxCounts, renderMail,
} from '../functions/api/_mail.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 비활성 기본값: 설정이 하나라도 없으면 열리지 않는다.
assert.equal(mailConfigured({}), false);
assert.equal(mailConfigured({ MAIL_ENABLED: '1' }), false);
assert.equal(mailConfigured({
  MAIL_ENABLED: '1', MAIL_API_URL: 'http://example.com/send',
  MAIL_API_KEY: 'k', MAIL_FROM: '메타스펙 <no-reply@metaspecdaily.com>',
}), false, 'http endpoint must be rejected');
const env = {
  MAIL_ENABLED: '1',
  MAIL_API_URL: 'https://mail.example.com/send',
  MAIL_API_KEY: 'test-key',
  MAIL_FROM: '메타스펙 <no-reply@metaspecdaily.com>',
};
assert.equal(mailConfigured(env), true);

// 템플릿: 사용자 입력 이스케이프, 헤더 주입 제거, https 아닌 링크 교체.
const rendered = renderMail('winner', {
  nickname: '<script>alert(1)</script>',
  campaignTitle: '게임\r\nBcc: victim@example.com',
  deadline: '2026-12-27',
  actionUrl: 'javascript:alert(1)',
});
assert.doesNotMatch(rendered.html, /<script>/);
assert.doesNotMatch(rendered.subject, /[\r\n]/);
assert.doesNotMatch(rendered.html, /javascript:/);
assert.match(rendered.text, /당첨/);
for (const kind of ['winner', 'reserve_promoted', 'data_export']) {
  const mail = renderMail(kind, { campaignTitle: '테스트 게임', actionUrl: 'https://metaspecdaily.com/events/' });
  assert.ok(mail.subject.startsWith('[메타스펙]'), kind);
  assert.match(mail.html, /metaspecdaily\.com/);
}

// D1 shim (node:sqlite)
const db = new DatabaseSync(':memory:');
const prepare = (sql) => ({
  bind(...args) { this.args = args; return this; },
  async run() {
    const result = db.prepare(sql).run(...(this.args ?? []));
    return { meta: { changes: Number(result.changes) } };
  },
  async all() { return { results: db.prepare(sql).all(...(this.args ?? [])) }; },
  async first() { return db.prepare(sql).get(...(this.args ?? [])) ?? null; },
});
env.DB = {
  prepare,
  async batch(statements) {
    const out = [];
    for (const statement of statements) out.push(await statement.run());
    return out;
  },
};

// 비활성이면 큐에 쌓지 않는다.
assert.equal(await enqueueMail({ DB: env.DB }, 'k1', 'winner', 'a@example.com', rendered), false);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='mail_outbox'").get().n, 0);

// 적재와 중복 방지
assert.equal(await enqueueMail(env, 'draw:1:winner:1:winner', 'winner', 'a@example.com', rendered), true);
assert.equal(await enqueueMail(env, 'draw:1:winner:1:winner', 'winner', 'a@example.com', rendered), false,
  'duplicate enqueue must report not inserted');
assert.equal((await mailOutboxCounts(env)).pending, 1);
assert.equal(await enqueueMail(env, 'bad', 'winner', 'not-an-email', rendered), false);

// 발송 성공: 본문 파기, 상태 전이
const sentBodies = [];
globalThis.fetch = async (url, init) => {
  sentBodies.push(JSON.parse(init.body));
  assert.equal(init.headers.authorization, 'Bearer test-key');
  return new Response('{}', { status: 200 });
};
let flushed = await flushMailOutbox(env);
assert.deepEqual(
  { configured: flushed.configured, sent: flushed.sent, failed: flushed.failed, pending: flushed.pending },
  { configured: true, sent: 1, failed: 0, pending: 0 },
);
assert.equal(sentBodies[0].to, 'a@example.com');
const sentRow = db.prepare('SELECT status, recipient, subject, text_body, html_body FROM mail_outbox').get();
assert.equal(sentRow.status, 'sent');
assert.equal(sentRow.recipient, '');
assert.equal(sentRow.subject, '');
assert.equal(sentRow.text_body, '');
assert.equal(sentRow.html_body, '');

// 발송 실패: pending으로 돌아가고 오류 코드만 남는다(응답 본문 기록 금지)
await enqueueMail(env, 'draw:2:winner:2:winner', 'winner', 'b@example.com', rendered);
globalThis.fetch = async () => new Response('recipient b@example.com rejected', { status: 500 });
flushed = await flushMailOutbox(env);
assert.equal(flushed.failed, 1);
const failedRow = db.prepare("SELECT status, attempts, last_error FROM mail_outbox WHERE dedupe_key='draw:2:winner:2:winner'").get();
assert.equal(failedRow.status, 'pending');
assert.equal(failedRow.attempts, 1);
assert.equal(failedRow.last_error, 'provider_http_500');

// 취소: 상태가 바뀐 안내의 대기 메일을 지운다
const { cancelQueuedMail } = await import('../functions/api/_mail.ts');
await enqueueMail(env, 'draw:3:winner:3:winner', 'winner', 'c@example.com', rendered, 'user-3');
await cancelQueuedMail(env, { dedupePrefix: 'draw:3:' });
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mail_outbox WHERE dedupe_key LIKE 'draw:3:%'").get().n, 0);
await enqueueMail(env, 'data-export:user-4:1', 'data_export', 'd@example.com', rendered, 'user-4');
await cancelQueuedMail(env, { userId: 'user-4' });
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM mail_outbox WHERE user_id='user-4'").get().n, 0);

// 연결 지점과 템플릿 파일
const adminPortal = read('functions/api/admin/portal.ts');
assert.match(adminPortal, /queueWinnerMail/);
assert.match(adminPortal, /mail_flush/);
assert.match(adminPortal, /mailConfigured\(env\)/);
const privacy = read('functions/api/portal/privacy.ts');
assert.match(privacy, /enqueueMail\([\s\S]*'data_export'/);
assert.match(read('docs/email/supabase-confirm-signup.html'), /\{\{ \.ConfirmationURL \}\}/);
assert.match(read('docs/email/supabase-reset-password.html'), /\{\{ \.ConfirmationURL \}\}/);
assert.match(read('migrations/0015_mail_outbox.sql'), /mail_outbox/);
assert.match(read('src/pages/admin/community.astro'), /거래성 메일 큐/);

console.log('mail outbox ok');
