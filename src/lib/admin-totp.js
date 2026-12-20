// 관리자 2단계 인증(TOTP, RFC 6238). 비밀값은 ADMIN_TOTP_SECRET
// 환경 변수에만 두고 저장소·클라이언트 코드에 넣지 않는다.
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeBase32(value) {
  const clean = String(value ?? '').toUpperCase().replace(/[\s=-]/g, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = (buffer << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes.length ? new Uint8Array(bytes) : null;
}

export function totpSecretValid(secret) {
  const bytes = decodeBase32(secret);
  // 짧은 비밀값은 추측 공격에 약하므로 128비트 이상만 받는다.
  return Boolean(bytes && bytes.length >= 16);
}

export async function totpCode(secret, counter, digits = 6) {
  const keyBytes = decodeBase32(secret);
  if (!keyBytes) return null;
  const message = new Uint8Array(8);
  let remaining = BigInt(counter);
  for (let i = 7; i >= 0; i -= 1) {
    message[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  const key = await crypto.subtle.importKey(
    'raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24)
    | ((digest[offset + 1] & 0xff) << 16)
    | ((digest[offset + 2] & 0xff) << 8)
    | (digest[offset + 3] & 0xff);
  return String(binary % (10 ** digits)).padStart(digits, '0');
}

function codesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ±1 구간(90초)만 허용하고, 맞은 구간 번호를 돌려준다.
// 호출자는 구간 번호를 한 번만 쓸 수 있게 기록해 코드 재사용을 막아야 한다.
export async function verifyTotp(secret, code, nowMs = Date.now()) {
  const presented = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(presented) || !totpSecretValid(secret)) return null;
  const counter = Math.floor(nowMs / 30000);
  for (const candidate of [counter - 1, counter, counter + 1]) {
    if (candidate < 0) continue;
    const expected = await totpCode(secret, candidate);
    if (expected && codesEqual(expected, presented)) return candidate;
  }
  return null;
}
