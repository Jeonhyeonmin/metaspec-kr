// 로컬 가짜 Supabase·D1·R2·메일 환경 끝단 시험.
// 운영 자격 증명이나 실제 외부 서비스를 쓰지 않는다. Pages Functions를
// 직접 호출해 가입→인증→로그인→글·댓글·갤러리→사전예약·이벤트→추첨→
// 당첨자 정보→개인정보 요구·내려받기→탈퇴 흐름과 우회 차단을 검증한다.
import assert from 'node:assert';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

// Functions는 Cloudflare 번들러 기준의 확장자 없는 상대 import를 쓴다.
register(`data:text/javascript,${encodeURIComponent(`
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  export async function resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\\.[a-z]+$/i.test(specifier)) {
      for (const ext of ['.ts', '.js', '.mjs']) {
        const url = new URL(specifier + ext, context.parentURL);
        if (fs.existsSync(fileURLToPath(url))) return nextResolve(url.href, context);
      }
    }
    return nextResolve(specifier, context);
  }
`)}`);

const { AGE_CONFIRMATION_VERSION, TERMS_VERSION } = await import('../src/lib/auth-policy.js');
const { totpCode } = await import('../src/lib/admin-totp.js');
const authAction = await import('../functions/api/auth/[action].ts');
const postsApi = await import('../functions/api/portal/posts.ts');
const postApi = await import('../functions/api/portal/posts/[id].ts');
const campaignsApi = await import('../functions/api/portal/campaigns.ts');
const winnersApi = await import('../functions/api/portal/winners.ts');
const privacyApi = await import('../functions/api/portal/privacy.ts');
const mediaApi = await import('../functions/api/portal/media.ts');
const mediaItemApi = await import('../functions/api/portal/media/[id].ts');
const adminSessionApi = await import('../functions/api/admin/session.ts');
const adminPortalApi = await import('../functions/api/admin/portal.ts');
const postDetailApi = await import('../functions/community/posts/[id].ts');

// ---------- 가짜 D1 (node:sqlite) ----------
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const normalize = (value) => value === undefined ? null
    : typeof value === 'boolean' ? (value ? 1 : 0) : value;
  function statement(sql, binds = []) {
    return {
      sql,
      binds,
      bind(...values) { return statement(sql, values.map(normalize)); },
      async first() {
        const row = db.prepare(sql).get(...binds);
        return row ?? null;
      },
      async all() {
        return { results: db.prepare(sql).all(...binds) };
      },
      async run() {
        const result = db.prepare(sql).run(...binds);
        return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
      },
    };
  }
  return {
    raw: db,
    prepare(sql) { return statement(sql); },
    async batch(statements) {
      const results = [];
      db.exec('BEGIN');
      try {
        for (const item of statements) {
          if (/^\s*select/i.test(item.sql)) {
            results.push({ results: db.prepare(item.sql).all(...item.binds), meta: { changes: 0 } });
          } else {
            const result = db.prepare(item.sql).run(...item.binds);
            results.push({ meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } });
          }
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return results;
    },
  };
}

// ---------- 가짜 R2 ----------
function fakeR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, body) { objects.set(key, new Uint8Array(body)); },
    async get(key) {
      const body = objects.get(key);
      return body ? { body } : null;
    },
    async delete(key) { objects.delete(key); },
  };
}

// ---------- 가짜 Supabase Auth + PostgREST + Turnstile + 메일 ----------
const SIGNUP_SECRET = 'fake-signup-proof-secret-0123456789abcdef';
const ANON_KEY = 'sb_publishable_fake-anon-key';
const SERVICE_KEY = 'sb_secret_fake-service-role-key';
const TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

