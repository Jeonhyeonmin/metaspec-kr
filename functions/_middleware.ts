/* Security headers: Functions 응답에도 정적 자산과 같은 기준을 붙인다.
   관리자 경로는 프레임 삽입을 완전히 막는다. */
export async function onRequest(context: any) {
  const response = await context.next();
  const path = new URL(context.request.url).pathname;
  if (!path.startsWith("/admin") && !path.startsWith("/api/admin")) {
    const headers = new Headers(response.headers);
    if (!headers.has("strict-transport-security")) {
      headers.set("strict-transport-security", "max-age=31536000");
    }
    if (!headers.has("content-security-policy")) {
      headers.set(
        "content-security-policy",
        "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'",
      );
    }
    if (!headers.has("x-content-type-options")) headers.set("x-content-type-options", "nosniff");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "same-origin");
  headers.set("cache-control", "no-store");
  headers.set("strict-transport-security", "max-age=31536000");
  headers.set("content-security-policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
