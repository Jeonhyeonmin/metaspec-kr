/* MetaSpec Editorial Admin: shared auth, CSRF and permission helpers. Reader APIs are untouched. */
export type AdminRole = "admin" | "editor" | "reviewer";
export interface AdminEnv {
  DB?: any;
  EDITORIAL_DB?: any;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_EMAIL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_DRAFT_MODEL?: string;
}
export interface Session { sub: string; role: AdminRole; exp: number; jti: string; }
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
  try { return await request.json(); } catch { return null; }
}
function secretOf(env: AdminEnv): string { return env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || ""; }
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
export async function createSession(env: AdminEnv, sub: string, role: AdminRole) {
  const session: Session = { sub, role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS, jti: crypto.randomUUID() };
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
/* Gate for every /api/admin handler. Returns session, or a Response to return as-is. */
export async function authorize(context: any, options: AuthorizeOptions = {}): Promise<Session | Response> {
  const env = context.env as AdminEnv;
  const request = context.request as Request;
  if (!env.ADMIN_PASSWORD) return fail(503, "admin_not_configured", "ADMIN_PASSWORD 환경변수가 설정되지 않았습니다.");
  const session = await readSession(request, env);
  if (!session) return fail(401, "unauthorized", "관리자 로그인이 필요합니다.");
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