function fakeBackend() {
  const users = new Map(); // email -> user
  const accessTokens = new Map();
  const refreshTokens = new Map();
  const tables = { profiles: [], age_checks: [], consents: [], user_roles: [], audit_logs: [] };
  const sentMail = [];
  const authMail = [];
  let sequence = 0;
  const nowIso = () => new Date(Date.now() + (sequence += 1)).toISOString();
  const publicUser = (user) => ({
    id: user.id,
    email: user.email,
    email_confirmed_at: user.confirmedAt,
    created_at: user.createdAt,
    last_sign_in_at: user.lastSignInAt,
    identities: [{ id: user.id }],
    user_metadata: user.metadata,
    app_metadata: user.appMetadata ?? {},
  });
  function issueSession(user) {
    const access = `access-${crypto.randomUUID()}`;
    const refresh = `refresh-${crypto.randomUUID()}`;
    accessTokens.set(access, user.id);
    refreshTokens.set(refresh, user.id);
    user.lastSignInAt = nowIso();
    return { access_token: access, refresh_token: refresh, expires_in: 3600, user: publicUser(user) };
  }
  function userById(id) { return [...users.values()].find((u) => u.id === id) ?? null; }
  function proofValid(email, nickname, proof) {
    const [expiresText, hex] = String(proof ?? '').split('.');
    const expires = Number(expiresText);
    if (!Number.isInteger(expires) || !hex) return false;
    const now = Math.floor(Date.now() / 1000);
    if (expires < now || expires > now + 900) return false;
    const expected = crypto.createHmac('sha256', SIGNUP_SECRET)
      .update(`${email}|${nickname}|${AGE_CONFIRMATION_VERSION}|${TERMS_VERSION}|${expires}`)
      .digest('hex');
    return hex === expected;
  }
  const jsonResponse = (data, status = 200) => new Response(
    data === null ? null : JSON.stringify(data),
    { status, headers: { 'content-type': 'application/json' } },
  );

  function restRows(table, params) {
    let rows = [...tables[table]];
    for (const [key, value] of params.entries()) {
      if (['select', 'order', 'limit'].includes(key)) continue;
      if (key === 'or') {
        // PostgREST or=(a.eq.x,b.eq.y) 재현.
        const conditions = value.replace(/^\(|\)$/g, '').split(',')
          .map((part) => part.match(/^([^.]+)\.eq\.(.*)$/))
          .filter(Boolean)
          .map((match) => [match[1], match[2]]);
        rows = rows.filter((row) => conditions.some(([column, operand]) => String(row[column] ?? '') === operand));
        continue;
      }
      const dot = value.indexOf('.');
      const op = value.slice(0, dot);
      const operand = value.slice(dot + 1);
      rows = rows.filter((row) => {
        if (op === 'eq') return String(row[key] ?? '') === operand;
        if (op === 'is') return operand === 'null' ? row[key] == null : String(row[key]) === operand;
        if (op === 'ilike') {
          const needle = operand.replaceAll('*', '').toLowerCase();
          return String(row[key] ?? '').toLowerCase().includes(needle);
        }
        return false;
      });
    }
    const order = params.get('order');
    if (order) {
      const [column, direction] = order.split('.');
      rows.sort((a, b) => String(a[column] ?? '').localeCompare(String(b[column] ?? ''))
        * (direction === 'desc' ? -1 : 1));
    }
    const limit = Number(params.get('limit') ?? 0);
    if (limit > 0) rows = rows.slice(0, limit);
    const select = params.get('select');
    if (select && select !== '*') {
      const columns = select.split(',');
      rows = rows.map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null])));
    }
    return rows;
  }

  async function fakeFetch(input, init = {}) {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : null;

    if (url.hostname === 'challenges.cloudflare.com') {
      const token = String(init.body?.get?.('response') ?? '');
      const action = token.startsWith('ok-') ? token.slice(3) : '';
      return jsonResponse({ success: Boolean(action), action, hostname: 'metaspecdaily.com' });
    }
    if (url.hostname === 'mail.example.test') {
      sentMail.push({ ...body, idempotencyKey: headers.get('idempotency-key') });
      return jsonResponse({ ok: true });
    }
    assert.equal(url.hostname, 'fake.supabase.co', `unexpected fetch ${url}`);
    // 새 sb_ 키를 Bearer로 보내면 운영 Auth API가 잘못된 JWT로 거부한다.
    if ((headers.get('authorization') ?? '').startsWith('Bearer sb_')) {
      return jsonResponse({ code: 'invalid_jwt', message: 'invalid JWT' }, 401);
    }

    // Auth API
    if (url.pathname === '/auth/v1/signup' && method === 'POST') {
      const email = String(body.email).toLowerCase();
      const nickname = String(body.data?.nickname ?? '');
      // Before User Created 훅 재현: 서명 없으면 공개 API 직접 가입 거부.
      if (!proofValid(email, nickname, body.data?.ms_proof)) {
        return jsonResponse({ code: 'hook_rejected', message: '메타스펙 회원가입 화면에서 가입해 주세요.' }, 400);
      }
      if (users.has(email)) {
        return jsonResponse({ user: { id: crypto.randomUUID(), email, identities: [] } });
      }
      const user = {
        id: crypto.randomUUID(), email, password: body.password,
        confirmedAt: null, createdAt: nowIso(), lastSignInAt: null,
        metadata: body.data ?? {},
      };
      users.set(email, user);
      authMail.push({ kind: 'signup', email });
      return jsonResponse({ user: publicUser(user) });
    }
    if (url.pathname === '/auth/v1/token' && method === 'POST') {
      if (url.searchParams.get('grant_type') === 'password') {
        const user = users.get(String(body.email).toLowerCase());
        if (!user || user.password !== body.password) return jsonResponse({ code: 'invalid_credentials' }, 400);
        if (!user.confirmedAt) return jsonResponse({ code: 'email_not_confirmed' }, 400);
        return jsonResponse(issueSession(user));
      }
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const userId = refreshTokens.get(body.refresh_token);
        if (!userId) return jsonResponse({ code: 'invalid_refresh_token' }, 400);
        refreshTokens.delete(body.refresh_token); // 회전: 옛 토큰 재사용 불가
        return jsonResponse(issueSession(userById(userId)));
      }
    }
    if (url.pathname === '/auth/v1/user') {
      const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
      const user = userById(accessTokens.get(token));
      if (!user) return jsonResponse({ code: 'invalid_token' }, 401);
      if (method === 'GET') return jsonResponse(publicUser(user));
      if (method === 'PUT') {
        if (body.password) user.password = body.password;
        return jsonResponse(publicUser(user));
      }
    }
    if (url.pathname === '/auth/v1/logout' && method === 'POST') {
      const token = (headers.get('authorization') ?? '').replace('Bearer ', '');
      if (url.searchParams.get('scope') === 'others') {
        const userId = accessTokens.get(token);
        for (const [key, value] of accessTokens) if (value === userId && key !== token) accessTokens.delete(key);
        for (const [key, value] of refreshTokens) if (value === userId) refreshTokens.delete(key);
      } else {
        accessTokens.delete(token);
      }
      return jsonResponse(null, 204);
    }
    if (url.pathname === '/auth/v1/resend' || url.pathname === '/auth/v1/recover') {
      authMail.push({ kind: url.pathname, email: body.email });
      return jsonResponse({});
    }
    if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
      // 서버 전용 생성: service_role 키가 없으면 거부, 훅은 타지 않는다.
      if (headers.get('apikey') !== SERVICE_KEY) return jsonResponse({ code: 'forbidden' }, 403);
      const email = String(body.email).toLowerCase();
      if (users.has(email)) {
        return jsonResponse({ code: 'email_exists', msg: 'A user with this email address has already been registered' }, 422);
      }
      const user = {
        id: crypto.randomUUID(), email, password: body.password,
        confirmedAt: body.email_confirm ? nowIso() : null,
        createdAt: nowIso(), lastSignInAt: null,
        metadata: body.user_metadata ?? {},
        appMetadata: body.app_metadata ?? {},
      };
      users.set(email, user);
      return jsonResponse(publicUser(user), 201);
    }
    const adminUserMatch = url.pathname.match(/^\/auth\/v1\/admin\/users\/(.+)$/);
    if (adminUserMatch) {
      if (headers.get('apikey') !== SERVICE_KEY) return jsonResponse({ code: 'forbidden' }, 403);
      const user = userById(decodeURIComponent(adminUserMatch[1]));
      if (!user) return jsonResponse({ code: 'not_found' }, 404);
      if (method === 'GET') return jsonResponse(publicUser(user));
      if (method === 'PUT') {
        if (body.user_metadata) user.metadata = body.user_metadata;
        if (body.app_metadata) user.appMetadata = { ...user.appMetadata, ...body.app_metadata };
        return jsonResponse(publicUser(user));
      }
      if (method === 'DELETE') {
        users.delete(user.email);
        for (const [key, value] of accessTokens) if (value === user.id) accessTokens.delete(key);
        for (const [key, value] of refreshTokens) if (value === user.id) refreshTokens.delete(key);
        // auth.users 삭제 cascade 재현
        for (const table of Object.keys(tables)) {
          tables[table] = tables[table].filter((row) => row.id !== user.id && row.user_id !== user.id);
        }
        return jsonResponse(null, 204);
      }
    }

    // PostgREST: anon/authenticated 권한 없음(revoke) + RLS 기본 거부 재현.
    const restMatch = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
    if (restMatch) {
      const table = restMatch[1];
      if (headers.get('apikey') !== SERVICE_KEY) {
        return jsonResponse({ code: '42501', message: 'permission denied' }, 403);
      }
      if (method === 'GET') return jsonResponse(restRows(table, url.searchParams));
      if (method === 'POST') {
        const rows = Array.isArray(body) ? body : [body];
        // 실제 PostgREST 일괄 삽입은 객체 키가 다르면 PGRST102로 거부한다.
        if (Array.isArray(body) && rows.length > 1) {
          const keys = Object.keys(rows[0]).sort().join(',');
          if (rows.some((row) => Object.keys(row).sort().join(',') !== keys)) {
            return jsonResponse({ code: 'PGRST102', message: 'All object keys must match' }, 400);
          }
        }
        for (const row of rows) {
          if (table === 'profiles'
            && tables.profiles.some((p) => p.nickname_key === row.nickname_key)) {
            return jsonResponse({ code: '23505' }, 409);
          }
          tables[table].push({
            created_at: nowIso(), updated_at: nowIso(),
            nickname_changed_at: null, suspended_until: null, suspension_reason: null,
            ...row,
          });
        }
        return jsonResponse(
          (headers.get('prefer') ?? '').includes('return=representation') ? rows : null,
          201,
        );
      }
      if (method === 'PATCH') {
        const matched = restRows(table, url.searchParams);
        const keys = new Set(matched.map((row) => row.id ?? row.user_id));
        let changed = [];
        tables[table] = tables[table].map((row) => {
          const hit = [...keys].includes(row.id ?? row.user_id)
            && restRows(table, url.searchParams).some((m) => (m.id ?? m.user_id) === (row.id ?? row.user_id));
          if (!hit) return row;
          const next = { ...row, ...body };
          changed.push(next);
          return next;
        });
        return jsonResponse(
          (headers.get('prefer') ?? '').includes('return=representation') ? changed : null,
        );
      }
    }
    return jsonResponse({ code: 'not_found', path: url.pathname }, 404);
  }

  return {
    fetch: fakeFetch,
    tables,
    users,
    sentMail,
    authMail,
    confirmEmail(email) {
      const user = users.get(email);
      assert.ok(user, `confirm target ${email}`);
      user.confirmedAt = nowIso();
      return issueSession(user);
    },
  };
}

