// 운영 크론 인증. 수집과 거래성 메일 자동 발송이 함께 쓴다.
// 짧은 비밀값은 추측 표면이 커서 받지 않는다(출시 점검과 같은 32자 기준).
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  let binary = '';
  new Uint8Array(digest).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

export async function isOpsCronRequest(env: any, request: Request): Promise<boolean> {
  const secret = env?.OPS_CRON_SECRET;
  const presented = request.headers.get('x-ops-secret') || '';
  if (!secret || String(secret).trim().length < 32 || !presented) return false;
  const [a, b] = await Promise.all([sha256(presented), sha256(String(secret))]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
