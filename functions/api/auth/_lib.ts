// 회원 인증 서버 공통 로직.
//
// 구조(보고서 3.1·3.7, 0단계 결정): Supabase Auth가 회원 원본이고,
// 브라우저는 Supabase 공개 API를 직접 부르지 않는다. 모든 가입·로그인은
// 이 서버를 거쳐 연령·일회용 이메일·캡차·속도 제한을 강제하고,
// 토큰은 HttpOnly 쿠키로만 내려간다(localStorage 저장 금지, XSS 탈취 축소).
// SUPABASE_* 환경 변수가 없으면 fail-closed로 회원 기능을 열지 않는다.
// 서버 전용 키(service_role)는 이 서버 환경 변수에만 두고 클라이언트
// 코드·저장소·빌드 산출물에 넣지 않는다.

import { sameOrigin } from '../_origin';
import {
  AGE_CONFIRMATION_VERSION,
  MARKETING_CONSENT_VERSION,
  PRIVACY_VERSION,
  TERMS_VERSION,
  emailNormalizationKey,
} from '../../../src/lib/auth-policy.js';

export interface AuthEnv {
  DB?: any;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  AUTH_RATE_LIMIT_SECRET?: string;
  AUTH_ENABLED?: string;
  AUTH_SITE_ORIGIN?: string;
  AUTH_SIGNUP_PROOF_SECRET?: string;
  // 당첨자 정보 암호화 키(base64 32바이트). 없으면 당첨자 정보 수집을 열지 않는다.
  WINNER_INFO_KEY?: string;
  // 갤러리 이미지 R2 바인딩. 버킷이 연결되기 전에는 업로드를 열지 않는다.
  MEDIA?: any;
  // 개방 게이트에서 함께 검사하는 관리자·운영 비밀값. 회원 기능을
  // 열기 전에 관리자 2단계 인증과 비밀값 분리가 갖춰져야 한다.
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_TOTP_SECRET?: string;
  OPS_CRON_SECRET?: string;
  SOCIAL_LOGIN_ENABLED?: string;
}

const ACCESS_COOKIE = '__Host-ms_access';
const REFRESH_COOKIE = 'ms_refresh';
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

function strongSecretValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 32 && new Set(text).size >= 8;
}

function totpSecretValueOk(value: unknown): boolean {
  return typeof value === 'string'
    && /^[A-Z2-7]+=*$/i.test(value.trim().replace(/\s+/g, ''))
    && value.trim().replace(/[\s=]+/g, '').length >= 26;
}

export function authConfigured(env: AuthEnv): boolean {
  // 자격 증명이 있어도 AUTH_ENABLED를 켜기 전에는 열리지 않는다.
  // 방침 고지 확정과 끝단 시험이 끝난 뒤에만 운영자가 켠다.
  // 출시 점검 대시보드는 표시일 뿐이므로, 보안 핵심 조건은 여기서
  // fail-closed로 강제한다: 가입 서명 강도, 관리자 2단계 인증,
  // 세션 서명 키 분리, 비밀값 재사용 금지, 소셜 로그인 비활성.
  let supabaseHostOk = false;
  try {
    const url = new URL(env.SUPABASE_URL ?? '');
    supabaseHostOk = url.protocol === 'https:' && url.hostname.endsWith('.supabase.co');
  } catch { supabaseHostOk = false; }
  const secrets = [
    env.AUTH_SIGNUP_PROOF_SECRET,
    env.AUTH_RATE_LIMIT_SECRET,
    env.ADMIN_SESSION_SECRET,
    env.OPS_CRON_SECRET,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const secretsSeparated = new Set(secrets).size === secrets.length;
  return Boolean(
    env.AUTH_ENABLED === '1'
    && env.SOCIAL_LOGIN_ENABLED !== '1'
    && supabaseHostOk
    && env.SUPABASE_ANON_KEY
    && env.SUPABASE_SERVICE_ROLE_KEY
    && env.SUPABASE_ANON_KEY !== env.SUPABASE_SERVICE_ROLE_KEY
    && env.TURNSTILE_SECRET_KEY
    && strongSecretValue(env.AUTH_SIGNUP_PROOF_SECRET)
    && (!env.AUTH_RATE_LIMIT_SECRET || strongSecretValue(env.AUTH_RATE_LIMIT_SECRET))
    && (!env.OPS_CRON_SECRET || strongSecretValue(env.OPS_CRON_SECRET))
    && totpSecretValueOk(env.ADMIN_TOTP_SECRET)
    && strongSecretValue(env.ADMIN_SESSION_SECRET)
    && env.ADMIN_SESSION_SECRET !== env.ADMIN_PASSWORD
    && secretsSeparated
    && env.DB,
  );
}

// 관리자 제재처럼 회원 기능 개방 전에도 Supabase 원본을 다뤄야 하는
// 서버 작업용 확인이다. AUTH_ENABLED와 무관하지만, URL·서버 전용 키가
// 없으면 열지 않는다.
export function supabaseAdminConfigured(env: AuthEnv): boolean {
  try {
    const url = new URL(env.SUPABASE_URL ?? '');
    return url.protocol === 'https:'
      && url.hostname.endsWith('.supabase.co')
      && Boolean(env.SUPABASE_SERVICE_ROLE_KEY)
      && Boolean(env.DB);
  } catch {
    return false;
  }
}

export function suspensionActive(status: unknown, suspendedUntil: unknown): boolean {
  if (status !== 'suspended') return false;
  if (!suspendedUntil) return true;
  const until = Date.parse(String(suspendedUntil));
  return !Number.isFinite(until) || until > Date.now();
}

export function authSiteOrigin(env: AuthEnv): string {
  const allowed = ['https://metaspecdaily.com', 'https://www.metaspecdaily.com'];
  return env.AUTH_SITE_ORIGIN && allowed.includes(env.AUTH_SITE_ORIGIN)
    ? env.AUTH_SITE_ORIGIN
    : 'https://metaspecdaily.com';
}

export function json(data: unknown, status = 200, extraHeaders: HeadersInit = []): Response {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(data), { status, headers });
}