const backend = fakeBackend();
globalThis.fetch = backend.fetch;

const DB = fakeD1();
DB.raw.exec("CREATE TABLE games (slug TEXT PRIMARY KEY, name TEXT NOT NULL)");
DB.raw.prepare('INSERT INTO games (slug, name) VALUES (?, ?)').run('elden-ring', '엘든 링');

const env = {
  DB,
  MEDIA: fakeR2(),
  AUTH_ENABLED: '1',
  SUPABASE_URL: 'https://fake.supabase.co',
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  TURNSTILE_SECRET_KEY: 'fake-turnstile-secret',
  AUTH_SIGNUP_PROOF_SECRET: SIGNUP_SECRET,
  AUTH_RATE_LIMIT_SECRET: 'fake-rate-limit-secret-0123456789abcdef',
  ADMIN_PASSWORD: 'fake-admin-password-0123456789',
  ADMIN_SESSION_SECRET: 'fake-admin-session-secret-0123456789abcdef',
  ADMIN_TOTP_SECRET: TOTP_SECRET,
  OPS_CRON_SECRET: 'fake-ops-cron-secret-0123456789abcdef',
  WINNER_INFO_KEY: Buffer.alloc(32, 7).toString('base64'),
  MAIL_ENABLED: '1',
  MAIL_API_URL: 'https://mail.example.test/send',
  MAIL_API_KEY: 'fake-mail-key',
  MAIL_FROM: '메타스펙 <no-reply@metaspecdaily.com>',
};

