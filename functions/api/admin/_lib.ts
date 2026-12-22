/* MetaSpec Editorial Admin: shared auth, CSRF and permission helpers. Reader APIs are untouched. */
export type AdminRole = "admin" | "editor" | "reviewer";
export interface AdminEnv {
  DB?: any;
  ADMIN_TOTP_SECRET?: string;
  EDITORIAL_DB?: any;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_EMAIL?: string;
  ADMIN_EDITOR_EMAILS?: string;
  ADMIN_REVIEWER_EMAILS?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_DRAFT_MODEL?: string;
}
export interface Session { sub: string; role: AdminRole; exp: number; jti: string; mfa?: boolean; authAt?: number; via?: "password" | "member"; }
export const SESSION_COOKIE = "metaspec_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8;
const ROLE_RANK: Record<AdminRole, number> = { reviewer: 1, editor: 2, admin: 3 };

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });
}
export function fail(status: number, error: string, detail?: string): Response {
  return json(detail ? { ok: false, error, detail } : { ok: false, error }, status);
}
export async function readJson(request: Request): Promise<any> {
  if (!(request.headers.get("content-type") || "").includes("application/json")) return null;
  try {
    const parsed = await request.json();
    /* 이중 인코딩된 본문(JSON 문자열)은 한 번 더 풀어 객체로 돌려준다. */
    if (typeof parsed === "string") {
      try { const inner = JSON.parse(parsed); return inner && typeof inner === "object" ? inner : null; } catch { return null; }
    }
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch { return null; }
}
function secretOf(env: AdminEnv): string { return env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || ""; }
export function totpConfigured(env: AdminEnv): boolean {
  return Boolean(env.ADMIN_TOTP_SECRET && env.ADMIN_TOTP_SECRET.trim());
}
// 2단계 인증을 켠 구성에서는 세션 서명 키가 비밀번호와 달라야 한다.
// 같으면 비밀번호만 아는 사람이 mfa 클레임을 위조할 수 있다.
export function adminMfaConfigError(env: AdminEnv): string | null {
  if (!totpConfigured(env)) return null;
  if (!env.ADMIN_SESSION_SECRET || env.ADMIN_SESSION_SECRET === env.ADMIN_PASSWORD) {
    return "ADMIN_TOTP_SECRET를 쓸 때는 비밀번호와 다른 ADMIN_SESSION_SECRET를 함께 등록하세요.";
  }
  return null;
}
const encoder = new TextEncoder();
function b64url(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function b64urlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}
async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message))));
}
async function sha256(value: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const pair = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < pair[0].length; i += 1) diff |= pair[0].charCodeAt(i) ^ pair[1].charCodeAt(i);
  return diff === 0;
}
export async function csrfFor(env: AdminEnv, session: Session): Promise<string> {
  return hmac(secretOf(env), "csrf:" + session.jti);
}
export async function createSession(env: AdminEnv, sub: string, role: AdminRole, mfa = false) {
  const session: Session = { sub, role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS, jti: crypto.randomUUID(), mfa, authAt: Math.floor(Date.now() / 1000) };
  const payload = b64url(encoder.encode(JSON.stringify(session)));
  const token = payload + "." + (await hmac(secretOf(env), payload));
  return { token, csrfToken: await csrfFor(env, session), session };
}
/* 슬라이딩 갱신: 관리자 페이지를 열거나 열어 둔 채 주기적으로
   확인할 때 만료를 다시 8시간 뒤로 민다. jti를 유지하므로 CSRF
   토큰이 바뀌지 않아 진행 중인 화면이 깨지지 않는다. 예전에는
   로그인 시점부터 8시간 고정이라 밤에 로그인하고 아침에 수정
   요청을 누르면 인증에서 막혀 차단 사유가 그대로 남았다. */
export async function refreshSession(env: AdminEnv, current: Session) {
  const session: Session = { ...current, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS };
  const payload = b64url(encoder.encode(JSON.stringify(session)));
  const token = payload + "." + (await hmac(secretOf(env), payload));
  return { token, csrfToken: await csrfFor(env, session), session };
}
export function sessionCookie(token: string): string {
  return SESSION_COOKIE + "=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + SESSION_TTL_SECONDS;
}
export function clearSessionCookie(): string {
  return SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0";
}
function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const bits = part.trim().split("=");
    if (bits[0] === name) return bits.slice(1).join("=");
  }
  return null;
}
export async function readSession(request: Request, env: AdminEnv): Promise<Session | null> {
  const secret = secretOf(env);
  const token = cookieValue(request, SESSION_COOKIE);
  if (!secret || !token) return null;
  const bits = token.split(".");
  if (bits.length !== 2) return null;
  if (!(await timingSafeEqual(bits[1], await hmac(secret, bits[0])))) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(b64urlDecode(bits[0]))) as Session;
    if (!session.sub || !(session.role in ROLE_RANK) || !session.jti) return null;
    if (session.exp <= Math.floor(Date.now() / 1000)) return null;
    // 슬라이딩 갱신과 별개로 로그인 후 24시간이 지나면 다시 로그인한다.
    if (!session.authAt || Math.floor(Date.now() / 1000) - session.authAt > 60 * 60 * 24) return null;
    return session;
  } catch { return null; }
}
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  return !fetchSite || fetchSite === "same-origin" || fetchSite === "none";
}
export interface AuthorizeOptions { minRole?: AdminRole; csrf?: boolean; }