export function notConfigured(): Response {
  return json({ error: '회원 기능은 아직 열리지 않았습니다.', code: 'auth_not_configured' }, 503);
}

export function requireSameOrigin(request: Request): Response | null {
  // 인증 POST는 출처 헤더가 없으면 거부한다(브라우저 fetch는 항상 보낸다).
  const origin = request.headers.get('origin');
  if (!origin || !sameOrigin(request)) {
    return json({ error: '허용되지 않은 요청 출처입니다.' }, 403);
  }
  return null;
}

export async function readJson(request: Request): Promise<Record<string, any> | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return null;
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > 16384) return null;
  try {
    const text = await request.text();
    if (text.length > 16384) return null;
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try { return decodeURIComponent(rest.join('=')); } catch { return null; }
    }
  }
  return null;
}

function sessionCookie(name: string, value: string, maxAge: number, path = '/'): string {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function sessionHeaders(session: { access_token: string; refresh_token: string; expires_in?: number }): Array<[string, string]> {
  const accessMaxAge = Math.max(60, Math.min(Number(session.expires_in ?? 3600), 60 * 60 * 24));
  return [
    ['set-cookie', sessionCookie(ACCESS_COOKIE, session.access_token, accessMaxAge)],
    ['set-cookie', sessionCookie(REFRESH_COOKIE, session.refresh_token, REFRESH_MAX_AGE, '/api/auth')],
  ];
}

export function clearSessionHeaders(): Array<[string, string]> {
  return [
    ['set-cookie', sessionCookie(ACCESS_COOKIE, '', 0)],
    ['set-cookie', sessionCookie(REFRESH_COOKIE, '', 0, '/api/auth')],
  ];
}

async function supabaseFetch(env: AuthEnv, path: string, init: RequestInit & { serviceRole?: boolean; accessToken?: string } = {}): Promise<Response> {
  const key = (init.serviceRole ? env.SUPABASE_SERVICE_ROLE_KEY! : env.SUPABASE_ANON_KEY!).trim();
  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  // 새 publishable/secret 키(sb_publishable_/sb_secret_)는 JWT가 아니라
  // Authorization Bearer로 보내면 Auth API가 잘못된 JWT로 거부한다.
  // 새 키는 apikey 헤더로만 보내고, Authorization에는 사용자 액세스
  // 토큰이나 옛 JWT 키(eyJ...)만 싣는다.
  const bearer = init.accessToken ?? (key.startsWith('eyJ') ? key : null);
  if (bearer) headers.set('authorization', `Bearer ${bearer}`);
  else headers.delete('authorization');
  if (init.body) headers.set('content-type', 'application/json');
  const { serviceRole: _ignored, accessToken: _ignored2, ...rest } = init;
  return fetch(`${env.SUPABASE_URL!.trim().replace(/\/$/, '')}${path}`, { ...rest, headers, signal: AbortSignal.timeout(10000) });
}

export async function supabaseJson(env: AuthEnv, path: string, init: RequestInit & { serviceRole?: boolean; accessToken?: string } = {}): Promise<{ status: number; data: any }> {
  const response = await supabaseFetch(env, path, init);
  const text = await response.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: response.status, data };
}