const ORIGIN = 'https://metaspecdaily.com';
function request(path, { method = 'GET', body, cookie = '', headers = {} } = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      'cf-connecting-ip': '203.0.113.10',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}
async function read(response) {
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data, headers: response.headers };
}
function cookieJar(response) {
  const jar = new Map();
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(';');
    const eq = pair.indexOf('=');
    jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
const auth = (action, options) => authAction.onRequest({
  request: request(`/api/auth/${action}`, options), env, params: { action },
});

// 1) 공개 API 직접 가입 우회 차단 (서명 없음)
{
  const direct = await backend.fetch('https://fake.supabase.co/auth/v1/signup', {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'bypass@example.com', password: 'bypass-pass-123', data: { nickname: '우회시도' } }),
  });
  assert.equal(direct.status, 400, 'public signup without proof rejected');
  assert.equal(backend.users.has('bypass@example.com'), false);
  const directAdmin = await backend.fetch('https://fake.supabase.co/auth/v1/admin/users', {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'bypass2@example.com', password: 'bypass-pass-123' }),
  });
  assert.equal(directAdmin.status, 403, 'admin create without service role rejected');
  assert.equal(backend.users.has('bypass2@example.com'), false);
}

// 2) 가입 → 인증 전 로그인 거부 → 이메일 인증 콜백 → 세션
async function signupAndVerify(email, nickname) {
  const signup = await read(await auth('signup', {
    method: 'POST',
    body: {
      email, password: 'correct-horse-9', nickname,
      birthYear: 2000, birthMonth: 1,
      termsAgreed: true, privacyAgreed: true, marketingAgreed: false,
      turnstileToken: 'ok-signup',
    },
  }));
  assert.equal(signup.status, 200, `signup ${email}: ${JSON.stringify(signup.data)}`);
  const earlyLogin = await read(await auth('login', {
    method: 'POST', body: { email, password: 'correct-horse-9' },
  }));
  assert.equal(earlyLogin.status, 401, 'login before email verification rejected');
  const linkSession = backend.confirmEmail(email);
  const callback = await auth('callback', {
    method: 'POST',
    body: { accessToken: linkSession.access_token, refreshToken: linkSession.refresh_token },
  });
  const callbackData = await read(callback.clone());
  assert.equal(callbackData.status, 200, 'email callback');
  const cookie = cookieJar(callback);
  assert.ok(cookie.includes('__Host-ms_access='), 'HttpOnly access cookie issued');
  const session = await read(await auth('session', { cookie }));
  assert.equal(session.data.user.nickname, nickname);
  assert.equal(session.data.user.emailVerified, true);
  return { email, nickname, cookie, userId: backend.users.get(email).id };
}
const memberA = await signupAndVerify('alpha@example.com', '알파회원');
const memberB = await signupAndVerify('beta@example.com', '베타회원');

// 닉네임 중복과 별칭 변형은 한 번의 프로필 조회로 걸러진다.
{
  const duplicateNickname = await read(await auth('signup', {
    method: 'POST',
    body: {
      email: 'gamma@example.com', password: 'correct-horse-9', nickname: '알파회원',
      birthYear: 2000, birthMonth: 1,
      termsAgreed: true, privacyAgreed: true, marketingAgreed: false,
      turnstileToken: 'ok-signup',
    },
  }));
  assert.equal(duplicateNickname.status, 409, 'duplicate nickname rejected');
  assert.equal(backend.users.has('gamma@example.com'), false, 'duplicate nickname creates no account');
  const alias = await read(await auth('signup', {
    method: 'POST',
    body: {
      email: 'alpha+tag@example.com', password: 'correct-horse-9', nickname: '감마회원',
      birthYear: 2000, birthMonth: 1,
      termsAgreed: true, privacyAgreed: true, marketingAgreed: false,
      turnstileToken: 'ok-signup',
    },
  }));
  assert.equal(alias.status, 409, 'alias duplicate rejected as already registered');
  assert.equal(alias.data.code, 'email_taken', 'alias duplicate code');
  assert.equal(alias.data.error, '이미 가입된 이메일입니다. 로그인해 주세요.', 'alias duplicate only guides to login');
  assert.equal(backend.users.has('alpha+tag@example.com'), false, 'alias duplicate creates no account');
  const duplicateEmail = await read(await auth('signup', {
    method: 'POST',
    body: {
      email: 'alpha@example.com', password: 'correct-horse-9', nickname: '델타회원',
      birthYear: 2000, birthMonth: 1,
      termsAgreed: true, privacyAgreed: true, marketingAgreed: false,
      turnstileToken: 'ok-signup',
    },
  }));
  assert.equal(duplicateEmail.status, 409, 'duplicate email rejected');
  assert.equal(duplicateEmail.data.code, 'email_taken', 'duplicate email code');
  assert.equal(duplicateEmail.data.error, '이미 가입된 이메일입니다. 로그인해 주세요.', 'duplicate email only guides to login');
}

