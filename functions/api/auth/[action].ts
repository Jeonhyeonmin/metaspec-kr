// /api/auth/* 회원 인증 엔드포인트.
// 계정 존재 여부를 알려주는 응답을 만들지 않는다(가입·재설정 열거 방지).
import {
  auditLog,
  authConfigured,
  clearRateLimit,
  consumeRateLimit,
  clearSessionHeaders,
  clientIp,
  createMemberRecords,
  currentMember,
  deleteAuthUser,
  json,
  notConfigured,
  peekRateCount,
  providerErrorCode,
  readJson,
  requireMember,
  requireSameOrigin,
  sessionHeaders,
  signupProof,
  authSiteOrigin,
  refreshSession,
  supabaseJson,
  suspensionActive,
  verifyTurnstile,
  type AuthEnv,
} from './_lib';
import {
  emailNormalizationKey,
  isDisposableEmail,
  isValidEmail,
  koreaYearMonth,
  meetsAgeByBirthYearMonth,
  normalizeEmail,
  validateNickname,
  validatePassword,
} from '../../../src/lib/auth-policy.js';

const SIGNUP_GENERIC = '가입 안내를 이메일로 보냈습니다. 메일함에서 인증을 마쳐 주세요.';
const RESET_GENERIC = '비밀번호 재설정 안내를 이메일로 보냈습니다. 가입된 이메일이면 메일함에서 확인할 수 있습니다.';