export async function verifyTurnstile(env: AuthEnv, request: Request, token: unknown, expectedAction?: string): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY || typeof token !== 'string' || !token || token.length > 4096) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY);
  form.append('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.append('remoteip', ip);
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form, signal: AbortSignal.timeout(10000) });
    const data: any = await response.json();
    if (data?.success !== true) return false;
    if (expectedAction && data.action !== expectedAction) return false;
    const hostname = String(data.hostname ?? '');
    return ['metaspecdaily.com', 'www.metaspecdaily.com', 'localhost'].includes(hostname);
  } catch {
    return false;
  }
}

// 속도 제한: IP·계정 병행(보고서 4장). 키는 원문이 아니라 HMAC 해시로 저장하고
// 짧게 보관한다. D1이 없으면 제한을 강제할 수 없으므로 fail-closed 한다.
async function rateKey(env: AuthEnv, scope: string, value: string): Promise<string> {
  const secret = env.AUTH_RATE_LIMIT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || 'metaspec-auth';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${scope}:${value}`));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 같은 isolate에서 속도 제한 테이블 존재 확인을 매 요청 반복하지 않는다.
// 테이블은 마이그레이션 0009가 만들며, 확인에 실패하면 캐시를 버려
// 다음 요청에서 다시 확인한다(fail-closed 유지).
const rateTableReady = new WeakMap<object, Promise<boolean>>();
let lastRateCleanupAt = 0;

async function ensureRateTable(env: AuthEnv): Promise<boolean> {
  if (!env.DB) return false;
  const cached = rateTableReady.get(env.DB);
  if (cached) return cached;
  const pending = (async () => {
    try {
      await env.DB.prepare(
        'CREATE TABLE IF NOT EXISTS auth_rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL)',
      ).run();
      return true;
    } catch {
      rateTableReady.delete(env.DB);
      return false;
    }
  })();
  rateTableReady.set(env.DB, pending);
  return pending;
}

// 원자적 소비: 먼저 증가시키고 판정해 병렬 요청 경합으로 한도를 넘지 못하게 한다.
export async function consumeRateLimit(
  env: AuthEnv,
  entries: Array<{ scope: string; value: string; limit: number; windowSeconds: number }>,
): Promise<{ ok: boolean; unavailable?: boolean }> {
  if (!(await ensureRateTable(env))) return { ok: false, unavailable: true };
  const now = Math.floor(Date.now() / 1000);
  try {
    // 만료 행 정리는 판정에 영향을 주지 않으므로 매 요청 하지 않고
    // isolate당 시간에 한 번만 한다.
    if (now - lastRateCleanupAt >= 3600) {
      lastRateCleanupAt = now;
      await env.DB.prepare('DELETE FROM auth_rate_limits WHERE window_start < ?').bind(now - 86400).run();
    }
    // 키 계산은 병렬로 하되 소비 판정은 순서대로 한다. 앞 제한에 걸린
    // 요청이 뒤 제한(이메일)까지 소모해 남의 가입을 막지 않게 하기 위해서다.
    const keys = await Promise.all(entries.map((entry) => rateKey(env, entry.scope, entry.value)));
    for (const [index, entry] of entries.entries()) {
      const key = keys[index];
      const row = await env.DB.prepare(
        `INSERT INTO auth_rate_limits (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
           window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
         RETURNING count`,
      ).bind(key, now, now - entry.windowSeconds, now - entry.windowSeconds, now).first();
      if (!row || Number(row.count) > entry.limit) return { ok: false };
    }
    return { ok: true };
  } catch {
    return { ok: false, unavailable: true };
  }
}

export async function peekRateCount(env: AuthEnv, scope: string, value: string, windowSeconds: number): Promise<number> {
  if (!(await ensureRateTable(env))) return Number.MAX_SAFE_INTEGER;
  const now = Math.floor(Date.now() / 1000);
  try {
    const key = await rateKey(env, scope, value);
    const row = await env.DB.prepare('SELECT count, window_start FROM auth_rate_limits WHERE key = ?').bind(key).first();
    if (!row || now - Number(row.window_start) >= windowSeconds) return 0;
    return Number(row.count);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export async function clearRateLimit(
  env: AuthEnv,
  entries: Array<{ scope: string; value: string }>,
): Promise<void> {
  if (!(await ensureRateTable(env))) return;
  for (const entry of entries) {
    const key = await rateKey(env, entry.scope, entry.value);
    await env.DB.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key).run().catch(() => null);
  }
}

export interface RateLimitStatus {
  count: number;
  limit: number;
  remaining: number;
  blocked: boolean;
  windowStart: number | null;
  resetAt: number | null;
}

// 관리자 화면용 조회. 원문 이메일·IP는 저장돼 있지 않으므로 관리자가
// 입력한 값으로 같은 HMAC 키를 만들어 현재 창 상태만 읽는다.
export async function rateLimitStatus(
  env: AuthEnv,
  scope: string,
  value: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitStatus | null> {
  if (!(await ensureRateTable(env))) return null;
  const now = Math.floor(Date.now() / 1000);
  try {
    const key = await rateKey(env, scope, value);
    const row = await env.DB.prepare('SELECT count, window_start FROM auth_rate_limits WHERE key = ?').bind(key).first();
    if (!row || now - Number(row.window_start) >= windowSeconds) {
      return { count: 0, limit, remaining: limit, blocked: false, windowStart: null, resetAt: null };
    }
    const count = Number(row.count);
    const windowStart = Number(row.window_start);
    return {
      count,
      limit,
      remaining: Math.max(0, limit - count),
      blocked: count >= limit,
      windowStart,
      resetAt: windowStart + windowSeconds,
    };
  } catch {
    return null;
  }
}

// 관리자 초기화. 지운 행 수를 돌려줘 실제로 제한이 있었는지 알 수 있게 한다.
export async function resetRateLimit(
  env: AuthEnv,
  entries: Array<{ scope: string; value: string }>,
): Promise<number | null> {
  if (!(await ensureRateTable(env))) return null;
  let deleted = 0;
  try {
    for (const entry of entries) {
      const key = await rateKey(env, entry.scope, entry.value);
      const result = await env.DB.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key).run();
      deleted += Number(result?.meta?.changes ?? 0);
    }
    return deleted;
  } catch {
    return null;
  }
}

export function clientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? 'unknown';
}

export interface MemberSession {
  user: { id: string; email: string; emailVerified: boolean; createdAt: string | null; lastSignInAt: string | null };
  profile: { nickname: string; status: string; nicknameChangedAt: string | null; suspendedUntil: string | null } | null;
  marketingConsent: boolean;
  processingRestricted: boolean;
  role: string;
  refreshed?: { access_token: string; refresh_token: string; expires_in?: number };
}

async function fetchUser(env: AuthEnv, accessToken: string): Promise<any | null> {
  const { status, data } = await supabaseJson(env, '/auth/v1/user', { accessToken });
  return status === 200 && data?.id ? data : null;
}

export async function refreshSession(env: AuthEnv, refreshToken: string): Promise<any | null> {
  const { status, data } = await supabaseJson(env, '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  return status === 200 && data?.access_token ? data : null;
}

// 쿠키 세션을 검증한다. 만료된 액세스 토큰은 리프레시 토큰 회전으로 갱신한다.
export async function currentMember(env: AuthEnv, request: Request): Promise<MemberSession | null> {
  if (!authConfigured(env)) return null;
  let accessToken = cookieValue(request, ACCESS_COOKIE);
  let refreshed: MemberSession['refreshed'];
  let user = accessToken ? await fetchUser(env, accessToken) : null;
  if (!user) {
    const refreshToken = cookieValue(request, REFRESH_COOKIE);
    if (!refreshToken) return null;
    const session = await refreshSession(env, refreshToken);
    if (!session) return null;
    accessToken = session.access_token;
    refreshed = session;
    user = session.user ?? (await fetchUser(env, accessToken));
    if (!user?.id) return null;
  }
  const profileResult = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=nickname,status,nickname_changed_at,suspended_until`,
    { serviceRole: true },
  );
  if (profileResult.status >= 300 || !Array.isArray(profileResult.data)) return null;
  const profileRow = profileResult.data[0] ?? null;
  const profile = profileRow
    ? {
        nickname: String(profileRow.nickname),
        status: String(profileRow.status),
        nicknameChangedAt: profileRow.nickname_changed_at ?? null,
        suspendedUntil: profileRow.suspended_until ?? null,
      }
    : null;
  if (profile && profile.status !== 'active') {
    const expiredSuspension = profile.status === 'suspended'
      && Boolean(profile.suspendedUntil)
      && !suspensionActive(profile.status, profile.suspendedUntil);
    if (!expiredSuspension) return null;
    // 기간이 끝난 제재만 되돌린다. 탈퇴 등 다른 비활성 상태는 복원하지 않는다.
    // 읽은 종료 시각을 조건으로 붙여, 그 사이 재제재가 걸렸으면 덮어쓰지 않는다.
    const restored = await supabaseJson(
      env,
      `/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&status=eq.suspended&suspended_until=eq.${encodeURIComponent(profile.suspendedUntil!)}`,
      {
        method: 'PATCH',
        serviceRole: true,
        headers: { prefer: 'return=representation' },
        body: JSON.stringify({ status: 'active', suspended_until: null, suspension_reason: null, updated_at: new Date().toISOString() }),
      },
    ).catch(() => null);
    if (!restored || restored.status >= 300 || !Array.isArray(restored.data) || restored.data.length !== 1) {
      return null;
    }
    profile.status = 'active';
    profile.suspendedUntil = null;
  }
  const roleResult = await supabaseJson(
    env,
    `/rest/v1/user_roles?user_id=eq.${encodeURIComponent(user.id)}&select=role`,
    { serviceRole: true },
  );
  if (roleResult.status >= 300 || !Array.isArray(roleResult.data)) return null;
  const role = roleResult.data[0]?.role ? String(roleResult.data[0].role) : 'member';
  const consentResult = await supabaseJson(
    env,
    `/rest/v1/consents?user_id=eq.${encodeURIComponent(user.id)}&consent_type=eq.marketing_email&select=agreed,withdrawn_at&order=created_at.desc&limit=1`,
    { serviceRole: true },
  );
  if (consentResult.status >= 300 || !Array.isArray(consentResult.data)) return null;
  const consentRow = consentResult.data[0] ?? null;
  const marketingConsent = Boolean(consentRow?.agreed && !consentRow?.withdrawn_at);
  // 처리정지 상태는 D1에 있다. 테이블이 아직 없으면 정지 아님으로 보되,
  // 권리 요구 접수 시점에 스키마가 보장되므로 완료된 정지는 반드시 남는다.
  let processingRestricted = false;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_privacy_controls (
      user_id TEXT PRIMARY KEY, processing_restricted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
    const control = await env.DB.prepare(
      'SELECT processing_restricted FROM member_privacy_controls WHERE user_id = ?',
    ).bind(user.id).first();
    processingRestricted = Number(control?.processing_restricted ?? 0) === 1;
  } catch {
    // 정지 여부를 확인할 수 없으면 회원 행동을 열지 않는다(fail-closed).
    return null;
  }
  return {
    user: {
      id: String(user.id),
      email: String(user.email ?? ''),
      emailVerified: Boolean(user.email_confirmed_at),
      createdAt: user.created_at ?? null,
      lastSignInAt: user.last_sign_in_at ?? null,
    },
    profile,
    marketingConsent,
    processingRestricted,
    role,
    refreshed,
  };
}