// 3) RLS 전제: anon/authenticated 직접 REST 조회 거부
{
  const direct = await backend.fetch(
    `https://fake.supabase.co/rest/v1/profiles?id=eq.${memberB.userId}&select=nickname`,
    { headers: { apikey: ANON_KEY, authorization: `Bearer ${memberA.cookie.match(/__Host-ms_access=([^;]+)/)[1]}` } },
  );
  assert.equal(direct.status, 403, 'direct REST read of another profile denied');
}

// 4) 글쓰기·댓글·추천·갤러리 업로드
const post = await read(await postsApi.onRequest({
  request: request('/api/portal/posts', {
    method: 'POST', cookie: memberA.cookie,
    body: { type: 'board', category: 'free', title: '가짜 환경 시험 글', body: '본문입니다.', gameSlug: 'elden-ring' },
  }),
  env,
}));
assert.equal(post.status, 201, `create post ${JSON.stringify(post.data)}`);
const comment = await read(await postApi.onRequest({
  request: request(`/api/portal/posts/${post.data.id}`, {
    method: 'POST', cookie: memberB.cookie, body: { action: 'comment', body: '댓글입니다.' },
  }),
  env, params: { id: String(post.data.id) },
}));
assert.equal(comment.status, 201, 'create comment');
const reaction = await read(await postApi.onRequest({
  request: request(`/api/portal/posts/${post.data.id}`, {
    method: 'POST', cookie: memberB.cookie, body: { action: 'reaction' },
  }),
  env, params: { id: String(post.data.id) },
}));
assert.equal(reaction.data.like_count, 1);

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const form = new FormData();
form.append('file', new File([png1x1], 'pixel.png', { type: 'image/png' }));
const upload = await read(await mediaApi.onRequest({
  request: new Request(`${ORIGIN}/api/portal/media`, {
    method: 'POST',
    headers: { origin: ORIGIN, cookie: memberA.cookie, 'cf-connecting-ip': '203.0.113.10', 'content-length': '1000' },
    body: form,
  }),
  env,
}));
assert.equal(upload.status, 201, `media upload ${JSON.stringify(upload.data)}`);
const token = upload.data.url.split('/').pop();
const otherView = await mediaItemApi.onRequestGet({
  request: request(upload.data.url, { cookie: memberB.cookie }), env, params: { id: token },
});
assert.equal(otherView.status, 404, 'unattached media hidden from others');
const galleryPost = await read(await postsApi.onRequest({
  request: request('/api/portal/posts', {
    method: 'POST', cookie: memberA.cookie,
    body: { type: 'gallery', title: '갤러리 시험', body: '이미지 글', mediaIds: [upload.data.id] },
  }),
  env,
}));
assert.equal(galleryPost.status, 201, 'gallery post with uploaded media');
const publicView = await mediaItemApi.onRequestGet({
  request: request(upload.data.url), env, params: { id: token },
});
assert.equal(publicView.status, 200, 'attached media public after post published');
const detail = await postDetailApi.onRequest({
  request: request(`/community/posts/${galleryPost.data.id}/`),
  env, params: { id: String(galleryPost.data.id) },
});
assert.equal(detail.status, 200, 'gallery detail SSR');
assert.ok((await detail.text()).includes(`/api/portal/media/${token}`), 'gallery detail renders attached image');

// 4-1) 작성자 본인에게만 수정·삭제 버튼을 열고 서버에서도 본인만 허용
{
  const ownDetail = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, { cookie: memberA.cookie }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(ownDetail.data.post.is_author, true, 'post author flag for owner');
  assert.equal(ownDetail.data.comments[0].is_author, false, 'comment author flag for other member');
  const commenterDetail = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, { cookie: memberB.cookie }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(commenterDetail.data.post.is_author, false, 'post author flag hidden from other member');
  assert.equal(commenterDetail.data.comments[0].is_author, true, 'comment author flag for owner');
  assert.equal('author_id' in ownDetail.data.post, false, 'author id not exposed');

  const otherEdit = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, {
      method: 'POST', cookie: memberB.cookie,
      body: { action: 'edit-post', title: '남의 글 수정', body: '막혀야 합니다.', category: 'free' },
    }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(otherEdit.status, 403, 'other member cannot edit post');
  const ownEdit = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, {
      method: 'POST', cookie: memberA.cookie,
      body: { action: 'edit-post', title: '수정된 시험 글', body: '수정된 본문입니다.', category: 'question' },
    }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(ownEdit.status, 200, 'owner can edit post');

  const otherCommentEdit = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, {
      method: 'POST', cookie: memberA.cookie,
      body: { action: 'edit-comment', commentId: comment.data.id, body: '남의 댓글 수정' },
    }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(otherCommentEdit.status, 403, 'other member cannot edit comment');
  const ownCommentEdit = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, {
      method: 'POST', cookie: memberB.cookie,
      body: { action: 'edit-comment', commentId: comment.data.id, body: '수정된 댓글입니다.' },
    }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(ownCommentEdit.status, 200, 'owner can edit comment');
  const ownCommentDelete = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${post.data.id}`, {
      method: 'POST', cookie: memberB.cookie,
      body: { action: 'delete-comment', commentId: comment.data.id },
    }),
    env, params: { id: String(post.data.id) },
  }));
  assert.equal(ownCommentDelete.status, 200, 'owner can delete comment');

  const galleryEdit = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${galleryPost.data.id}`, {
      method: 'POST', cookie: memberA.cookie,
      body: { action: 'edit-post', title: '수정된 갤러리 시험', body: '수정된 이미지 글' },
    }),
    env, params: { id: String(galleryPost.data.id) },
  }));
  assert.equal(galleryEdit.status, 200, 'owner can edit gallery post');
  const galleryDelete = await read(await postApi.onRequest({
    request: request(`/api/portal/posts/${galleryPost.data.id}`, {
      method: 'POST', cookie: memberA.cookie, body: { action: 'delete' },
    }),
    env, params: { id: String(galleryPost.data.id) },
  }));
  assert.equal(galleryDelete.status, 200, 'owner can delete gallery post');
}

