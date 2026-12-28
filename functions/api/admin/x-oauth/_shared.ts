/* X OAuth 2.0 재승인. 콘솔에서 만든 토큰은 media·like.write 스코프가 없어
   미디어 업로드가 403이므로, 스코프를 명시한 승인 흐름으로 새 토큰을 받아
   D1 x_oauth_token에 저장한다. 값은 화면·로그에 남기지 않는다. */
export const X_OAUTH_SCOPES = "tweet.read tweet.write users.read media like.write offline.access";
export const X_OAUTH_COOKIE = "ms_x_oauth";

export function cleanEnv(v: any): string {
  return String(v || "").trim().replace(/^["']|["']$/g, "");
}

export function xClient(env: any) {
  return {
    id: cleanEnv(env.X_CLIENT_ID || env.X_OAUTH_CLIENT_ID),
    secret: cleanEnv(env.X_CLIENT_SECRET || env.X_OAUTH_CLIENT_SECRET),
  };
}

export function redirectUri(request: Request): string {
  return new URL("/api/admin/x-oauth/callback", request.url).toString();
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

export function readCookie(request: Request, name: string): string {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

export function oauthCookie(value: string, maxAge: number): string {
  return `${X_OAUTH_COOKIE}=${encodeURIComponent(value)}; Path=/api/admin/x-oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