// 주요 행동(글쓰기·사전예약·이벤트) 서버 강제 지점. 화면 숨김에 의존하지 않는다.
export async function requireMember(
  env: AuthEnv,
  request: Request,
  options: { emailVerified?: boolean; allowRestricted?: boolean } = {},
): Promise<{ member: MemberSession } | { response: Response }> {
  const member = await currentMember(env, request);
  if (!member) return { response: json({ error: '로그인이 필요합니다.', code: 'login_required' }, 401) };
  if (!member.profile) return { response: json({ error: '회원 정보가 완성되지 않았습니다. 운영자에게 문의하세요.', code: 'profile_incomplete' }, 403) };
  if (member.processingRestricted && !options.allowRestricted) {
    return { response: json({ error: '개인정보 처리정지 중입니다. 설정에서 해제 요구를 접수하거나 탈퇴할 수 있습니다.', code: 'processing_restricted' }, 403) };
  }
  if (options.emailVerified && !member.user.emailVerified) {
    return { response: json({ error: '이메일 인증을 마친 회원만 할 수 있습니다.', code: 'email_verification_required' }, 403) };
  }
  return { member };
}

// 제공자 오류를 관리자 감사 로그에 남길 짧은 코드로 줄인다.
// 이메일·비밀번호·토큰 같은 원문은 남기지 않는다.
export function providerErrorCode(data: any): string {
  const raw = String(data?.code ?? data?.error_code ?? data?.error ?? data?.msg ?? data?.message ?? 'unknown');
  return raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'unknown';
}