// 5) 관리자 2단계 인증: 코드 재사용 거부
const totp = await totpCode(TOTP_SECRET, Math.floor(Date.now() / 30000));
const adminLogin = await adminSessionApi.onRequestPost({
  request: request('/api/admin/session', {
    method: 'POST',
    body: { password: env.ADMIN_PASSWORD, totpCode: totp },
  }),
  env,
});
const adminLoginData = await read(adminLogin.clone());
assert.equal(adminLoginData.status, 200, `admin login ${JSON.stringify(adminLoginData.data)}`);
assert.equal(adminLoginData.data.mfaVerified, true);
const adminCookie = cookieJar(adminLogin);
const csrf = adminLoginData.data.csrfToken;
const reuse = await read(await adminSessionApi.onRequestPost({
  request: request('/api/admin/session', {
    method: 'POST',
    body: { password: env.ADMIN_PASSWORD, totpCode: totp },
  }),
  env,
}));
assert.equal(reuse.status, 401, 'TOTP code reuse rejected');

async function adminPost(body) {
  return read(await adminPortalApi.onRequestPost({
    request: request('/api/admin/portal', {
      method: 'POST', cookie: adminCookie, headers: { 'x-csrf-token': csrf }, body,
    }),
    env,
  }));
}

// 6) 사전예약·이벤트 캠페인 등록·신청·추첨·당첨자 정보
const future = new Date(Date.now() + 86400000).toISOString();
const prereg = await adminPost({
  action: 'campaign_save', slug: 'fake-prereg', kind: 'preregistration',
  title: '가짜 사전예약', gameSlug: 'elden-ring', gameName: '엘든 링',
  description: '시험', reward: '보상', officialUrl: 'https://example.com/prereg',
  minimumAge: 14, status: 'open', endsAt: future,
});
assert.equal(prereg.status, 201, `prereg campaign ${JSON.stringify(prereg.data)}`);
const event = await adminPost({
  action: 'campaign_save', slug: 'fake-event', kind: 'event',
  title: '가짜 이벤트', description: '시험', reward: '굿즈',
  minimumAge: 14, status: 'open', endsAt: future,
  winnerCount: 1, reserveCount: 1, prizeValueKrw: 10000,
});
assert.equal(event.status, 201, `event campaign ${JSON.stringify(event.data)}`);

for (const member of [memberA, memberB]) {
  for (const slug of ['fake-prereg', 'fake-event']) {
    const entered = await read(await campaignsApi.onRequest({
      request: request('/api/portal/campaigns', {
        method: 'POST', cookie: member.cookie, body: { slug, action: 'enter' },
      }),
      env,
    }));
    assert.equal(entered.status, 200, `enter ${slug} ${member.nickname}`);
    assert.equal(entered.data.entered, true);
  }
}
const duplicate = await read(await campaignsApi.onRequest({
  request: request('/api/portal/campaigns', {
    method: 'POST', cookie: memberA.cookie, body: { slug: 'fake-event', action: 'enter' },
  }),
  env,
}));
assert.equal(duplicate.status, 200);
assert.equal(
  DB.raw.prepare('SELECT COUNT(*) AS total FROM campaign_entries WHERE campaign_id = ?').get(event.data.id).total,
  2,
  'one entry per account',
);

const closed = await adminPost({ action: 'campaign_close', id: event.data.id });
assert.equal(closed.status, 200);
const freezeResults = await Promise.all([
  adminPost({ action: 'draw_freeze', campaignId: event.data.id }),
  adminPost({ action: 'draw_freeze', campaignId: event.data.id }),
]);
assert.deepEqual(freezeResults.map((r) => r.status).sort(), [200, 409],
  'concurrent draw_freeze yields exactly one frozen draw');
const frozen = freezeResults.find((r) => r.status === 200);
assert.equal(
  DB.raw.prepare("SELECT COUNT(*) AS total FROM campaign_draws WHERE campaign_id = ? AND status IN ('frozen','drawn')").get(event.data.id).total,
  1, 'one active draw per campaign');
const executed = await adminPost({ action: 'draw_execute', drawId: frozen.data.drawId });
assert.equal(executed.status, 200, `draw execute ${JSON.stringify(executed.data)}`);
const winnerRow = DB.raw.prepare(
  "SELECT * FROM campaign_winners WHERE draw_id = ? AND kind = 'winner'",
).get(frozen.data.drawId);
const winner = [memberA, memberB].find((m) => m.userId === winnerRow.user_id);
const loser = [memberA, memberB].find((m) => m.userId !== winnerRow.user_id);
assert.ok(winner && loser, 'winner selected from entrants');

