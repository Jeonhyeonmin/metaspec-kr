import { adminMfaConfigError, authorize, claimTotpCounter, clearAdminLoginLimit, clearSessionCookie, consumeAdminLoginLimit, createSession, fail, isResponse, json, readJson, refreshSession, serverError, sessionCookie, timingSafeEqual } from "./_lib";
import { totpSecretValid, verifyTotp } from "../../../src/lib/admin-totp.js";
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
    /* 회원 로그인으로 들어온 경우 관리자 쿠키로 바꾸지 않는다.
       회원 세션이 끝나면 관리자 권한도 함께 끝난다. */
    if (session.via === "member") {
      const { csrfFor } = await import("./_lib");
      return json({
        ok: true,
        user: { email: session.sub, role: session.role },
        csrfToken: await csrfFor(context.env, session),
        mfaVerified: false,
        via: "member",
        editorialDbBound: Boolean(context.env.EDITORIAL_DB),
        aiConfigured: Boolean(context.env.GEMINI_API_KEY),
      });
    }
    /* 페이지 로드·주기 확인 때마다 만료를 연장한다(슬라이딩 갱신). */
    const refreshed = await refreshSession(context.env, session);
    return json({
      ok: true,
      user: { email: session.sub, role: session.role },
      csrfToken: refreshed.csrfToken,
      mfaVerified: session.mfa === true,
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
    const reviewerEmails = emailList(env.ADMIN_REVIEWER_EMAILS);
    const editorEmails = emailList(env.ADMIN_EDITOR_EMAILS);
    const adminEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
    if (email && reviewerEmails.includes(email)) role = "reviewer";
    else if (email && editorEmails.includes(email)) role = "editor";
    else if (adminEmail && email === adminEmail) role = "admin";
    // 역할 목록을 쓰는 구성에서는 이메일을 비우거나 목록 밖 이메일로
    // 관리자 권한을 얻을 수 없다. 단일 운영자 구성에서만 이메일이 선택이다.
    else if (reviewerEmails.length || editorEmails.length || adminEmail) allowed = false;
    const sub = email || String(env.ADMIN_EMAIL || "admin").trim().toLowerCase();
    const ip = context.request.headers.get("cf-connecting-ip") || "unknown";
    const startedAt = Date.now();
    const limit = await consumeAdminLoginLimit(env, ip, sub);
    if (!limit.ok) {
      return limit.unavailable
        ? fail(503, "admin_mfa_not_configured", "2단계 인증 기록을 남길 데이터베이스에 연결할 수 없습니다.")
        : fail(429, "login_rate_limited", "로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.");
    }
    const mfaConfigError = adminMfaConfigError(env);
    if (mfaConfigError) return fail(503, "admin_mfa_not_configured", mfaConfigError);
    const passwordOk = password.length > 0 && (await timingSafeEqual(password, env.ADMIN_PASSWORD));
    // 2단계 인증이 등록된 구성에서는 코드가 맞아야 세션을 만든다.
    // 비밀값 형식이 잘못됐거나 재사용 방지 기록을 남길 수 없으면 열지 않는다.
    let mfa = false;
    if (env.ADMIN_TOTP_SECRET?.trim()) {
      if (!totpSecretValid(env.ADMIN_TOTP_SECRET)) {
        return fail(503, "admin_mfa_not_configured", "ADMIN_TOTP_SECRET 형식이 올바르지 않습니다. base32 128비트 이상 비밀값을 등록하세요.");
      }
      const counter = passwordOk && allowed ? await verifyTotp(env.ADMIN_TOTP_SECRET, body?.totpCode) : null;
      mfa = counter !== null && (await claimTotpCounter(env, counter));
    }
    if (!allowed || !passwordOk || (env.ADMIN_TOTP_SECRET?.trim() && !mfa)) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 600 - (Date.now() - startedAt))));
      return fail(401, "invalid_credentials", env.ADMIN_TOTP_SECRET?.trim()
        ? "이메일, 비밀번호 또는 2단계 인증 코드를 확인하세요."
        : "이메일 또는 비밀번호가 올바르지 않습니다.");
    }
    await clearAdminLoginLimit(env, ip, sub);
    const created = await createSession(env, sub, role, mfa);
    return json(
      { ok: true, user: { email: sub, role }, mfaVerified: mfa, csrfToken: created.csrfToken, editorialDbBound: Boolean(env.EDITORIAL_DB), aiConfigured: Boolean(env.GEMINI_API_KEY) },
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