// PostgREST 오류 본문에서 고유 제약 이름만 뽑는다. 값 원문은 남기지 않는다.
export function providerConstraint(data: any): string {
  const text = `${data?.details ?? ''} ${data?.message ?? ''}`;
  const match = text.match(/constraint "([a-z0-9_]+)"/i)
    ?? text.match(/unique index "([a-z0-9_]+)"/i)
    ?? text.match(/Key \(([a-z0-9_]+)\)=/i);
  return (match?.[1] ?? 'unknown_constraint').toLowerCase().slice(0, 80);
}

export async function createMemberRecords(
  env: AuthEnv,
  userId: string,
  input: { email: string; nickname: string; marketingConsent: boolean },
): Promise<{ ok: boolean; stage?: string; status?: number; code?: string; constraint?: string }> {
  const now = new Date().toISOString();
  // 프로필·연령·동의 기록은 모두 auth 사용자 ID만 참조하고 서로를
  // 참조하지 않으므로 병렬로 넣는다. 순차 삽입은 가입 응답을 외부
  // 왕복 5회만큼 늦췄다. 하나라도 실패하면 전부 끝난 뒤 정리한다.
  // 가입 트리거가 같은 id의 프로필 행을 먼저 만들었으면 id 기준
  // upsert로 서버가 검증한 값을 채운다. 다른 사용자의 닉네임과
  // 겹치면 nickname_key 고유 제약이 그대로 23505를 낸다.
  const consentRows = [
    {
      user_id: userId, consent_type: 'terms', version: TERMS_VERSION,
      agreed: true, agreed_at: now, withdrawn_at: null, created_at: now,
    },
    {
      user_id: userId, consent_type: 'privacy', version: PRIVACY_VERSION,
      agreed: true, agreed_at: now, withdrawn_at: null, created_at: now,
    },
    {
      user_id: userId,
      consent_type: 'marketing_email',
      version: MARKETING_CONSENT_VERSION,
      agreed: input.marketingConsent,
      agreed_at: input.marketingConsent ? now : null,
      withdrawn_at: input.marketingConsent ? null : now,
      created_at: now,
    },
  ];
  const jobs: Array<{ stage: string; run: () => Promise<{ status: number; data: any }> }> = [
    {
      stage: 'profile',
      run: () => supabaseJson(env, '/rest/v1/profiles?on_conflict=id', {
        method: 'POST',
        serviceRole: true,
        headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          id: userId,
          nickname: input.nickname,
          nickname_key: input.nickname.toLowerCase(),
          email_normalization_key: emailNormalizationKey(input.email),
          status: 'active',
          created_at: now,
          updated_at: now,
        }),
      }),
    },
    {
      stage: 'age_check',
      run: () => supabaseJson(env, '/rest/v1/age_checks', {
        method: 'POST',
        serviceRole: true,
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({
          user_id: userId,
          minimum_age: 14,
          confirmed: true,
          confirmation_version: AGE_CONFIRMATION_VERSION,
          checked_at: now,
        }),
      }),
    },
    // PostgREST 일괄 삽입은 객체 키가 조금이라도 다르면 PGRST102로
    // 전체를 거부한 전례가 있어 동의 기록은 한 건씩 넣되 병렬로 보낸다.
    ...consentRows.map((row) => ({
      stage: 'consents',
      run: () => supabaseJson(env, '/rest/v1/consents', {
        method: 'POST',
        serviceRole: true,
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify(row),
      }),
    })),
  ];
  const attempts = await Promise.all(jobs.map(async (job) => {
    try {
      return { stage: job.stage, result: await job.run() };
    } catch {
      return { stage: job.stage, result: { status: 0, data: null } };
    }
  }));
  const failed = attempts.find((attempt) => attempt.result.status >= 300 || attempt.result.status === 0);
  if (failed) {
    await deleteMemberRecords(env, userId).catch(() => null);
    return {
      ok: false,
      stage: failed.stage,
      status: failed.result.status,
      code: providerErrorCode(failed.result.data),
      constraint: providerConstraint(failed.result.data),
    };
  }
  return { ok: true };
}

