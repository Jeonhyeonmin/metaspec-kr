import fs from 'node:fs';
import assert from 'node:assert';
import {
  DISPOSABLE_EMAIL_DOMAINS,
  emailNormalizationKey,
  isDisposableEmail,
  isValidEmail,
  meetsAgeByBirthYearMonth,
  safeNextPath,
  validateNickname,
  validatePassword,
} from '../src/lib/auth-policy.js';

const read = (p) => fs.readFileSync(p, 'utf8');

// 연령 경계월 보수 판정: 2012년 12월생은 2026년 12월 불가, 2027년 1월 가능.
assert.equal(meetsAgeByBirthYearMonth(2012, 12, 14, { year: 2026, month: 12 }), false);
assert.equal(meetsAgeByBirthYearMonth(2012, 12, 14, { year: 2027, month: 1 }), true);
assert.equal(meetsAgeByBirthYearMonth(2012, 11, 14, { year: 2026, month: 12 }), true);
assert.equal(meetsAgeByBirthYearMonth(2013, 1, 14, { year: 2026, month: 12 }), false);
assert.equal(meetsAgeByBirthYearMonth('x', 1, 14, { year: 2026, month: 12 }), false);
assert.equal(meetsAgeByBirthYearMonth(2007, 12, 19, { year: 2026, month: 12 }), false);
assert.equal(meetsAgeByBirthYearMonth(2007, 12, 19, { year: 2027, month: 1 }), true);

// 일회용 이메일과 별칭 정규화.
assert.equal(isDisposableEmail('a@mailinator.com'), true);
assert.equal(isDisposableEmail('a@sub.mailinator.com'), true);
assert.equal(isDisposableEmail('a@gmail.com'), false);
assert.equal(emailNormalizationKey('First.Last+promo@GoogleMail.com'), 'firstlast@gmail.com');
assert.equal(emailNormalizationKey('user+tag@example.com'), 'user@example.com');
assert.equal(isValidEmail('user@example.com'), true);
assert.equal(isValidEmail('user@'), false);
assert.equal(isValidEmail('us er@example.com'), false);

// 비밀번호·닉네임 정책.
assert.equal(validatePassword('short').ok, false);
assert.equal(validatePassword('password123').ok, false);
assert.equal(validatePassword('myname-2026!', { email: 'myname@example.com' }).ok, false);
assert.equal(validatePassword('correct-horse-9', { email: 'a@example.com', nickname: '길동' }).ok, true);
assert.equal(validateNickname('관리자').ok, false);
assert.equal(validateNickname('길동이').ok, true);
assert.equal(validateNickname('a').ok, false);

// 오픈 리다이렉트 방지.
assert.equal(safeNextPath('/community/'), '/community/');
assert.equal(safeNextPath('//evil.example'), '/');
assert.equal(safeNextPath('https://evil.example'), '/');
assert.equal(safeNextPath('/\\evil'), '/');

// 서버 강제 지점 존재와 비밀 키 비노출.
const lib = read('functions/api/auth/_lib.ts');
const action = read('functions/api/auth/[action].ts');
assert.ok(lib.includes('authConfigured') && lib.includes('HttpOnly'), 'fail-closed + HttpOnly cookie');
assert.ok(!lib.includes('localStorage.') && !action.includes('localStorage.'), 'no token in localStorage');
assert.ok(action.includes('meetsAgeByBirthYearMonth'), 'server age check');
assert.ok(action.includes('isDisposableEmail'), 'server disposable check');
assert.ok(action.includes('verifyTurnstile'), 'captcha enforced');
assert.ok(action.includes('consumeRateLimit'), 'atomic rate limit enforced');
assert.ok(lib.includes("AUTH_ENABLED === '1'"), 'opening flag required');
assert.ok(lib.includes('__Host-ms_access'), 'host cookie prefix');
assert.ok(action.includes('signupProof'), 'server signup proof');
assert.ok(action.includes("'/auth/v1/admin/users'") && action.includes('serviceRole: true'),
  'server-only admin create path');
assert.ok(!action.includes("supabaseJson(env, `/auth/v1/signup"), 'public signup endpoint not used by server');
assert.ok(action.includes('app_metadata')
  && !/user_metadata: \{[^}]*ms_proof/.test(action),
  'proof kept out of user-editable metadata');
assert.ok(lib.includes('requireMember') && lib.includes('email_verification_required'), 'verified-only gate');
for (const page of ['src/pages/login.astro', 'src/pages/signup.astro', 'src/pages/settings.astro', 'src/pages/auth/callback.astro']) {
  const source = read(page);
  assert.ok(!source.includes('SUPABASE_SERVICE_ROLE_KEY'), `${page} must not reference service role key`);
  assert.ok(!source.includes('SUPABASE_ANON_KEY'), `${page} must not reference anon key`);
}

