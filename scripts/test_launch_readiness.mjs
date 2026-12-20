import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launchReadiness } from '../functions/api/_readiness.ts';

const tables = [
  'auth_rate_limits', 'portal_posts', 'portal_comments', 'portal_reactions',
  'portal_reports', 'campaigns', 'campaign_entries', 'portal_admin_actions',
  'campaign_draws', 'campaign_winners', 'winner_info', 'portal_media',
  'member_interest_games', 'member_notifications', 'admin_login_limits',
  'admin_totp_used', 'privacy_requests', 'member_privacy_controls', 'mail_outbox',
];

function fakeDb() {
  return {
    prepare(sql) {
      return {
        async all() {
          if (sql.includes('sqlite_master')) return { results: tables.map((name) => ({ name })) };
          return { results: [] };
        },
        async first() { return { total: 0 }; },
      };
    },
  };
}

const secret = 'aB3!xY9#qW7$eR5%tZ2&uI8*oP4(sD6)fG';
const fullEnv = {
  DB: fakeDb(),
  EDITORIAL_DB: {},
  MEDIA: { put() {}, get() {} },
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-secret-value',
  SUPABASE_SERVICE_ROLE_KEY: 'service-secret-value',
  TURNSTILE_SECRET_KEY: 'turnstile-secret-value',
  AUTH_SIGNUP_PROOF_SECRET: secret,
  AUTH_RATE_LIMIT_SECRET: 'mN8@bV6#cX4$zL2!kJ9&hG7*fD5(sA3)wQ',
  WINNER_INFO_KEY: Buffer.from(Array.from({ length: 32 }, (_, i) => i * 7 % 256)).toString('base64'),
  ADMIN_PASSWORD: 'admin-password-value',
  ADMIN_SESSION_SECRET: 'pO9(iU7*yT5&rE3%wQ1!aS4#dF6$gH8@jK',
  ADMIN_TOTP_SECRET: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  OPS_CRON_SECRET: 'zX2@cV4#bN6$mK8!lP0&oI9*uY7(tR5)eW',
  MAIL_ENABLED: '1',
  MAIL_API_URL: 'https://mail.example.com/send',
  MAIL_API_KEY: 'mail-secret-value',
  MAIL_FROM: '메타스펙 <no-reply@metaspecdaily.com>',
};

// 설정이 모두 있어도 개방 플래그가 꺼져 있으면 회원 기능은 열리지 않고,
// 수동 확인 항목이 남았다고 표시해야 한다.
const ready = await launchReadiness(fullEnv);
assert.equal(ready.configReady, true);
assert.equal(ready.memberOpen, false);
assert.equal(ready.state, 'config_ready_manual_checks');
assert.equal(ready.percent, 100);
assert.ok(ready.manualChecks.length >= 5);
assert.equal(ready.checks.find((item) => item.id === 'social_login').state, 'disabled');

// 비밀값은 어떤 형태로도 응답에 들어가면 안 된다.
const serialized = JSON.stringify(ready);
for (const value of [
  'anon-secret-value', 'service-secret-value', 'turnstile-secret-value',
  'admin-password-value', 'mail-secret-value', secret, fullEnv.ADMIN_SESSION_SECRET, fullEnv.OPS_CRON_SECRET, fullEnv.WINNER_INFO_KEY,
  fullEnv.ADMIN_TOTP_SECRET,
]) {
  assert.ok(!serialized.includes(value), `secret leaked: ${value}`);
}

// 빈 환경에서는 준비 중이고 차단 항목이 드러난다.
const empty = await launchReadiness({});
assert.equal(empty.state, 'preparing');
assert.equal(empty.configReady, false);
assert.ok(empty.blockers.length >= 10);

// 개방 플래그만 켠 상태는 위험 상태로 표시한다.
const misconfigured = await launchReadiness({ AUTH_ENABLED: '1' });
assert.equal(misconfigured.state, 'misconfigured_open');
assert.equal(misconfigured.memberOpen, false);

// 소셜 로그인을 켜려 해도 구현이 없어 차단 항목이 된다.
const social = await launchReadiness({ ...fullEnv, SOCIAL_LOGIN_ENABLED: '1' });
assert.equal(social.configReady, false);
assert.ok(social.blockers.some((item) => item.includes('소셜 로그인')));

// 관리자 세션 키가 비밀번호와 같으면 준비 완료로 치지 않는다.
const weakAdmin = await launchReadiness({
  ...fullEnv,
  ADMIN_SESSION_SECRET: fullEnv.ADMIN_PASSWORD,
});
assert.equal(weakAdmin.configReady, false);

// 비밀값 재사용은 준비 완료로 치지 않는다.
const reused = await launchReadiness({ ...fullEnv, OPS_CRON_SECRET: fullEnv.ADMIN_SESSION_SECRET });
assert.equal(reused.configReady, false);

// 메일 자동 발송은 크론 비밀값 호출만 받고, 기존 운영 크론에도 붙는다.
const operations = readFileSync(new URL('../functions/api/admin/operations/index.ts', import.meta.url), 'utf8');
assert.match(operations, /action === "mail_flush"/);
assert.match(operations, /isCronRequest\(context\)/);
assert.match(operations, /result\.mail = await flushMailForCron/);
assert.doesNotMatch(operations, /recipient|text_body|html_body/);

// 관리자 화면에 출시 준비·운영 상태 구역이 있다.
const community = readFileSync(new URL('../src/pages/admin/community.astro', import.meta.url), 'utf8');
assert.match(community, /출시 준비·운영 상태/);
assert.match(community, /readiness-summary/);
assert.match(community, /소셜 로그인은 연령·동의 검사를 붙이기 전까지 비활성/);


// 크론 인증은 행동으로 검증한다: 비밀값 없음·짧은 비밀값·틀린 비밀값은
// 모두 거부되고, 맞는 비밀값만 통과한다.
const { isOpsCronRequest } = await import('../functions/api/admin/operations/_cron.ts');
function cronRequest(presented) {
  return new Request('https://metaspecdaily.com/api/admin/operations', {
    method: 'POST',
    headers: presented ? { 'x-ops-secret': presented } : {},
  });
}
assert.equal(await isOpsCronRequest({ OPS_CRON_SECRET: fullEnv.OPS_CRON_SECRET }, cronRequest('')), false);
assert.equal(await isOpsCronRequest({ OPS_CRON_SECRET: 'short' }, cronRequest('short')), false);
assert.equal(await isOpsCronRequest({}, cronRequest(fullEnv.OPS_CRON_SECRET)), false);
assert.equal(await isOpsCronRequest({ OPS_CRON_SECRET: fullEnv.OPS_CRON_SECRET }, cronRequest('wrong-secret-value-that-is-long-enough')), false);
assert.equal(await isOpsCronRequest({ OPS_CRON_SECRET: fullEnv.OPS_CRON_SECRET }, cronRequest(fullEnv.OPS_CRON_SECRET)), true);

console.log('test_launch_readiness: ok');
