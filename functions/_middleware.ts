/* Security headers for the admin surface only; reader pages pass through unchanged. */
export async function onRequest(context: any) {
  const response = await context.next();
  const path = new URL(context.request.url).pathname;
  if (!path.startsWith("/admin") && !path.startsWith("/api/admin")) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "same-origin");
  headers.set("cache-control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