async function handleSignup(env: AuthEnv, request: Request): Promise<Response> {
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? '');
  const nicknameResult = validateNickname(body.nickname);
  if (!isValidEmail(email)) return json({ error: '이메일 형식을 확인하세요.' }, 400);
  if (isDisposableEmail(email)) return json({ error: '사용할 수 없는 이메일입니다.', code: 'disposable_email' }, 400);
  if (!nicknameResult.ok) return json({ error: nicknameResult.error }, 400);
  const passwordResult = validatePassword(password, { email, nickname: nicknameResult.nickname });
  if (!passwordResult.ok) return json({ error: passwordResult.error }, 400);
  if (body.termsAgreed !== true || body.privacyAgreed !== true) {
    return json({ error: '이용약관과 개인정보 수집·이용에 동의해야 가입할 수 있습니다.' }, 400);
  }
  // 만 14세 이상 자기 신고 + 경계월 보수 판정을 서버에서 강제한다.
  if (!meetsAgeByBirthYearMonth(body.birthYear, body.birthMonth, 14, koreaYearMonth())) {
    return json({ error: '만 14세 이상만 가입할 수 있습니다.', code: 'age_restricted' }, 400);
  }
  const ip = clientIp(request);
  const limits = [
    { scope: 'signup-ip', value: ip, limit: 5, windowSeconds: 3600 },
    { scope: 'signup-email', value: email, limit: 3, windowSeconds: 3600 },
  ];
  if (!(await verifyTurnstile(env, request, body.turnstileToken, 'signup'))) {
    return json({ error: '자동 가입 방지 확인을 마쳐 주세요.', code: 'captcha_required' }, 400);
  }
  const rate = await consumeRateLimit(env, limits);
  if (!rate.ok) {
    // 속도 제한 저장소 장애를 '시도가 너무 많음'으로 안내하지 않는다.
    if (rate.unavailable) {
      await auditLog(env, 'signup', null, 'rate_limit_unavailable');
      return json({ error: '가입 처리 중 문제가 발생했습니다. 잠시 뒤 다시 시도하세요.', code: 'rate_limit_unavailable' }, 503);
    }
    // 한도는 1시간 창이므로 얼마나 기다려야 하는지 함께 알린다.
    const retryAfterSeconds = Math.max(1, Number(rate.retryAfterSeconds ?? 60));
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    const retryHeaders: Array<[string, string]> = [['retry-after', String(retryAfterSeconds)]];
    return json(
      { error: `가입 시도가 너무 많습니다. ${minutes}분 뒤 다시 시도하세요.`, code: 'rate_limited', retryAfterSeconds },
      429,
      retryHeaders,
    );
  }

  // 닉네임 중복은 가입 전에 확인하되, 최종 판정은 DB 고유 제약이다.
  // 레거시·트리거 행은 nickname만 있고 nickname_key가 비어 있을 수 있다.
  // nickname_key만 보면 사전 검사를 통과한 뒤 고유 제약(23505)에서 막힌다.
  const nicknameKey = nicknameResult.nickname!.toLowerCase();
  const nicknameCheck = await supabaseJson(
    env,
    `/rest/v1/profiles?or=(nickname_key.eq.${encodeURIComponent(nicknameKey)},nickname.eq.${encodeURIComponent(nicknameResult.nickname!)})&select=id`,
    { serviceRole: true },
  );
  // 프로필 테이블 조회 자체가 실패하면(스키마 불일치 등) 계정을 만들지
  // 않는다. 조회 실패를 '중복 없음'으로 넘기면 사용자만 생성되고 기록
  // 단계에서 실패해 고아 계정이 남는다.
  if (nicknameCheck.status >= 300 || !Array.isArray(nicknameCheck.data)) {
    await auditLog(env, 'signup', null, `record_failed:profile_lookup:${nicknameCheck.status}:${providerErrorCode(nicknameCheck.data)}`);
    return json({ error: '가입을 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  }
  if (nicknameCheck.data.length > 0) {
    return json({ error: '이미 사용 중인 닉네임입니다.', code: 'nickname_taken' }, 409);
  }
  // 별칭 변형 다중 계정 차단. 응답은 일반 문구로 유지한다.
  const aliasCheck = await supabaseJson(
    env,
    `/rest/v1/profiles?email_normalization_key=eq.${encodeURIComponent(emailNormalizationKey(email))}&select=id`,
    { serviceRole: true },
  );
  if (aliasCheck.status >= 300 || !Array.isArray(aliasCheck.data)) {
    await auditLog(env, 'signup', null, `record_failed:alias_lookup:${aliasCheck.status}:${providerErrorCode(aliasCheck.data)}`);
    return json({ error: '가입을 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  }
  if (aliasCheck.data.length > 0) {
    await auditLog(env, 'signup', null, 'alias_duplicate');
    return json({ message: SIGNUP_GENERIC });
  }

  const redirectTo = `${authSiteOrigin(env)}/auth/callback/`;
  // 계정 생성은 서버 전용 Admin API로 한다. 공개 /auth/v1/signup의
  // user_metadata에 서명을 실어 Before User Created 훅이 읽게 하는 방식은
  // 운영 훅이 그 위치를 읽지 못하면 정상 가입까지 거부된다. Admin API는
  // service_role 키가 있어야만 호출할 수 있고, 연령·동의·일회용 이메일·
  // 캡차·속도 제한 검사는 위에서 이미 서버가 강제했다. 공개 API 직접
  // 가입은 훅이 서명 없음을 이유로 계속 거부한다(보안 검사 유지).
  // 서명은 사용자가 고칠 수 없는 app_metadata에만 남긴다.
  const signup = await supabaseJson(env, '/auth/v1/admin/users', {
    method: 'POST',
    serviceRole: true,
    body: JSON.stringify({
      email,
      password,
      email_confirm: false,
      user_metadata: {
        nickname: nicknameResult.nickname,
        ms_age_version: 'age14-v1-2026-12-20',
        ms_terms_version: 'terms-v2-2026-12-20',
      },
      app_metadata: {
        ms_signup_source: 'metaspec-server',
        ms_proof: await signupProof(env, email, nicknameResult.nickname!),
      },
    }),
  });
  const user = signup.data?.user ?? signup.data;
  if (signup.status >= 300) {
    const code = String(signup.data?.code ?? signup.data?.error_code ?? '');
    const message = String(signup.data?.msg ?? signup.data?.message ?? '').toLowerCase();
    // 이미 가입된 이메일: 존재 여부를 알리지 않고, 미인증 계정이면
    // 인증 메일만 다시 보낸다(인증 완료 계정에는 메일이 가지 않는다).
    if (code.includes('email_exists') || message.includes('already been registered') || message.includes('already exists')) {
      await supabaseJson(env, `/auth/v1/resend?redirect_to=${encodeURIComponent(redirectTo)}`, {
        method: 'POST',
        body: JSON.stringify({ type: 'signup', email }),
      }).catch(() => null);
      await auditLog(env, 'signup', null, 'existing_or_obfuscated');
      return json({ message: SIGNUP_GENERIC });
    }
    await auditLog(env, 'signup', null, `provider_error:admin_create:${signup.status}:${providerErrorCode(signup.data)}`);
    // 유출·약한 비밀번호처럼 계정 존재 여부와 무관한 오류만 구체적으로 알린다.
    if (code.includes('weak_password') || code.includes('password')) {
      return json({ error: '사용할 수 없는 비밀번호입니다. 다른 비밀번호를 입력하세요.' }, 400);
    }
    return json({ error: '가입을 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  }
  if (!user?.id) {
    await auditLog(env, 'signup', null, `provider_error:admin_create:${signup.status}:missing_user_id`);
    return json({ error: '가입을 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  }
  const recorded = await createMemberRecords(env, String(user.id), {
    email,
    nickname: nicknameResult.nickname!,
    marketingConsent: body.marketingAgreed === true,
  });
  if (!recorded.ok) {
    // 프로필·연령·동의 기록 없는 계정을 남기지 않는다.
    const rolledBack = await deleteAuthUser(env, String(user.id));
    await auditLog(env, 'signup', null, `record_failed:${recorded.stage ?? 'unknown'}:${recorded.status ?? 0}:${recorded.code ?? 'unknown'}:${recorded.constraint ?? 'unknown_constraint'}:${rolledBack ? 'rolled_back' : 'rollback_failed'}`);
    // 사전 검사와 삽입 사이 경합으로 닉네임 고유 제약에 걸리면
    // 일반 오류가 아니라 닉네임 중복으로 알린다.
    if (recorded.stage === 'profile' && recorded.code === '23505'
      && /nickname/.test(recorded.constraint ?? '')) {
      return json({ error: '이미 사용 중인 닉네임입니다.', code: 'nickname_taken' }, 409);
    }
    return json({ error: '가입을 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  }
  // Admin 생성은 인증 메일을 보내지 않으므로 가입 인증 메일을 명시적으로
  // 보낸다. 메일을 보내지 못하면 인증할 수 없는 계정을 남기지 않고 되돌린다.
  const confirmation = await supabaseJson(env, `/auth/v1/resend?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    body: JSON.stringify({ type: 'signup', email }),
  }).catch(() => null);
  if (!confirmation || confirmation.status >= 300) {
    // 메일 발송 실패로 계정과 기록을 지우지 않는다. 지우는 과정에서
    // 실패하면 인증도 재가입도 안 되는 고아 계정이 남고, 남겨 두면
    // 로그인 화면에서 인증 메일을 다시 요청할 수 있다. 실패는 감사
    // 로그에 남겨 운영자가 SMTP 상태를 확인할 수 있게 한다.
    await auditLog(env, 'signup', String(user.id), `confirmation_failed:${confirmation?.status ?? 0}:${providerErrorCode(confirmation?.data)}:account_kept`);
    return json({ message: SIGNUP_GENERIC });
  }
  // 서명이 app_metadata에 남아 재사용되지 않게 지운다(실패해도 만료가 방어선).
  await supabaseJson(env, `/auth/v1/admin/users/${encodeURIComponent(String(user.id))}`, {
    method: 'PUT',
    serviceRole: true,
    body: JSON.stringify({ app_metadata: { ms_signup_source: 'metaspec-server', ms_proof: null } }),
  }).catch(() => null);
  await auditLog(env, 'signup', String(user.id), 'created');
  return json({ message: SIGNUP_GENERIC });
}

async function handleLogin(env: AuthEnv, request: Request): Promise<Response> {
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? '');
  if (!isValidEmail(email) || !password) return json({ error: '이메일 또는 비밀번호를 확인하세요.' }, 400);
  const ip = clientIp(request);
  const pair = `${email}|${ip}`;
  const pairAttempts = await peekRateCount(env, 'login-pair', pair, 900);
  if (pairAttempts >= 5 && !(await verifyTurnstile(env, request, body.turnstileToken, 'login'))) {
    return json({ error: '자동 로그인 방지 확인을 마쳐 주세요.', code: 'captcha_required' }, 400);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'login-pair', value: pair, limit: 10, windowSeconds: 900 },
    { scope: 'login-ip', value: ip, limit: 30, windowSeconds: 900 },
  ]);
  if (!rate.ok) return json({ error: '로그인 시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const login = await supabaseJson(env, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (login.status >= 300 || !login.data?.access_token) {
    await auditLog(env, 'login', null, 'failed');
    return json({ error: '이메일 또는 비밀번호를 확인하세요.' }, 401);
  }
  const profileCheck = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(String(login.data.user?.id ?? ''))}&select=nickname,status,suspended_until`,
    { serviceRole: true },
  );
  const profileRow = Array.isArray(profileCheck.data) ? profileCheck.data[0] : null;
  const blocked = !profileRow
    || (profileRow.status !== 'active'
    && (profileRow.status !== 'suspended' || suspensionActive(profileRow.status, profileRow.suspended_until)));
  if (profileCheck.status >= 300 || blocked) {
    await supabaseJson(env, '/auth/v1/logout', {
      method: 'POST',
      accessToken: login.data.access_token,
      body: JSON.stringify({}),
    }).catch(() => null);
    await auditLog(env, 'login', String(login.data.user?.id ?? ''), 'blocked_status');
    return json({ error: '이용이 제한된 계정입니다. 운영자에게 문의하세요.' }, 403);
  }
  await clearRateLimit(env, [{ scope: 'login-pair', value: pair }]);
  await auditLog(env, 'login', String(login.data.user?.id ?? ''), 'succeeded');
  return json(
    {
      user: {
        nickname: profileRow?.nickname ?? null,
        emailVerified: Boolean(login.data.user?.email_confirmed_at),
      },
    },
    200,
    sessionHeaders(login.data),
  );
}

async function handleLogout(env: AuthEnv, request: Request): Promise<Response> {
  const member = await currentMember(env, request);
  const cookieToken = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-ms_access=([^;]+)/)?.[1];
  const accessToken = member?.refreshed?.access_token ?? (cookieToken ? decodeURIComponent(cookieToken) : null);
  if (accessToken) {
    await supabaseJson(env, '/auth/v1/logout', {
      method: 'POST',
      accessToken,
      body: JSON.stringify({}),
    }).catch(() => null);
  }
  if (member) await auditLog(env, 'logout', member.user.id, 'succeeded');
  return json({ message: '로그아웃했습니다.' }, 200, clearSessionHeaders());
}

async function handleSession(env: AuthEnv, request: Request): Promise<Response> {
  const member = await currentMember(env, request);
  if (!member) return json({ user: null });
  const headers = member.refreshed ? sessionHeaders(member.refreshed) : [];
  return json(
    {
      user: {
        nickname: member.profile?.nickname ?? null,
        emailVerified: member.user.emailVerified,
        role: member.role,
        profileComplete: Boolean(member.profile),
        nicknameChangedAt: member.profile?.nicknameChangedAt ?? null,
        marketingConsent: member.marketingConsent,
        processingRestricted: member.processingRestricted,
      },
    },
    200,
    headers,
  );
}

async function handlePasswordReset(env: AuthEnv, request: Request): Promise<Response> {
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return json({ message: RESET_GENERIC });
  const ip = clientIp(request);
  const limits = [
    { scope: 'reset-email', value: email, limit: 3, windowSeconds: 3600 },
    { scope: 'reset-ip', value: ip, limit: 10, windowSeconds: 3600 },
  ];
  if (!(await verifyTurnstile(env, request, body.turnstileToken, 'login'))) {
    return json({ error: '자동 요청 방지 확인을 마쳐 주세요.', code: 'captcha_required' }, 400);
  }
  const rate = await consumeRateLimit(env, limits);
  if (!rate.ok) return json({ message: RESET_GENERIC });
  const redirectTo = `${authSiteOrigin(env)}/auth/callback/?type=recovery`;
  await supabaseJson(env, `/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  }).catch(() => null);
  await auditLog(env, 'password_reset_request', null, 'accepted');
  return json({ message: RESET_GENERIC });
}

async function handleResendVerification(env: AuthEnv, request: Request): Promise<Response> {
  const body = await readJson(request);
  if (!body) return json({ error: '요청 형식을 확인하세요.' }, 400);
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return json({ message: SIGNUP_GENERIC });
  const limits = [
    { scope: 'resend-email', value: email, limit: 3, windowSeconds: 3600 },
    { scope: 'resend-ip', value: clientIp(request), limit: 10, windowSeconds: 3600 },
  ];
  if (!(await verifyTurnstile(env, request, body.turnstileToken, 'signup'))) {
    return json({ error: '자동 요청 방지 확인을 마쳐 주세요.', code: 'captcha_required' }, 400);
  }
  const rate = await consumeRateLimit(env, limits);
  if (!rate.ok) return json({ message: SIGNUP_GENERIC });
  await supabaseJson(env, `/auth/v1/resend?redirect_to=${encodeURIComponent(`${authSiteOrigin(env)}/auth/callback/`)}`, {
    method: 'POST',
    body: JSON.stringify({ type: 'signup', email }),
  }).catch(() => null);
  return json({ message: SIGNUP_GENERIC });
}

// 이메일 인증·재설정 링크가 돌려준 토큰을 HttpOnly 쿠키로 바꾼다.
// 토큰은 URL 해시로만 오고 서버 로그·저장소에 남기지 않는다.
async function handleCallback(env: AuthEnv, request: Request): Promise<Response> {
  const body = await readJson(request);
  const accessToken = String(body?.accessToken ?? '');
  const refreshToken = String(body?.refreshToken ?? '');
  if (!accessToken || !refreshToken || accessToken.length > 4096 || refreshToken.length > 4096) {
    return json({ error: '인증 링크가 만료됐거나 올바르지 않습니다.' }, 400);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'callback-ip', value: clientIp(request), limit: 20, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const userResult = await supabaseJson(env, '/auth/v1/user', { accessToken });
  if (userResult.status >= 300 || !userResult.data?.id) {
    return json({ error: '인증 링크가 만료됐거나 올바르지 않습니다.' }, 400);
  }
  // 리프레시 토큰을 교환·회전해 액세스 토큰과 같은 계정인지 확인하고
  // 회전된 쌍만 쿠키로 내려간다(토큰 섞기 방지).
  const profileCheck = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(String(userResult.data.id))}&select=status,suspended_until`,
    { serviceRole: true },
  );
  const profileRow = Array.isArray(profileCheck.data) ? profileCheck.data[0] : null;
  const profileBlocked = !profileRow
    || (profileRow.status !== 'active'
      && (profileRow.status !== 'suspended' || suspensionActive(profileRow.status, profileRow.suspended_until)));
  if (profileCheck.status >= 300 || profileBlocked) {
    await auditLog(env, 'email_link_callback', String(userResult.data.id), 'blocked_status');
    return json({ error: '이용이 제한된 계정입니다. 운영자에게 문의하세요.' }, 403);
  }
  const rotated = await refreshSession(env, refreshToken);
  if (!rotated?.access_token || String(rotated.user?.id ?? '') !== String(userResult.data.id)) {
    return json({ error: '인증 링크가 만료됐거나 올바르지 않습니다.' }, 400);
  }
  await auditLog(env, 'email_link_callback', String(userResult.data.id), 'succeeded');
  return json(
    { user: { emailVerified: Boolean(userResult.data.email_confirmed_at) } },
    200,
    sessionHeaders(rotated),
  );
}

async function handlePasswordChange(env: AuthEnv, request: Request): Promise<Response> {
  const required = await requireMember(env, request, { allowRestricted: true });
  if ('response' in required) return required.response;
  const body = await readJson(request);
  const currentPassword = String(body?.currentPassword ?? '');
  const lastSignIn = required.member.user.lastSignInAt ? Date.parse(required.member.user.lastSignInAt) : 0;
  const recentSignIn = Date.now() - lastSignIn < 10 * 60 * 1000;
  if (!recentSignIn) {
    if (!currentPassword) {
      return json({ error: '현재 비밀번호를 입력하세요.', code: 'current_password_required' }, 400);
    }
    const verify = await supabaseJson(env, '/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email: required.member.user.email, password: currentPassword }),
    });
    if (verify.status >= 300 || !verify.data?.access_token) {
      return json({ error: '현재 비밀번호를 확인하세요.' }, 401);
    }
  }
  const password = String(body?.password ?? '');
  const check = validatePassword(password, {
    email: required.member.user.email,
    nickname: required.member.profile?.nickname ?? '',
  });
  if (!check.ok) return json({ error: check.error }, 400);
  const cookieToken = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-ms_access=([^;]+)/)?.[1];
  const accessToken = required.member.refreshed?.access_token ?? (cookieToken ? decodeURIComponent(cookieToken) : null);
  if (!accessToken) return json({ error: '로그인이 필요합니다.' }, 401);
  const updated = await supabaseJson(env, '/auth/v1/user', {
    method: 'PUT',
    accessToken,
    body: JSON.stringify({ password }),
  });
  if (updated.status >= 300) return json({ error: '비밀번호를 바꾸지 못했습니다. 다시 로그인한 뒤 시도하세요.' }, 400);
  // 다른 기기 세션 종료(현재 세션 유지).
  const others = await supabaseJson(env, '/auth/v1/logout?scope=others', {
    method: 'POST',
    accessToken,
    body: JSON.stringify({}),
  }).catch(() => null);
  if (!others || others.status >= 300) {
    await auditLog(env, 'password_change', required.member.user.id, 'changed_others_logout_failed');
    return json(
      { message: '비밀번호를 바꿨지만 다른 기기 로그아웃을 확인하지 못했습니다. 설정에서 다시 확인하세요.' },
      200,
      required.member.refreshed ? sessionHeaders(required.member.refreshed) : [],
    );
  }
  await auditLog(env, 'password_change', required.member.user.id, 'succeeded');
  return json(
    { message: '비밀번호를 바꿨습니다. 다른 기기에서는 다시 로그인해야 합니다.' },
    200,
    required.member.refreshed ? sessionHeaders(required.member.refreshed) : [],
  );
}

async function handleNicknameChange(env: AuthEnv, request: Request): Promise<Response> {
  const required = await requireMember(env, request, { emailVerified: true });
  if ('response' in required) return required.response;
  const body = await readJson(request);
  const result = validateNickname(body?.nickname);
  if (!result.ok) return json({ error: result.error }, 400);
  const nickname = result.nickname!;
  if (nickname.toLowerCase() === required.member.profile!.nickname.toLowerCase()) {
    return json({ error: '지금 닉네임과 같습니다.' }, 400);
  }
  const changedAt = required.member.profile!.nicknameChangedAt;
  if (changedAt && Date.now() - Date.parse(changedAt) < 30 * 24 * 60 * 60 * 1000) {
    return json({ error: '닉네임은 30일에 1회만 바꿀 수 있습니다.', code: 'nickname_change_cooldown' }, 429);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'nickname-user', value: required.member.user.id, limit: 5, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const now = new Date().toISOString();
  const cooldownFilter = changedAt
    ? `&nickname_changed_at=eq.${encodeURIComponent(changedAt)}`
    : '&nickname_changed_at=is.null';
  const updated = await supabaseJson(
    env,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(required.member.user.id)}${cooldownFilter}`,
    {
      method: 'PATCH',
      serviceRole: true,
      headers: { prefer: 'return=representation' },
      body: JSON.stringify({ nickname, nickname_key: nickname.toLowerCase(), nickname_changed_at: now, updated_at: now }),
    },
  );
  if (updated.status === 409) return json({ error: '이미 사용 중인 닉네임입니다.', code: 'nickname_taken' }, 409);
  if (updated.status >= 300) return json({ error: '닉네임을 바꾸지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  if (!Array.isArray(updated.data) || updated.data.length !== 1) {
    return json({ error: '닉네임은 30일에 1회만 바꿀 수 있습니다.', code: 'nickname_change_cooldown' }, 429);
  }
  // 표시용 스냅샷도 함께 바꾼다. 실패해도 회원 원본이 기준이다.
  if (env.DB) {
    await env.DB.prepare('UPDATE portal_posts SET author_nickname = ? WHERE author_id = ?')
      .bind(nickname, required.member.user.id).run().catch(() => null);
    await env.DB.prepare('UPDATE portal_comments SET author_nickname = ? WHERE author_id = ?')
      .bind(nickname, required.member.user.id).run().catch(() => null);
  }
  await auditLog(env, 'nickname_change', required.member.user.id, 'succeeded');
  return json({ message: '닉네임을 바꿨습니다.', nickname }, 200, required.member.refreshed ? sessionHeaders(required.member.refreshed) : []);
}

async function handleMarketingConsent(env: AuthEnv, request: Request): Promise<Response> {
  const required = await requireMember(env, request, { allowRestricted: true });
  if ('response' in required) return required.response;
  const body = await readJson(request);
  if (typeof body?.agreed !== 'boolean') return json({ error: '동의 여부를 확인하세요.' }, 400);
  if (required.member.processingRestricted && body.agreed) {
    return json({ error: '개인정보 처리정지 중에는 광고 수신에 다시 동의할 수 없습니다.' }, 403);
  }
  const rate = await consumeRateLimit(env, [
    { scope: 'consent-user', value: required.member.user.id, limit: 20, windowSeconds: 86400 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const now = new Date().toISOString();
  const inserted = await supabaseJson(env, '/rest/v1/consents', {
    method: 'POST',
    serviceRole: true,
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({
      user_id: required.member.user.id,
      consent_type: 'marketing_email',
      version: 'marketing-v1-2026-12-20',
      agreed: body.agreed,
      agreed_at: body.agreed ? now : null,
      withdrawn_at: body.agreed ? null : now,
    }),
  });
  if (inserted.status >= 300) return json({ error: '동의 상태를 바꾸지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  await auditLog(env, 'marketing_consent', required.member.user.id, body.agreed ? 'agreed' : 'withdrawn');
  return json({
    message: body.agreed ? '광고성 안내 수신에 동의했습니다.' : '광고성 안내 수신 동의를 철회했습니다.',
    marketingConsent: body.agreed,
  }, 200, required.member.refreshed ? sessionHeaders(required.member.refreshed) : []);
}

async function handleWithdraw(env: AuthEnv, request: Request): Promise<Response> {
  const required = await requireMember(env, request, { allowRestricted: true });
  if ('response' in required) return required.response;
  const body = await readJson(request);
  if (body?.confirm !== '탈퇴') return json({ error: '탈퇴 확인 문구를 입력하세요.' }, 400);
  const password = String(body?.password ?? '');
  if (!password) return json({ error: '현재 비밀번호를 입력하세요.' }, 400);
  const rate = await consumeRateLimit(env, [
    { scope: 'withdraw-user', value: required.member.user.id, limit: 5, windowSeconds: 3600 },
  ]);
  if (!rate.ok) return json({ error: '요청이 너무 많습니다. 잠시 뒤 다시 시도하세요.' }, 429);
  const verify = await supabaseJson(env, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email: required.member.user.email, password }),
  });
  if (verify.status >= 300 || String(verify.data?.user?.id ?? '') !== required.member.user.id) {
    return json({ error: '현재 비밀번호를 확인하세요.' }, 401);
  }
  const userId = required.member.user.id;
  // 먼저 계정을 잠가 탈퇴 처리 중 로그인과 주요 행동을 막는다.
  const locked = await supabaseJson(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    serviceRole: true,
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify({ status: 'withdrawn', updated_at: new Date().toISOString() }),
  });
  if (locked.status >= 300) return json({ error: '탈퇴를 시작하지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
  // 활동 기록은 남기되 작성자 연결을 끊는다. 추천·신청은 삭제한다.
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
    const statements = [
      ['UPDATE portal_posts SET author_id = NULL, author_nickname = ? WHERE author_id = ?', ['탈퇴한 회원', userId]],
      ['UPDATE portal_comments SET author_id = NULL, author_nickname = ? WHERE author_id = ?', ['탈퇴한 회원', userId]],
      ['DELETE FROM portal_reactions WHERE user_id = ?', [userId]],
      ['DELETE FROM campaign_entries WHERE user_id = ?', [userId]],
      ['DELETE FROM member_interest_games WHERE user_id = ?', [userId]],
      ['DELETE FROM member_notifications WHERE user_id = ?', [userId]],
      ['DELETE FROM privacy_requests WHERE user_id = ?', [userId]],
      ['DELETE FROM member_privacy_controls WHERE user_id = ?', [userId]],
      ['DELETE FROM mail_outbox WHERE user_id = ?', [userId]],
      // 타인 알림에 복사된 본인 닉네임도 탈퇴 표기로 바꾼다.
      ["UPDATE member_notifications SET body = replace(body, ?, '탈퇴한 회원') WHERE user_id != ?",
        [required.member.profile?.nickname ?? '', userId]],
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
        body: JSON.stringify({ status: 'active', updated_at: new Date().toISOString() }),
      }).catch(() => null);
      await auditLog(env, 'withdraw', userId, 'anonymize_failed_unlocked');
      return json({ error: '탈퇴를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' }, 500);
    }
  }
  const deleted = await deleteAuthUser(env, userId);
  await auditLog(env, 'withdraw', userId, deleted ? 'succeeded' : 'locked_delete_failed');
  if (!deleted) {
    return json({
      error: '계정 이용은 중단됐지만 삭제 확인이 끝나지 않았습니다. 운영자가 마무리합니다.',
      code: 'withdraw_cleanup_pending',
    }, 500, clearSessionHeaders());
  }
  return json({ message: '회원 탈퇴를 마쳤습니다.' }, 200, clearSessionHeaders());
}


export async function onRequest(context: { request: Request; env: AuthEnv; params: { action: string } }): Promise<Response> {
  const { request, env } = context;
  const action = context.params.action;
  if (action === 'status') {
    return json({ configured: authConfigured(env) });
  }
  if (!authConfigured(env)) return notConfigured();
  if (action === 'session' && request.method === 'GET') return handleSession(env, request);
  if (request.method !== 'POST') return json({ error: '허용되지 않은 요청입니다.' }, 405);
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  switch (action) {
    case 'signup': return handleSignup(env, request);
    case 'login': return handleLogin(env, request);
    case 'logout': return handleLogout(env, request);
    case 'password-reset': return handlePasswordReset(env, request);
    case 'resend-verification': return handleResendVerification(env, request);
    case 'callback': return handleCallback(env, request);
    case 'password-change': return handlePasswordChange(env, request);
    case 'nickname-change': return handleNicknameChange(env, request);
    case 'marketing-consent': return handleMarketingConsent(env, request);
    case 'withdraw': return handleWithdraw(env, request);
    default: return json({ error: '찾을 수 없는 요청입니다.' }, 404);
  }
}
