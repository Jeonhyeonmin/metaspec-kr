import { authorize, clearSessionCookie, createSession, fail, isResponse, json, readJson, refreshSession, serverError, sessionCookie, timingSafeEqual } from "./_lib";
import type { AdminRole } from "./_lib";

function emailList(value: unknown): string[] {
  return typeof value === "string" ? value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean) : [];
}
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    /* 페이지 로드·주기 확인 때마다 만료를 연장한다(슬라이딩 갱신). */
    const refreshed = await refreshSession(context.env, session);
    return json({
      ok: true,
      user: { email: session.sub, role: session.role },
      csrfToken: refreshed.csrfToken,
      editorialDbBound: Boolean(context.env.EDITORIAL_DB),
      aiConfigured: Boolean(context.env.GEMINI_API_KEY),
    }, 200, { "set-cookie": sessionCookie(refreshed.token) });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const env = context.env;
    if (!env.ADMIN_PASSWORD) return fail(503, "admin_not_configured", "ADMIN_PASSWORD 환경변수가 설정되지 않았습니다.");
    if (!sameOrigin(context.request)) return fail(403, "csrf_failed", "교차 출처 요청은 허용되지 않습니다.");
    const body = await readJson(context.request);
    const password = typeof body?.password === "string" ? body.password : "";
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase().slice(0, 200) : "";
    let role: AdminRole = "admin";
    let allowed = true;
    if (email && emailList(env.ADMIN_REVIEWER_EMAILS).includes(email)) role = "reviewer";
    else if (email && emailList(env.ADMIN_EDITOR_EMAILS).includes(email)) role = "editor";
    else if (env.ADMIN_EMAIL && email && email !== String(env.ADMIN_EMAIL).trim().toLowerCase()) allowed = false;
    const passwordOk = password.length > 0 && (await timingSafeEqual(password, env.ADMIN_PASSWORD));
    if (!allowed || !passwordOk) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return fail(401, "invalid_credentials", "이메일 또는 비밀번호가 올바르지 않습니다.");
    }
    const sub = email || String(env.ADMIN_EMAIL || "admin").trim().toLowerCase();
    const created = await createSession(env, sub, role);
    return json(
      { ok: true, user: { email: sub, role }, csrfToken: created.csrfToken, editorialDbBound: Boolean(env.EDITORIAL_DB), aiConfigured: Boolean(env.GEMINI_API_KEY) },
      200,
      { "set-cookie": sessionCookie(created.token) },
    );
  } catch (error) { return serverError(error); }
}

export async function onRequestDelete(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  } catch (error) { return serverError(error); }
}
