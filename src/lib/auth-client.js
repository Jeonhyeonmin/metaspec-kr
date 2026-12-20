// 회원 화면 공통 클라이언트. 토큰은 서버가 HttpOnly 쿠키로 관리하므로
// 이 코드가 토큰을 저장하거나 읽지 않는다(콜백 해시 전달만 예외).
import { safeNextPath } from './auth-policy.js';

export { safeNextPath };

export async function authStatus() {
  try {
    const response = await fetch('/api/auth/status', { credentials: 'same-origin' });
    const data = await response.json();
    return data?.configured === true;
  } catch {
    return false;
  }
}

// 로그인 중인지 서버 세션으로 확인한다. 로그인·회원가입 화면은
// 이미 로그인한 회원을 메인 화면으로 돌려보낼 때 쓴다.
export async function currentUser() {
  try {
    const response = await fetch('/api/auth/session', { credentials: 'same-origin' });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    return data?.user ?? null;
  } catch {
    return null;
  }
}

export async function postAuth(action, payload) {
  const response = await fetch(`/api/auth/${action}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { ok: response.ok, status: response.status, data };
}

let turnstilePromise = null;
export function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  turnstilePromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return turnstilePromise;
}

// 캡차 위젯을 명시 렌더링하고 토큰을 콜백으로 준다. 실패하면 빈 토큰이라
// 서버가 거부한다(fail-closed).
export async function renderCaptcha(element, siteKey, onToken, action = 'auth') {
  if (!element || !siteKey) return null;
  const turnstile = await loadTurnstile().catch(() => null);
  if (!turnstile) return null;
  return turnstile.render(element, {
    sitekey: siteKey,
    action,
    callback: (token) => onToken(token),
    'expired-callback': () => onToken(''),
    'error-callback': () => onToken(''),
  });
}

export function resetCaptcha(widgetId) {
  if (widgetId !== null && widgetId !== undefined && window.turnstile) {
    window.turnstile.reset(widgetId);
  }
}

export function setFormEnabled(form, enabled) {
  form.querySelectorAll('input, button, select, textarea').forEach((el) => {
    el.disabled = !enabled;
  });
}

export function showMessage(element, text, isError = false) {
  if (!element) return;
  element.hidden = !text;
  element.textContent = text ?? '';
  element.style.color = isError ? 'var(--danger)' : '';
}
