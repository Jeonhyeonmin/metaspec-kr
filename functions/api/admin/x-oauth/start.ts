import { authorize, fail, isResponse } from "../_lib";
import { oauthCookie, pkceChallenge, randomToken, redirectUri, xClient, X_OAUTH_SCOPES } from "./_shared";

/* 관리자 사이드바 "X 재승인" 링크가 여기로 온다. 관리자 세션이 있어야
   시작할 수 있고, state와 PKCE verifier는 HttpOnly 쿠키에만 둔다. */
export async function onRequestGet(context: any) {
  const session = await authorize(context);
  if (isResponse(session)) return session;
  const { id } = xClient(context.env);
  if (!id) return fail(500, "config_missing", "config_missing:X_CLIENT_ID");
  const state = randomToken();
  const verifier = randomToken();
  const url = new URL("https://x.com/i/oauth2/authorize");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", id);
  url.searchParams.set("redirect_uri", redirectUri(context.request));
  url.searchParams.set("scope", X_OAUTH_SCOPES);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await pkceChallenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  return new Response(null, {
    status: 302,
    headers: { location: url.toString(), "set-cookie": oauthCookie(`${state}.${verifier}`, 600) },
  });
}
