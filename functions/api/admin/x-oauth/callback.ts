import { authorize, editorialDb, isResponse } from "../_lib";
import { ensureXPostTable } from "../publishing/_x-post";
import { oauthCookie, readCookie, redirectUri, xClient, X_OAUTH_COOKIE } from "./_shared";

function back(request: Request, result: string): Response {
  const url = new URL("/admin/", request.url);
  url.searchParams.set("x_oauth", result);
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), "set-cookie": oauthCookie("", 0) },
  });
}

/* X 승인 뒤 돌아오는 자리. 코드를 토큰으로 바꿔 D1 x_oauth_token에
   저장하면 이후 게시·갱신이 이 토큰 쌍을 쓴다. */
export async function onRequestGet(context: any) {
  const request: Request = context.request;
  const session = await authorize(context);
  if (isResponse(session)) return session;
  const params = new URL(request.url).searchParams;
  const [state, verifier] = readCookie(request, X_OAUTH_COOKIE).split(".");
  if (params.get("error")) return back(request, `denied:${params.get("error")}`);
  if (!state || !verifier || params.get("state") !== state || !params.get("code")) {
    return back(request, "state_mismatch");
  }
  const { id, secret } = xClient(context.env);
  if (!id || !secret) return back(request, `config_missing:${!id ? "X_CLIENT_ID" : "X_CLIENT_SECRET"}`);
  const basic = `Basic ${btoa(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`)}`;
  const r = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: basic },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.get("code") || "",
      redirect_uri: redirectUri(request),
      code_verifier: verifier,
    }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.access_token) {
    return back(request, `exchange_failed:${r.status}:${String(j?.error || "unknown")}`);
  }
  const db = editorialDb(context.env);
  if (isResponse(db)) return db;
  await ensureXPostTable(db);
  const expiresAt = Date.now() + Math.max(60, Number(j.expires_in || 7200)) * 1000;
  await db.prepare(`INSERT INTO x_oauth_token(id, access_token, refresh_token, expires_at, updated_at)
      VALUES(1, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET access_token=excluded.access_token,
        refresh_token=excluded.refresh_token, expires_at=excluded.expires_at,
        updated_at = CURRENT_TIMESTAMP`)
    .bind(j.access_token, j.refresh_token || null, expiresAt).run();
  return back(request, "ok");
}
