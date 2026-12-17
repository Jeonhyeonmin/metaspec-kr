// 공개 쓰기 API 공통 동일 출처 검사: 다른 사이트에서 폼/스크립트로 투표와 구독을 남용하는 것을 막는다.
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin) {
    try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  return !fetchSite || fetchSite === 'same-origin' || fetchSite === 'none';
}
export const forbidden = () => new Response(JSON.stringify({ error: '허용되지 않은 요청 출처입니다.' }), { status: 403, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
