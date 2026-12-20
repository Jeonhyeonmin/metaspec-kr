// 이벤트 추첨 순수 로직. 서버(functions)와 테스트가 같은 코드를 쓴다.
// 추첨은 동결(freeze) 시점에 응모자 목록 해시와 시드 해시를 먼저 공개하고,
// 실행 뒤 시드를 공개해 누구나 같은 순서가 재현되는지 검증할 수 있게 한다.

export function maskNickname(nickname) {
  const text = String(nickname ?? '').trim();
  if (!text) return '회원';
  const chars = [...text];
  if (chars.length === 1) return `${chars[0]}*`;
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(Math.min(chars.length - 2, 4))}${chars[chars.length - 1]}`;
}

function hexToBytes(hex) {
  const clean = String(hex).replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

// 시드에서 결정적으로 난수 스트림을 만든다(HMAC-SHA256 카운터 방식).
// Math.random을 쓰지 않으므로 공개된 시드로 결과를 재현할 수 있다.
export async function seededShuffle(items, seedHex) {
  const result = [...items];
  const key = await crypto.subtle.importKey(
    'raw', hexToBytes(seedHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  let counter = 0;
  let pool = new Uint8Array(0);
  let offset = 0;
  const nextUint32 = async () => {
    if (offset + 4 > pool.length) {
      const message = new TextEncoder().encode(`metaspec-draw:${counter}`);
      counter += 1;
      pool = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
      offset = 0;
    }
    const value = (pool[offset] << 24) | (pool[offset + 1] << 16) | (pool[offset + 2] << 8) | pool[offset + 3];
    offset += 4;
    return value >>> 0;
  };
  for (let i = result.length - 1; i > 0; i -= 1) {
    // 모듈러 편향을 피하려고 거부 샘플링한다.
    const limit = Math.floor(0x100000000 / (i + 1)) * (i + 1);
    let value = await nextUint32();
    while (value >= limit) value = await nextUint32();
    const j = value % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomHex(bytes = 32) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
}
