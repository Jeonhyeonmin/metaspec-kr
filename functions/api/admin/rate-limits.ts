// 관리자: 회원가입 속도 제한 조회·초기화.
// 이메일·IP 원문은 저장하지 않으므로 관리자가 입력한 값으로 HMAC 키를
// 만들어 상태만 읽고, 초기화도 그 키의 행만 지운다. 관리자 인증과
// CSRF 검사는 authorize가 강제한다.
import { authorize, fail, isResponse, json, readJson, serverError } from './_lib';
import { auditLog, clientIp, rateLimitStatus, resetRateLimit } from '../auth/_lib';
import { isValidEmail, normalizeEmail } from '../../../src/lib/auth-policy.js';

const SIGNUP_EMAIL = { scope: 'signup-email', limit: 3, windowSeconds: 3600 };
const SIGNUP_IP = { scope: 'signup-ip', limit: 5, windowSeconds: 3600 };

function validIp(value: string): boolean {
  if (!value || value.length > 45) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split('.').every((part) => Number(part) <= 255 && String(Number(part)) === part);
  }
  // IPv6: 콜론과 16진수만 허용하는 보수적 검사.
  return value.includes(':') && /^[0-9a-fA-F:]+$/.test(value) && !value.includes(':::');
}

async function statusFor(env: any, email: string, ip: string) {
  const [emailStatus, ipStatus] = await Promise.all([
    email ? rateLimitStatus(env, SIGNUP_EMAIL.scope, email, SIGNUP_EMAIL.limit, SIGNUP_EMAIL.windowSeconds) : Promise.resolve(null),
    ip ? rateLimitStatus(env, SIGNUP_IP.scope, ip, SIGNUP_IP.limit, SIGNUP_IP.windowSeconds) : Promise.resolve(null),
  ]);
  return { email: emailStatus, ip: ipStatus };
}

export async function onRequestGet(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  try {
    const url = new URL(context.request.url);
    const email = normalizeEmail(url.searchParams.get('email') ?? '');
    const ip = String(url.searchParams.get('ip') ?? '').trim() || clientIp(context.request);
    if (email && !isValidEmail(email)) return fail(400, 'invalid_email', '이메일 형식을 확인하세요.');
    if (ip !== 'unknown' && !validIp(ip)) return fail(400, 'invalid_ip', 'IP 형식을 확인하세요.');
    const status = await statusFor(context.env, email, ip === 'unknown' ? '' : ip);
    if ((email && !status.email) || (ip !== 'unknown' && !status.ip)) {
      return fail(503, 'rate_limit_unavailable', '속도 제한 저장소를 사용할 수 없습니다.');
    }
    return json({ ok: true, email: email || null, ip: ip === 'unknown' ? null : ip, status });
  } catch (e) { return serverError(e); }
}

export async function onRequestPost(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  try {
    const body: any = await readJson(context.request);
    const target = String(body?.target ?? '');
    if (!['email', 'ip', 'both'].includes(target)) return fail(400, 'invalid_target', '초기화 대상을 확인하세요.');
    const email = normalizeEmail(body?.email ?? '');
    const ip = String(body?.ip ?? '').trim();
    if ((target === 'email' || target === 'both') && !isValidEmail(email)) {
      return fail(400, 'invalid_email', '이메일 형식을 확인하세요.');
    }
    if ((target === 'ip' || target === 'both') && !validIp(ip)) {
      return fail(400, 'invalid_ip', 'IP 형식을 확인하세요.');
    }
    const entries = [
      ...(target === 'email' || target === 'both' ? [{ scope: SIGNUP_EMAIL.scope, value: email }] : []),
      ...(target === 'ip' || target === 'both' ? [{ scope: SIGNUP_IP.scope, value: ip }] : []),
    ];
    const deleted = await resetRateLimit(context.env, entries);
    if (deleted === null) return fail(503, 'rate_limit_unavailable', '속도 제한 저장소를 사용할 수 없습니다.');
    // 원문 이메일·IP는 감사 기록에 남기지 않는다.
    await auditLog(context.env, 'signup_rate_limit_reset', null, `${target}:deleted_${deleted}`);
    const status = await statusFor(context.env, email, ip);
    return json({ ok: true, target, deleted, email: email || null, ip: ip || null, status });
  } catch (e) { return serverError(e); }
}