// 회원 기록 행만 지운다. 외래 키가 cascade가 아닌 스키마에서도
// 사용자 삭제가 막히지 않게 롤백 전에 먼저 정리한다.
export async function deleteMemberRecords(env: AuthEnv, userId: string): Promise<void> {
  const id = encodeURIComponent(userId);
  // 네 테이블 모두 auth 사용자만 참조하므로 병렬로 지운다.
  await Promise.all([
    `/rest/v1/consents?user_id=eq.${id}`,
    `/rest/v1/age_checks?user_id=eq.${id}`,
    `/rest/v1/user_roles?user_id=eq.${id}`,
    `/rest/v1/profiles?id=eq.${id}`,
  ].map((path) => supabaseJson(env, path, { method: 'DELETE', serviceRole: true }).catch(() => null)));
}

export async function deleteAuthUser(env: AuthEnv, userId: string): Promise<boolean> {
  await deleteMemberRecords(env, userId).catch(() => null);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await supabaseJson(env, `/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      serviceRole: true,
    }).catch(() => null);
    if (result && (result.status < 300 || result.status === 404)) {
      // 삭제 응답만 믿지 않고 실제로 사라졌는지 확인한다.
      const check = await supabaseJson(env, `/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        serviceRole: true,
      }).catch(() => null);
      if (!check || check.status === 404) return true;
    }
  }
  return false;
}