const emailList = (value: unknown): string[] =>
  typeof value === "string" ? value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean) : [];

/* 회원 계정 연동: 이메일 인증을 마친 회원이면서 서버 설정 이메일 목록
   (ADMIN_EMAIL·ADMIN_EDITOR_EMAILS·ADMIN_REVIEWER_EMAILS)에 있거나
   user_roles 역할이 operator·admin인 경우에만 관리자 권한을 준다.
   권한 부여는 서버 설정과 DB 역할로만 하며 회원이 스스로 얻을 수 없다. */
async function memberAdminSession(env: AdminEnv, request: Request): Promise<{ session: Session | null; reason?: string }> {
  try {
    const { currentMember } = await import("../auth/_lib");
    const member = await currentMember(env as any, request);
    if (!member) return { session: null, reason: "회원 로그인이 돼 있지 않습니다. 운영자 이메일로 회원 로그인한 뒤 다시 열어 주세요." };
    if (!member.profile) return { session: null, reason: "회원 정보가 완성되지 않은 계정입니다." };
    if (!member.user.emailVerified) return { session: null, reason: "이메일 인증을 마치지 않은 회원 계정입니다. 인증 메일을 확인해 주세요." };
    const email = String(member.user.email ?? "").trim().toLowerCase();
    let role: AdminRole | null = null;
    if (member.role === "operator" || member.role === "admin") role = "admin";
    else if (email && email === String(env.ADMIN_EMAIL || "").trim().toLowerCase()) role = "admin";
    else if (email && emailList(env.ADMIN_EDITOR_EMAILS).includes(email)) role = "editor";
    else if (email && emailList(env.ADMIN_REVIEWER_EMAILS).includes(email)) role = "reviewer";
    if (!role) return { session: null, reason: "지금 로그인한 회원 계정에는 운영자 권한이 없습니다. 운영자로 지정한 이메일 계정으로 로그인해 주세요." };
    return { session: {
      sub: email || member.profile?.nickname || member.user.id,
      role,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      jti: "member:" + member.user.id,
      mfa: false,
      authAt: Math.floor(Date.now() / 1000),
      via: "member",
    } };
  } catch { return { session: null }; }
}

/* Gate for every /api/admin handler. Returns session, or a Response to return as-is. */
export async function authorize(context: any, options: AuthorizeOptions = {}): Promise<Session | Response> {
  const env = context.env as AdminEnv;
  const request = context.request as Request;
  let session = env.ADMIN_PASSWORD ? await readSession(request, env) : null;
  if (session) {
    // 2단계 인증 비밀값이 등록되면 코드 없이 만든 옛 세션은 모두 무효다.
    const mfaConfigError = adminMfaConfigError(env);
    if (mfaConfigError) return fail(503, "admin_mfa_not_configured", mfaConfigError);
    if (totpConfigured(env) && session.mfa !== true) session = null;
  }
  // 비밀번호+OTP 세션이 없으면 권한 있는 회원 로그인으로 들어갈 수 있다.
  let memberReason: string | undefined;
  if (!session) { const viaMember = await memberAdminSession(env, request); session = viaMember.session; memberReason = viaMember.reason; }
  if (!session) {
    if (!env.ADMIN_PASSWORD) return fail(503, "admin_not_configured", "ADMIN_PASSWORD 환경변수가 설정되지 않았습니다.");
    return fail(401, "unauthorized", memberReason || "관리자 로그인이 필요합니다.");
  }
  const minRole = options.minRole || "reviewer";
  if (ROLE_RANK[session.role] < ROLE_RANK[minRole]) return fail(403, "forbidden", "이 작업에는 " + minRole + " 이상 권한이 필요합니다.");
  const needsCsrf = options.csrf ?? request.method !== "GET";
  if (needsCsrf) {
    if (!sameOrigin(request)) return fail(403, "csrf_failed", "교차 출처 요청은 허용되지 않습니다.");
    const presented = request.headers.get("x-csrf-token") || "";
    if (!presented || !(await timingSafeEqual(presented, await csrfFor(env, session)))) {
      return fail(403, "csrf_failed", "CSRF 토큰이 없거나 올바르지 않습니다.");
    }
  }
  return session;
}

