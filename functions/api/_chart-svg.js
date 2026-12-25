/* 기사 차트 이미지 렌더러.
   AI 이미지 생성이 아니라 기사에 이미 있는 실제 수치를 코드로 그린다.
   메타스펙 로고·브랜드 색(차콜 #16191E·오렌지 #FF5500), 축 눈금,
   범례, 출처 표기를 넣어 전문 그래프 이미지로 보이게 한다. */
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v ?? "");
  return Number.isInteger(n) ? n.toLocaleString("ko-KR") : String(Math.round(n * 10) / 10);
};
function niceMax(max) {
  if (!(max > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (m * pow >= max) return m * pow;
  }
  return 10 * pow;
}
export function normalizeChart(chart) {
  if (!chart || typeof chart !== "object") return null;
  let items = Array.isArray(chart.items) ? chart.items : [];
  let unit = String(chart.unit || "");
  if (chart.type === "fps-benchmark" && chart.resolutions) {
    const key = Object.keys(chart.resolutions)[0];
    items = chart.resolutions[key] || [];
    unit = "FPS";
  }
  items = items
    .map((i) => ({ label: String(i?.label || "").slice(0, 48), value: Number(i?.value), display: i?.display ? String(i.display).slice(0, 24) : "", highlight: !!i?.highlight }))
    .filter((i) => i.label && Number.isFinite(i.value))
    .slice(0, 10);
  if (items.length < 2) return null;
  return {
    title: String(chart.title || "데이터 비교").slice(0, 90),
    unit: unit.slice(0, 12),
    source: String(chart.source || "").slice(0, 120),
    items,
  };
}
export function renderChartSvg(chart) {
  const d = normalizeChart(chart);
  if (!d) return null;
  const W = 1200, padL = 340, padR = 150, top = 168, rowH = 58, barH = 30;
  const H = top + d.items.length * rowH + 96;
  const plotW = W - padL - padR;
  const max = niceMax(Math.max(...d.items.map((i) => i.value), 1) * 1.02);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const grid = ticks.map((t) => {
    const x = padL + (t / max) * plotW;
    return `<line x1="${x}" y1="${top - 18}" x2="${x}" y2="${top + d.items.length * rowH - 14}" stroke="#E2E5EA" stroke-width="1"/><text x="${x}" y="${top + d.items.length * rowH + 14}" font-size="19" fill="#6B7280" text-anchor="middle">${fmt(t)}</text>`;
  }).join("");
  const rows = d.items.map((i, idx) => {
    const y = top + idx * rowH;
    const w = Math.max(2, (i.value / max) * plotW);
    const color = i.highlight || idx === 0 ? "#FF5500" : "#2A2F38";
    const label = i.label.length > 24 ? i.label.slice(0, 23) + "…" : i.label;
    return `<text x="${padL - 22}" y="${y + barH / 2 + 7}" font-size="22" font-weight="600" fill="#16191E" text-anchor="end">${esc(label)}</text>`
      + `<rect x="${padL}" y="${y}" width="${plotW}" height="${barH}" fill="#EEF1F5"/>`
      + `<rect x="${padL}" y="${y}" width="${w}" height="${barH}" fill="${color}"/>`
      + `<text x="${padL + w + 14}" y="${y + barH / 2 + 8}" font-size="23" font-weight="800" fill="${color}">${esc(i.display || fmt(i.value))}${i.display ? "" : esc(d.unit)}</text>`;
  }).join("");
  const source = d.source ? `출처: ${d.source}` : "메타스펙 데이터";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(d.title)}">
<rect width="${W}" height="${H}" fill="#FFFFFF"/>
<rect width="${W}" height="92" fill="#16191E"/>
<g transform="translate(44,22)"><path d="M4 48V4h11l13 20L41 4h11v44H41V24L28 42 15 24v24z" fill="#FFFFFF"/><rect x="56" y="4" width="9" height="16" fill="#FF5500"/></g>
<text x="132" y="58" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="34" font-weight="800" letter-spacing="2" fill="#FFFFFF">METASPEC</text>
<text x="392" y="58" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="24" fill="#9AA3B2">| DATA</text>
<text x="${W - 44}" y="40" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="19" fill="#C7CDD8" text-anchor="end"><tspan fill="#FF5500">■</tspan> 핵심 수치</text>
<text x="${W - 44}" y="68" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="19" fill="#C7CDD8" text-anchor="end"><tspan fill="#8A93A3">■</tspan> 비교 수치${d.unit ? ` (단위: ${esc(d.unit)})` : ""}</text>
<text x="44" y="140" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="34" font-weight="800" letter-spacing="-1" fill="#16191E">${esc(d.title)}</text>
<g font-family="Pretendard, 'Malgun Gothic', sans-serif">${grid}${rows}</g>
<line x1="44" y1="${H - 52}" x2="${W - 44}" y2="${H - 52}" stroke="#E2E5EA"/>
<text x="44" y="${H - 20}" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="19" fill="#6B7280">${esc(source)}</text>
<text x="${W - 44}" y="${H - 20}" font-family="Pretendard, 'Malgun Gothic', sans-serif" font-size="19" font-weight="700" fill="#9AA3B2" text-anchor="end">metaspecdaily.com</text>
</svg>`;
}
export function chartImageUrl(chart) {
  const json = JSON.stringify(chart);
  const b64 = Buffer.from(json, "utf8").toString("base64url");
  return `/api/chart?d=${b64}`;
}