// Supabase 스키마: RLS 전체 활성화, 본인 행 정책, 훅 목록 동기화.
const sql = read('supabase/migrations/20261220000000_account_security.sql');
for (const table of ['profiles', 'age_checks', 'consents', 'user_roles', 'audit_logs']) {
  assert.ok(sql.includes(`alter table public.${table} enable row level security`), `${table} RLS`);
}
assert.ok(sql.includes('auth.uid() = id') && sql.includes('auth.uid() = user_id'), 'own-row policies');
assert.ok(!/create policy .* for (insert|update|delete)/i.test(sql), 'no client write policies');
for (const domain of DISPOSABLE_EMAIL_DOMAINS) {
  assert.ok(sql.includes(`'${domain}'`), `hook domain sync: ${domain}`);
}
assert.ok(sql.includes('supabase_auth_admin'), 'hook grant');
assert.ok(sql.includes('ms_proof') && sql.includes('auth_hook_config'), 'hook proof verification');
assert.ok(sql.includes('raw_user_meta_data') && sql.includes('raw_app_meta_data'),
  'hook reads every metadata key variant');
assert.ok(!sql.includes('grant select on public.profiles'), 'no authenticated table grants');
// 멱등성: 기존 테이블이 다른 모양으로 먼저 있어도 누락 컬럼·제약·인덱스·
// 정책·훅이 채워져야 한다 (profiles.nickname 없음으로 재실행이 깨진 사례).
for (const column of ['nickname', 'nickname_key', 'email_normalization_key', 'status', 'suspended_until', 'suspension_reason']) {
  assert.ok(sql.includes(`add column if not exists ${column} `), `profiles repair column: ${column}`);
}
assert.ok(sql.includes('grant usage on schema public to supabase_auth_admin'), 'auth admin schema usage');
assert.ok(sql.includes('create unique index if not exists profiles_nickname_key_uidx'), 'nickname key unique index');
assert.ok(sql.includes('pg_policies'), 'stale policy cleanup');
assert.ok(sql.includes('not valid'), 'constraints tolerate existing rows');
const sanctionsSql = read('supabase/migrations/20261220010000_member_sanctions.sql');
assert.ok(sanctionsSql.includes('add column if not exists status '), 'sanctions status repair');
assert.ok(sanctionsSql.includes('add column if not exists suspended_until '), 'sanctions column repair');

// 방침·약관이 회원 기능을 전제한다.
const privacy = read('src/pages/privacy.astro');
const terms = read('src/pages/terms.astro');
assert.ok(!privacy.includes('회원가입 기능을 제공하지 않으며'), 'privacy no longer denies signup');
assert.ok(privacy.includes('만 14세') && privacy.includes('국외 이전'), 'privacy age + transfer');
assert.ok(terms.includes('만 14세 이상만') && terms.includes('다중 계정'), 'terms member rules');

// 스키마 정렬: 운영 테이블명이 달라도 코드가 기대하는 테이블·권한을 만든다.
const alignSql = read('supabase/migrations/20261220020000_member_schema_align.sql');
for (const table of ['profiles', 'age_checks', 'consents', 'user_roles', 'audit_logs']) {
  assert.ok(alignSql.includes(`create table if not exists public.${table}`), `align creates ${table}`);
  assert.ok(alignSql.includes(`alter table public.${table} enable row level security`), `align RLS ${table}`);
}
// 정렬 멱등성: 기존 profiles에 nickname_key가 없어도 인덱스 전에 채운다.
for (const column of ['id', 'nickname', 'nickname_key', 'email_normalization_key', 'status', 'created_at', 'updated_at']) {
  assert.ok(alignSql.includes(`add column if not exists ${column} `), `align repair column: ${column}`);
}
for (const table of ['age_checks', 'consents', 'user_roles', 'audit_logs']) {
  assert.ok(alignSql.includes(`alter table public.${table}\n  add column if not exists`), `align repair ${table}`);
}
assert.ok(
  alignSql.indexOf('add column if not exists nickname_key')
    < alignSql.indexOf('profiles_nickname_key_uidx'),
  'align adds nickname_key before unique index',
);
assert.ok(alignSql.includes('drop not null'), 'align drops legacy not-null columns code does not fill');
assert.ok(alignSql.includes('to service_role'), 'align grants service_role');
assert.ok(alignSql.includes("notify pgrst, 'reload schema'"), 'align reloads PostgREST schema');
// 가입 후단: 조회 실패 시 사용자 생성 전 중단, 메일 실패 시 계정 유지.
assert.ok(action.includes('record_failed:profile_lookup'), 'profile lookup fail-closed');
assert.ok(action.includes('account_kept'), 'confirmation failure keeps account for resend');
assert.ok(lib.includes('deleteMemberRecords'), 'rollback clears member records first');
// 닉네임 사전 검사는 nickname_key가 빈 레거시 행도 잡아야 하고,
// 삽입 경합 23505는 닉네임 중복으로 알려야 한다.
assert.ok(action.includes('nickname.eq.'), 'nickname precheck covers rows without nickname_key');
assert.ok(action.includes("recorded.code === '23505'"), 'profile unique violation mapped');
assert.ok(lib.includes('on_conflict=id'), 'profile upsert tolerates trigger-created row');
assert.ok(lib.includes('providerConstraint'), 'constraint name recorded for diagnosis');
assert.ok((lib.match(/withdrawn_at: null, created_at: now/g) ?? []).length === 2,
  'consent bulk insert objects share identical keys (PGRST102)');