async function adminSecurityTables(env: AdminEnv): Promise<boolean> {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS admin_login_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, window_start INTEGER NOT NULL)",
    ).run();
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS admin_totp_used (counter INTEGER PRIMARY KEY, used_at INTEGER NOT NULL)",
    ).run();
    return true;
  } catch { return false; }
}

async function loginLimitKey(env: AdminEnv, scope: string, value: string): Promise<string> {
  return sha256(secretOf(env) + ":" + scope + ":" + value);
}

// 로그인 시도 제한. D1이 있으면 원자적으로 세고, 없으면 비밀번호만으로
// 여는 기존 구성에서는 지연으로만 버틴다. 2단계 인증이 켜진 구성에서는
// 호출자가 D1 부재를 설정 오류로 막아야 한다(코드 재사용 방지 기록 필요).
export async function consumeAdminLoginLimit(env: AdminEnv, ip: string, email: string): Promise<{ ok: boolean; unavailable?: boolean }> {
  if (!(await adminSecurityTables(env))) return totpConfigured(env) ? { ok: false, unavailable: true } : { ok: true };
  const now = Math.floor(Date.now() / 1000);
  const entries = [
    { key: await loginLimitKey(env, "pair", ip + "|" + email), limit: 10, window: 900 },
    { key: await loginLimitKey(env, "ip", ip), limit: 40, window: 900 },
    { key: await loginLimitKey(env, "global", "admin-login"), limit: 100, window: 3600 },
  ];
  try {
    await env.DB.prepare("DELETE FROM admin_login_limits WHERE window_start < ?").bind(now - 86400).run();
    for (const entry of entries) {
      const row = await env.DB.prepare(
        `INSERT INTO admin_login_limits (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
           window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
         RETURNING count`,
      ).bind(entry.key, now, now - entry.window, now - entry.window, now).first();
      if (!row || Number(row.count) > entry.limit) return { ok: false };
    }
    return { ok: true };
  } catch { return totpConfigured(env) ? { ok: false, unavailable: true } : { ok: true }; }
}

export async function clearAdminLoginLimit(env: AdminEnv, ip: string, email: string): Promise<void> {
  if (!(await adminSecurityTables(env))) return;
  const key = await loginLimitKey(env, "pair", ip + "|" + email);
  await env.DB.prepare("DELETE FROM admin_login_limits WHERE key = ?").bind(key).run().catch(() => null);
}

// 같은 TOTP 구간 코드는 한 번만 쓴다. 기록에 실패하면 거부한다(fail-closed).
export async function claimTotpCounter(env: AdminEnv, counter: number): Promise<boolean> {
  if (!(await adminSecurityTables(env))) return false;
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.DB.prepare("DELETE FROM admin_totp_used WHERE used_at < ?").bind(now - 86400).run();
    const result = await env.DB.prepare(
      "INSERT INTO admin_totp_used (counter, used_at) VALUES (?, ?) ON CONFLICT(counter) DO NOTHING",
    ).bind(counter, now).run();
    return Number(result?.meta?.changes ?? 0) === 1;
  } catch { return false; }
}

export function editorialDb(env: AdminEnv): any | Response {
  if (env.EDITORIAL_DB) return env.EDITORIAL_DB;
  return fail(503, "editorial_db_not_bound", "Cloudflare Pages에 EDITORIAL_DB D1 바인딩을 추가한 뒤 재배포하세요. docs/ADMIN_DASHBOARD.md 참고");
}
export function isResponse(value: unknown): value is Response { return value instanceof Response; }
export function cleanString(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}
export function clampInt(value: string | null, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isNaN(parsed) ? fallback : Math.min(max, Math.max(min, parsed));
}
export function slugify(value: string): string {
  const slug = value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\uAC00-\uD7A3]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
  return slug || "article-" + Date.now();
}
export function serverError(error: unknown): Response {
  console.error("admin api error", error);
  const message = String((error as any)?.message || error || "");
  let detail = "서버 처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.";
  if (/429|quota|rate.?limit|resource.?exhausted/i.test(message)) detail = "AI 사용량 한도를 초과했습니다. 잠시 후 다시 시도하세요.";
  else if (/timeout|timed out|aborted/i.test(message)) detail = "응답 시간이 초과됐습니다. 잠시 후 다시 시도하세요.";
  else if (/D1_|SQLITE|no such table|no such column/i.test(message)) detail = "데이터베이스 처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.";
  else if (/fetch failed|network/i.test(message)) detail = "외부 서비스 연결에 실패했습니다. 잠시 후 다시 시도하세요.";
  else if (/subrequest|cpu|exceeded/i.test(message)) detail = "처리 한도를 초과했습니다. 잠시 후 다시 시도하세요.";
  /* 관리자 화면이라 원인을 숨기지 않는다. 정체불명 오류 문구만으로는
     운영자가 원인을 알 수 없다. */
  if (message) detail += " (원인: " + message.slice(0, 200) + ")";
  return fail(500, "server_error", detail);
}