const loserSubmit = await read(await winnersApi.onRequest({
  request: request('/api/portal/winners', {
    method: 'POST', cookie: loser.cookie,
    body: { winnerId: winnerRow.id, consent: true, name: '다른사람', phone: '01012345678', address: '서울' },
  }),
  env,
}));
assert.equal(loserSubmit.status, 404, 'non-winner cannot submit winner info');
const submitted = await read(await winnersApi.onRequest({
  request: request('/api/portal/winners', {
    method: 'POST', cookie: winner.cookie,
    body: { winnerId: winnerRow.id, consent: true, name: '당첨자', phone: '01012345678', address: '서울특별시 시험로 1' },
  }),
  env,
}));
assert.equal(submitted.status, 200, `winner info ${JSON.stringify(submitted.data)}`);
DB.raw.prepare("UPDATE campaign_winners SET info_deadline_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(winnerRow.id);
const expireSubmitted = await adminPost({ action: 'winner_expire', winnerId: winnerRow.id, note: '기한 만료 시험' });
assert.equal(expireSubmitted.status, 409, 'info_submitted winner cannot be expired');
assert.equal(
  DB.raw.prepare('SELECT status FROM campaign_winners WHERE id = ?').get(winnerRow.id).status,
  'info_submitted', 'submitted winner keeps status after expire attempt');
const storedInfo = DB.raw.prepare('SELECT ciphertext FROM winner_info WHERE winner_id = ?').get(winnerRow.id);
assert.ok(storedInfo.ciphertext && !storedInfo.ciphertext.includes('01012345678'), 'winner info encrypted at rest');

// 7) 개인정보 요구·처리정지·내려받기
const accessRequest = await read(await privacyApi.onRequest({
  request: request('/api/portal/privacy', {
    method: 'POST', cookie: memberA.cookie,
    body: { action: 'create-request', type: 'access', detail: '' },
  }),
  env,
}));
assert.equal(accessRequest.status, 201, `privacy access ${JSON.stringify(accessRequest.data)}`);
const accessId = accessRequest.data.requests[0].id;
const accessDone = await adminPost({
  action: 'privacy_handle', id: accessId, status: 'completed', note: '내려받기로 열람을 제공했습니다.',
});
assert.equal(accessDone.status, 200);

const exportResponse = await privacyApi.onRequest({
  request: request('/api/portal/privacy', {
    method: 'POST', cookie: memberA.cookie,
    body: { action: 'export', password: 'correct-horse-9' },
  }),
  env,
});
assert.equal(exportResponse.status, 200, 'data export');
const exported = JSON.parse(await exportResponse.text());
assert.equal(exported.account.email, memberA.email);
assert.ok(exported.posts.some((p) => p.id === post.data.id), 'export contains own post');
assert.ok(!JSON.stringify(exported).includes('01012345678'), 'export excludes winner phone');
assert.ok(!JSON.stringify(exported).includes(storedInfo.ciphertext), 'export excludes winner ciphertext');

const restriction = await read(await privacyApi.onRequest({
  request: request('/api/portal/privacy', {
    method: 'POST', cookie: memberA.cookie,
    body: { action: 'create-request', type: 'restriction', detail: '처리정지를 요청합니다.' },
  }),
  env,
}));
assert.equal(restriction.status, 201);
const restrictionId = restriction.data.requests.find((r) => r.type === 'restriction').id;
assert.equal((await adminPost({
  action: 'privacy_handle', id: restrictionId, status: 'completed', note: '처리정지를 적용했습니다.',
})).status, 200);
const blockedPost = await read(await postsApi.onRequest({
  request: request('/api/portal/posts', {
    method: 'POST', cookie: memberA.cookie,
    body: { type: 'board', category: 'free', title: '정지 중 글', body: '막혀야 합니다.' },
  }),
  env,
}));
assert.equal(blockedPost.status, 403, 'processing restriction blocks writing');
assert.equal(blockedPost.data.code, 'processing_restricted');
const release = await read(await privacyApi.onRequest({
  request: request('/api/portal/privacy', {
    method: 'POST', cookie: memberA.cookie,
    body: { action: 'create-request', type: 'restriction_release', detail: '처리정지 해제를 요청합니다.' },
  }),
  env,
}));
assert.equal(release.status, 201);
const releaseId = release.data.requests.find((r) => r.type === 'restriction_release').id;
assert.equal((await adminPost({
  action: 'privacy_handle', id: releaseId, status: 'completed', note: '처리정지를 해제했습니다.',
})).status, 200);

// 8) 메일 큐 발송 (당첨 안내 + 내려받기 통지)
const flushed = await adminPost({ action: 'mail_flush' });
assert.equal(flushed.status, 200, `mail flush ${JSON.stringify(flushed.data)}`);
assert.ok(backend.sentMail.some((m) => m.to === winner.email), 'winner mail sent');
assert.ok(backend.sentMail.some((m) => m.to === memberA.email), 'export notice mail sent');
const sentRows = DB.raw.prepare("SELECT recipient, text_body FROM mail_outbox WHERE status = 'sent'").all();
assert.ok(sentRows.length >= 2 && sentRows.every((r) => r.recipient === '' && r.text_body === ''),
  'sent mail body purged');

// 9) 당첨자 탈퇴: 계정 삭제·활동 익명화·당첨자 정보 파기
const withdraw = await read(await auth('withdraw', {
  method: 'POST', cookie: winner.cookie,
  body: { confirm: '탈퇴', password: 'correct-horse-9' },
}));
assert.equal(withdraw.status, 200, `withdraw ${JSON.stringify(withdraw.data)}`);
assert.equal(backend.users.has(winner.email), false, 'auth user deleted');
assert.equal(backend.tables.profiles.some((p) => p.id === winner.userId), false, 'profile cascade deleted');
const purged = DB.raw.prepare('SELECT ciphertext, purged_at FROM winner_info WHERE winner_id = ?').get(winnerRow.id);
assert.equal(purged.ciphertext, null, 'winner info purged on withdraw');
assert.ok(purged.purged_at);
assert.equal(
  DB.raw.prepare('SELECT COUNT(*) AS total FROM campaign_entries WHERE user_id = ?').get(winner.userId).total,
  0,
  'campaign entries deleted on withdraw',
);
const relogin = await read(await auth('login', {
  method: 'POST', body: { email: winner.email, password: 'correct-horse-9' },
}));
assert.equal(relogin.status, 401, 'withdrawn account cannot log in');

// 10) 회귀: WebP EXIF·GIF 주석 제거, 가입 서명 메타데이터 제거, 정상 로그인
{
  const chunk = (name, payload) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, 'ascii'); head.writeUInt32LE(payload.length, 4);
    return Buffer.concat([head, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x2c; // EXIF·XMP·alpha 플래그
  const webpBody = Buffer.concat([
    Buffer.from('WEBP'), chunk('VP8X', vp8x),
    chunk('EXIF', Buffer.from('GPS-37.5-127.0')), chunk('XMP ', Buffer.from('<x:xmpmeta/>')),
  ]);
  const riff = Buffer.alloc(8); riff.write('RIFF'); riff.writeUInt32LE(webpBody.length, 4);
  const cleanedWebp = Buffer.from(mediaApi.stripMetadata(new Uint8Array(Buffer.concat([riff, webpBody])), 'image/webp'));
  assert.ok(!cleanedWebp.includes('GPS-37.5'), 'webp EXIF stripped');
  assert.ok(!cleanedWebp.includes('xmpmeta'), 'webp XMP stripped');
  assert.equal(cleanedWebp.readUInt32LE(4), cleanedWebp.length - 8, 'webp riff size fixed');
  assert.equal(cleanedWebp[20] & 0x0c, 0, 'webp metadata flags cleared');

  const gif = Buffer.concat([
    Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0]),
    Buffer.from([0x21, 0xfe, 5]), Buffer.from('hello'), Buffer.from([0]),
    Buffer.from([0x3b]),
  ]);
  const cleanedGif = Buffer.from(mediaApi.stripMetadata(new Uint8Array(gif), 'image/gif'));
  assert.ok(!cleanedGif.includes('hello'), 'gif comment stripped');
  assert.equal(cleanedGif[cleanedGif.length - 1], 0x3b, 'gif trailer kept');

  assert.equal(backend.users.get(loser.email).metadata.ms_proof, undefined,
    'signup proof never stored in user metadata');
  assert.equal(backend.users.get(loser.email).appMetadata.ms_proof, null,
    'signup proof cleared from app metadata');
  assert.ok(backend.authMail.some((m) => m.kind === '/auth/v1/resend' && m.email === loser.email),
    'confirmation email sent after admin create');
  const normalLogin = await read(await auth('login', {
    method: 'POST', body: { email: loser.email, password: 'correct-horse-9' },
  }));
  assert.equal(normalLogin.status, 200, 'normal password login');
}

