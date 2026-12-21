/* Security headers: Functions 응답에도 정적 자산과 같은 기준을 붙인다.
   관리자 경로는 프레임 삽입을 완전히 막는다. */
export async function onRequest(context: any) {
  const requestUrl = new URL(context.request.url);
  // pages.dev 운영 주소와 www는 공식 도메인과 같은 페이지를 중복 노출한다.
  // 읽기 요청만 공식 도메인으로 보내고, 워크플로의 API POST는 건드리지 않는다.
  if ((requestUrl.hostname === "metaspec-kr.pages.dev" || requestUrl.hostname === "www.metaspecdaily.com") &&
      (context.request.method === "GET" || context.request.method === "HEAD")) {
    requestUrl.protocol = "https:";
    requestUrl.hostname = "metaspecdaily.com";
    requestUrl.port = "";
    return Response.redirect(requestUrl.toString(), 301);
  }
  const response = await context.next();
  const path = requestUrl.pathname;
  const isPreviewHost = requestUrl.hostname.endsWith(".metaspec-kr.pages.dev");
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
    if (isPreviewHost) headers.set("x-robots-tag", "noindex, nofollow");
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
