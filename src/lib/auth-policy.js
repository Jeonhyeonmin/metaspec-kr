// 회원 인증 정책의 단일 출처. 브라우저 안내와 서버 강제가 같은 규칙을 쓴다.
// 보안 판단은 항상 서버(functions/api/auth/*)에서 다시 한다. 이 파일의
// 클라이언트 검사는 안내용일 뿐이며 우회할 수 있다고 전제한다.

export const AGE_CONFIRMATION_VERSION = 'age14-v1-2026-12-20';
export const TERMS_VERSION = 'terms-v2-2026-12-20';
export const PRIVACY_VERSION = 'privacy-v2-2026-12-20';
export const MARKETING_CONSENT_VERSION = 'marketing-v1-2026-12-20';

// 알려진 일회용 이메일 도메인. 목록에 없는 새 도메인은 통과할 수 있으므로
// 이메일 인증·속도 제한·당첨 단계 본인 확인과 함께 쓴다(보고서 3.7).
// supabase/migrations의 가입 전 훅 목록과 동기화해야 하며 테스트가 검사한다.
export const DISPOSABLE_EMAIL_DOMAINS = [
  '10minutemail.com', '10minutemail.net', '20minutemail.com', '33mail.com',
  'anonaddy.com', 'anonaddy.me', 'burnermail.io', 'deadaddress.com',
  'dispostable.com', 'duck.com', 'emailondeck.com', 'fakeinbox.com',
  'fakemail.net', 'getairmail.com', 'getnada.com', 'grr.la',
  'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de',
  'guerrillamail.info', 'guerrillamail.net', 'guerrillamail.org',
  'guerrillamailblock.com', 'harakirimail.com', 'inboxbear.com',
  'inboxkitten.com', 'jetable.org', 'mailcatch.com', 'maildrop.cc',
  'mailinator.com', 'mailinator.net', 'mailnesia.com', 'mailnull.com',
  'mailsac.com', 'mintemail.com', 'moakt.com', 'mytemp.email',
  'nada.email', 'owlymail.com', 'pokemail.net', 'proxygmail.com',
  'relay.firefox.com', 'sharklasers.com', 'simplelogin.com',
  'simplelogin.co', 'spam4.me', 'spambox.us', 'spamgourmet.com',
  'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempmail.com',
  'tempmail.net', 'tempmailaddress.com', 'tempmailo.com', 'temporarymail.com',
  'throwawaymail.com', 'trashmail.at', 'trashmail.com', 'trashmail.de',
  'trashmail.io', 'trashmail.me', 'trashmail.net', 'trashmail.org',
  'yopmail.com', 'yopmail.fr', 'yopmail.net',
];

const COMMON_PASSWORDS = new Set([
  '1234567890', '123456789a', '1111111111', 'password12', 'password123',
  'qwerty1234', 'qwertyuiop', 'iloveyou12', 'letmein123', 'admin12345',
  'metaspec12', 'metaspec123', 'football12', 'baseball12', 'sunshine12',
  'princess12', 'superman12', 'trustno123', 'welcome123', 'login12345',
  'abcd123456', 'aaaabbbb12', 'zxcvbnm123', '1q2w3e4r5t', 'q1w2e3r4t5',
]);

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function isValidEmail(email) {
  if (typeof email !== 'string' || email.length < 3 || email.length > 254) return false;
  // 공백·제어문자·연속 점·도메인 없는 주소를 거부하는 보수적 검사.
  return /^[^\s@<>()[\]\\.,;:"']+(\.[^\s@<>()[\]\\.,;:"']+)*@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(email)
    && email.split('@')[0].length <= 64;
}

export function emailDomain(email) {
  const at = String(email ?? '').lastIndexOf('@');
  return at < 0 ? '' : String(email).slice(at + 1).toLowerCase();
}

export function isDisposableEmail(email) {
  const domain = emailDomain(email);
  if (!domain) return false;
  return DISPOSABLE_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// 중복 판정 전용 정규화 키. 발송 주소 자체는 바꾸지 않는다(보고서 3.7).
export function emailNormalizationKey(email) {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  if (at < 0) return normalized;
  let local = normalized.slice(0, at);
  let domain = normalized.slice(at + 1);
  local = local.split('+')[0];
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replaceAll('.', '');
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

export function validateNickname(value) {
  const nickname = String(value ?? '').trim().normalize('NFC');
  if (nickname.length < 2 || nickname.length > 12) return { ok: false, error: '닉네임은 2~12자로 입력하세요.' };
  if (!/^[가-힣a-zA-Z0-9_]+$/.test(nickname)) return { ok: false, error: '닉네임은 한글, 영문, 숫자, 밑줄만 쓸 수 있습니다.' };
  const lowered = nickname.toLowerCase();
  const reserved = ['admin', 'administrator', 'metaspec', '운영자', '관리자', '메타스펙', 'official', 'support'];
  if (reserved.some((word) => lowered === word || lowered.includes(word))) {
    return { ok: false, error: '운영자로 오해할 수 있는 닉네임은 쓸 수 없습니다.' };
  }
  return { ok: true, nickname };
}

export function validatePassword(password, { email = '', nickname = '' } = {}) {
  const value = String(password ?? '');
  if (value.length < 10) return { ok: false, error: '비밀번호는 10자 이상 입력하세요.' };
  if (new TextEncoder().encode(value).length > 72) return { ok: false, error: '비밀번호가 너무 깁니다. 조금 짧게 입력하세요.' };
  const lowered = value.toLowerCase();
  if (COMMON_PASSWORDS.has(lowered)) return { ok: false, error: '사용하기 쉬운 비밀번호입니다. 다른 비밀번호를 입력하세요.' };
  const local = normalizeEmail(email).split('@')[0];
  if (local.length >= 4 && lowered.includes(local)) return { ok: false, error: '이메일이 들어간 비밀번호는 사용할 수 없습니다.' };
  const nick = String(nickname ?? '').trim().toLowerCase();
  if (nick.length >= 2 && lowered.includes(nick)) return { ok: false, error: '닉네임이 들어간 비밀번호는 사용할 수 없습니다.' };
  if (/^(.)\1+$/.test(value)) return { ok: false, error: '같은 문자만 반복한 비밀번호는 사용할 수 없습니다.' };
  return { ok: true };
}

// 출생 연·월 자기 신고의 경계월 보수 판정(보고서 3.3).
// 기준 연령 생일이 속한 달에는 허용하지 않고 다음 달 1일부터 허용한다.
// now는 한국 날짜 기준 {year, month}로 받는다. 생년월일 전체는 저장하지 않는다.
export function meetsAgeByBirthYearMonth(birthYear, birthMonth, minimumAge, now) {
  const y = Number(birthYear); const m = Number(birthMonth);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return false;
  if (y < 1900 || y > now.year) return false;
  const allowedFromYear = y + minimumAge + (m === 12 ? 1 : 0);
  const allowedFromMonth = m === 12 ? 1 : m + 1;
  return now.year > allowedFromYear || (now.year === allowedFromYear && now.month >= allowedFromMonth);
}

export function koreaYearMonth(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit',
  }).formatToParts(date);
  return {
    year: Number(parts.find((p) => p.type === 'year')?.value),
    month: Number(parts.find((p) => p.type === 'month')?.value),
  };
}

// 로그인 후 이동 경로는 같은 사이트의 절대 경로만 허용한다(오픈 리다이렉트 방지).
export function safeNextPath(value, fallback = '/') {
  const next = String(value ?? '');
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f]/.test(next)) return fallback;
  return next;
}
