/* 기사 차트 이미지 엔드포인트.
   본문 chart 블록의 실제 수치를 SVG 그래프 이미지로 실시간 생성한다.
   데이터는 URL에 인코딩돼 있어 기사마다 같은 이미지가 캐시된다. */
import { renderChartSvg } from "./_chart-svg.js";

export async function onRequestGet({ request }: { request: Request }) {
  const url = new URL(request.url);
  const d = url.searchParams.get("d") || "";
  if (!d || d.length > 6000) return new Response("bad chart data", { status: 400 });
  let chart: unknown;
  try {
    const b64 = d.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    chart = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return new Response("bad chart data", { status: 400 });
  }
  const svg = renderChartSvg(chart);
  if (!svg) return new Response("no chart data", { status: 400 });
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=86400, immutable",
    },
  });
}