// 11) 관리자 회원 관리: 강제 닉네임 변경, 재설정 메일, 탈퇴 처리
{
  const unauth = await read(await adminPortalApi.onRequestPost({
    request: request('/api/admin/portal', {
      method: 'POST',
      body: { action: 'member_handle', userId: loser.userId, decision: 'withdraw', reason: '시험' },
    }),
    env,
  }));
  assert.equal(unauth.status, 401, 'member admin requires admin auth');

  const renamed = await adminPost({
    action: 'member_handle', userId: loser.userId, decision: 'rename',
    nickname: '바뀐닉네임', reason: '부적절한 닉네임',
  });
  assert.equal(renamed.status, 200, `admin rename ${JSON.stringify(renamed.data)}`);
  assert.equal(
    backend.tables.profiles.find((row) => row.id === loser.userId).nickname,
    '바뀐닉네임',
    'admin rename updates profile',
  );

  const reset = await adminPost({
    action: 'member_handle', userId: loser.userId, decision: 'reset_password', reason: '본인 요청',
  });
  assert.equal(reset.status, 200, `admin reset ${JSON.stringify(reset.data)}`);
  assert.ok(!JSON.stringify(reset.data).includes(loser.email), 'reset response hides email');
  assert.ok(backend.authMail.some((m) => m.kind === '/auth/v1/recover' && m.email === loser.email),
    'admin reset sends recovery mail');

  const withdrawn = await adminPost({
    action: 'member_handle', userId: loser.userId, decision: 'withdraw', reason: '운영 정책 위반',
  });
  assert.equal(withdrawn.status, 200, `admin withdraw ${JSON.stringify(withdrawn.data)}`);
  assert.equal(backend.users.has(loser.email), false, 'admin withdraw deletes auth user');
  assert.equal(backend.tables.profiles.some((row) => row.id === loser.userId), false,
    'admin withdraw deletes profile');
}

console.log('fake env e2e ok');