console.log('auth security ok');

// 관리자 속도 제한 인터페이스: 관리자 인증 뒤에서만 조회·초기화한다.
const rateAdmin = read('functions/api/admin/rate-limits.ts');
assert.ok(rateAdmin.includes("authorize(context, { minRole: 'admin' })"), 'rate limit admin gate');
assert.ok(rateAdmin.includes('signup-email') && rateAdmin.includes('signup-ip'), 'signup scopes');
assert.ok(!rateAdmin.includes('DELETE FROM auth_rate_limits WHERE 1'), 'no blanket reset');
const communityAdmin = read('src/pages/admin/community.astro');
assert.ok(communityAdmin.includes('회원가입 속도 제한') && communityAdmin.includes('/api/admin/rate-limits'), 'rate limit UI');

// 가입 속도: 중복·별칭 조회 병합, 기록 병렬 삽입, 로딩 표시.
assert.ok(action.includes('email_normalization_key.eq.'), 'alias check merged into profile lookup');
assert.ok(lib.includes('Promise.all(jobs.map'), 'member records inserted in parallel');
assert.ok(lib.includes('rateTableReady'), 'rate table check cached per isolate');
const signupPage = read('src/pages/signup.astro');
assert.ok(signupPage.includes('가입 처리 중'), 'signup button loading label');
assert.ok(signupPage.includes('aria-busy'), 'signup busy state exposed');
assert.ok(read('src/styles/global.css').includes('.btn-spinner'), 'button spinner style');

// 헤더 로그인 깜빡임: 세션 확인 전에도 이전 회원 표시를 유지한다.
const baseLayout = read('src/layouts/BaseLayout.astro');
assert.ok(baseLayout.includes("classList.add('ms-auth-member')"), 'early member class before paint');
assert.ok(baseLayout.includes('html.ms-auth-member [data-auth-guest]'), 'guest links hidden for member');
assert.ok(baseLayout.includes('html:not(.ms-auth-member) [data-auth-member]'), 'member links hidden for guest');
assert.ok(baseLayout.includes('ms_member_nickname') && baseLayout.includes('ms_member_avatar'), 'cached nickname and avatar');
assert.ok(baseLayout.indexOf("classList.add('ms-auth-member')") < baseLayout.indexOf('<header'), 'member class set in head');

// 프로필 깜빡임: 세션 확인 뒤 캐시 이미지를 첫 글자로 되돌리면 안 된다.
assert.ok(baseLayout.includes("preload.rel = 'preload'"), 'cached avatar preloaded in head');
assert.ok(baseLayout.includes('shownAvatar'), 'shown avatar tracked before session refresh');
assert.ok(baseLayout.includes('if (d.url === shownAvatar) return;'), 'same avatar is not replaced');
assert.ok(baseLayout.includes("if (!d || !('url' in d)) return;"),
  'failed profile lookup keeps cached avatar');
const settingsPage = read('src/pages/settings.astro');
assert.ok(!settingsPage.includes('set-profile-image'),
  'settings has no profile image editor');
const profilePage = read('functions/profile/[username].ts');
assert.ok(profilePage.includes("localStorage.setItem('ms_member_avatar', url)"),
  'profile upload updates device cache immediately');
const siteShell = read('functions/_site-shell.ts');
assert.ok(siteShell.includes('shown === avatar'), 'SSR shell does not replace identical avatar');
assert.ok(siteShell.includes("localStorage.getItem('ms_member_avatar')"),
  'SSR shell fills header profile from device cache');
const postDetail = read('functions/community/posts/[id].ts');
assert.ok(postDetail.includes('siteShellScript()'), 'post detail uses common shell script');