// 가입 서명. 공개 API 직접 가입은 이 서명을 만들 수 없어 훅이 거부하고,
// 메타스펙 서버 가입은 service_role Admin API로만 계정을 만든다.
export async function signupProof(env: AuthEnv, email: string, nickname: string): Promise<string> {
  // 10분 만료를 서명에 묶는다. 메타데이터에 남은 서명을 나중에 재사용해
  // 프로필 없는 계정을 만드는 경로를 막는다(훅이 만료를 함께 검증).
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  const message = `${email}|${nickname}|${AGE_CONFIRMATION_VERSION}|${TERMS_VERSION}|${expiresAt}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.AUTH_SIGNUP_PROOF_SECRET!.trim()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${expiresAt}.${hex}`;
}

export async function auditLog(env: AuthEnv, action: string, userId: string | null, result: string): Promise<void> {
  // 비밀번호·토큰·이메일 원문은 남기지 않는다.
  await supabaseJson(env, '/rest/v1/audit_logs', {
    method: 'POST',
    serviceRole: true,
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ action, user_id: userId, result }),
  }).catch(() => null);
}

// 회원 탈퇴 정리. 본인 탈퇴와 관리자 탈퇴 처리가 같은 경로를 쓴다.
// 먼저 계정을 잠그고, 활동 기록의 작성자 연결을 끊고, 인증 사용자를 지운다.
export async function withdrawMember(
  env: AuthEnv,
  userId: string,
  nickname: string,
  previousStatus = 'active',
): Promise<{ ok: boolean; stage: 'lock' | 'anonymize' | 'delete' | 'done' }> {
  const locked = await supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    serviceRole: true,
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ status: 'withdrawn', updated_at: new Date().toISOString() }),
  });
  if (locked.status >= 300) return { ok: false, stage: 'lock' };
  if (env.DB) {
    // 새 테이블이 아직 없는 운영 DB에서도 탈퇴가 실패하지 않게 먼저 보장한다.
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_interest_games (
      user_id TEXT NOT NULL, game_slug TEXT NOT NULL, game_name TEXT NOT NULL DEFAULT '',
      release_alert INTEGER NOT NULL DEFAULT 0, alert_enabled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, game_slug))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', href TEXT NOT NULL,
      dedupe_key TEXT NOT NULL, read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, dedupe_key))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS privacy_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, nickname TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'received',
      admin_note TEXT NOT NULL DEFAULT '', due_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), resolved_at TEXT)`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS mail_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT, dedupe_key TEXT NOT NULL UNIQUE,
      user_id TEXT, kind TEXT NOT NULL, recipient TEXT NOT NULL,
      subject TEXT NOT NULL, text_body TEXT NOT NULL, html_body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      claimed_at TEXT, last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), sent_at TEXT)`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_privacy_controls (
      user_id TEXT PRIMARY KEY, processing_restricted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_profile_images (
      user_id TEXT PRIMARY KEY, public_token TEXT NOT NULL UNIQUE, r2_key TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_profile_covers (
      user_id TEXT PRIMARY KEY, public_token TEXT NOT NULL UNIQUE, r2_key TEXT NOT NULL UNIQUE,
      content_type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_public_profiles (
      user_id TEXT PRIMARY KEY, bio TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL DEFAULT '',
      link_label TEXT NOT NULL DEFAULT '', cover_style TEXT NOT NULL DEFAULT 'charcoal',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_guestbook (
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL, author_id TEXT,
      author_nickname TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'published', created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_xp_events (
      event_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL,
      xp INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => null);
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS member_badges (
      user_id TEXT NOT NULL, badge_key TEXT NOT NULL,
      earned_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (user_id, badge_key))`).run().catch(() => null);
    const statements = [
      ['UPDATE portal_posts SET author_id = NULL, author_nickname = ? WHERE author_id = ?', ['탈퇴한 회원', userId]],
      ['UPDATE portal_comments SET author_id = NULL, author_nickname = ? WHERE author_id = ?', ['탈퇴한 회원', userId]],
      ['DELETE FROM portal_reactions WHERE user_id = ?', [userId]],
      ['DELETE FROM campaign_entries WHERE user_id = ?', [userId]],
      ['DELETE FROM member_interest_games WHERE user_id = ?', [userId]],
      ['DELETE FROM member_notifications WHERE user_id = ?', [userId]],
      ['DELETE FROM member_profile_images WHERE user_id = ?', [userId]],
      ['DELETE FROM member_profile_covers WHERE user_id = ?', [userId]],
      ['DELETE FROM member_public_profiles WHERE user_id = ?', [userId]],
      ['DELETE FROM member_guestbook WHERE owner_id = ?', [userId]],
      ["UPDATE member_guestbook SET author_id = NULL, author_nickname = '탈퇴한 회원' WHERE author_id = ?", [userId]],
      ['DELETE FROM member_xp_events WHERE user_id = ?', [userId]],
      ['DELETE FROM member_badges WHERE user_id = ?', [userId]],
      ['DELETE FROM privacy_requests WHERE user_id = ?', [userId]],
      ['DELETE FROM member_privacy_controls WHERE user_id = ?', [userId]],
      ['DELETE FROM mail_outbox WHERE user_id = ?', [userId]],
      // 타인 알림에 복사된 본인 닉네임도 탈퇴 표기로 바꾼다.
      ["UPDATE member_notifications SET body = replace(body, ?, '탈퇴한 회원') WHERE user_id != ?",
        [nickname ?? '', userId]],
      ['UPDATE portal_reports SET reporter_id = NULL WHERE reporter_id = ?', [userId]],
      // 탈퇴한 당첨자 정보 암호문과 업로드 연결을 남기지 않는다.
      [`UPDATE winner_info SET ciphertext = NULL, iv = NULL, purged_at = datetime('now')
        WHERE winner_id IN (SELECT id FROM campaign_winners WHERE user_id = ?)`, [userId]],
      ["UPDATE campaign_winners SET nickname = '탈퇴한 회원', status = CASE WHEN status IN ('selected','reserve','info_submitted') THEN 'forfeited' ELSE status END WHERE user_id = ?", [userId]],
      ["UPDATE portal_media SET status = 'deleted' WHERE owner_id = ? AND status = 'uploaded'", [userId]],
    ] as const;
    // 미첨부 업로드의 R2 객체도 지운다. 실패하면 키를 남겨 고아 정리가 재시도한다.
    if (env.MEDIA && typeof env.MEDIA.delete === 'function') {
      const mediaRows = await env.DB.prepare(
        "SELECT id, r2_key FROM portal_media WHERE owner_id = ? AND status = 'uploaded'",
      ).bind(userId).all().catch(() => null);
      const profileImage = await env.DB.prepare('SELECT r2_key FROM member_profile_images WHERE user_id = ?').bind(userId).first().catch(() => null);
      if (profileImage?.r2_key) await env.MEDIA.delete(profileImage.r2_key).catch(() => null);
      const profileCover = await env.DB.prepare('SELECT r2_key FROM member_profile_covers WHERE user_id = ?').bind(userId).first().catch(() => null);
      if (profileCover?.r2_key) await env.MEDIA.delete(profileCover.r2_key).catch(() => null);
      for (const row of mediaRows?.results ?? []) {
        const deleted = await env.MEDIA.delete(row.r2_key).then(() => true).catch(() => false);
        if (deleted) {
          await env.DB.prepare('UPDATE portal_media SET r2_key = ? WHERE id = ?')
            .bind(`deleted/${row.id}`, row.id).run().catch(() => null);
        }
      }
    }
    let anonymized = true;
    for (const [sql, binds] of statements) {
      const result = await env.DB.prepare(sql).bind(...binds).run().catch(() => null);
      if (!result) anonymized = false;
    }
    if (!anonymized) {
      await supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH', serviceRole: true, headers: { prefer: 'return=minimal' },
        body: JSON.stringify({ status: previousStatus, updated_at: new Date().toISOString() }),
      }).catch(() => null);
      return { ok: false, stage: 'anonymize' };
    }
  }
  const deleted = await deleteAuthUser(env, userId);
  return deleted ? { ok: true, stage: 'done' } : { ok: false, stage: 'delete' };
}
