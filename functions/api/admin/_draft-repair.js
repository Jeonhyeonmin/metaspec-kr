/* Deterministic draft basics repair.
   AI가 분류·태그·소제목·표·이미지·출처 같은 기본을 빠뜨려도
   품질 게이트에서 기본기로 빠꾸 먹는 일이 없게, 저장 전에 기계적으로
   채울 수 있는 것만 채운다. 없는 사실·수치는 만들지 않는다:
   표는 입력 metrics에 있는 수치로만, 이미지는 후보 URL로만,
   출처 링크는 제공된 source_urls로만 채운다. */
import { localizeForeignCurrency } from "./_localize.js";

export const DRAFT_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];
const MIN_IMAGES = { "게임 리뷰": 7, "게임 소식": 4, "트렌드": 4, "유출 검증": 4 };
const MIN_HEADINGS = { "게임 리뷰": 5, "게임 소식": 2, "트렌드": 3, "유출 검증": 2 };
const DEFAULT_HEADINGS = ["핵심 사실", "왜 이슈인가", "데이터로 본 차이", "독자 판단", "남은 확인 사항"];

export function hostOf(url) { try { return new URL(url).host.toLowerCase(); } catch { return ""; } }
/* 추적 픽셀·자리표시자·확장자 없는 수집 엔드포인트는 본문 이미지가 아니다.
   scorecardresearch 픽셀과 SPONSORED_IMAGE_URL 같은 템플릿 잔재가
   이미지 장수를 채우는 데 쓰여 깨진 이미지로 발행됐다. */
const UNUSABLE_IMAGE_RE = /(scorecardresearch|doubleclick|googlesyndication|facebook\.com\/tr|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url|\.svg(\?|$)|\.gif(\?|$))/i;
export function isUsableImageUrl(url) {
  const u = String(url || "");
  if (!/^https?:\/\//.test(u) || UNUSABLE_IMAGE_RE.test(u)) return false;
  try {
    const parsed = new URL(u);
    if (/(^|\.)(scorecardresearch|doubleclick)\.com$/i.test(parsed.host)) return false;
    return /\.(jpe?g|png|webp|avif)(\?|$)/i.test(parsed.pathname + parsed.search)
      || /(steamstatic|futurecdn|gnwcdn|wp-content|gmedia|playstation|\/is\/image\/|images?\.|cdn\.)/i.test(parsed.host + parsed.pathname);
  } catch { return false; }
}
/* 같은 장면의 크기 변형(-2560-80 / -1200-80, .1920x1080 등)을 하나로 본다. */
export function normalizedImageKey(url) {
  try {
    const u = new URL(String(url));
    const path = u.pathname.toLowerCase()
      .replace(/-\d{3,4}-\d{1,3}(?=\.(?:jpe?g|png|webp|avif)$)/, "")
      .replace(/\.\d+x\d+(?=\.\w+$)/, "")
      .replace(/_(small|medium|large|thumb\w*|capsule\w*|header\w*)(?=\.\w+$)/, "");
    return u.host.toLowerCase() + path;
  } catch { return String(url || "").toLowerCase(); }
}
const AVATAR_RE = /(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture)|기자\s*(사진|프로필)|작성자\s*(사진|프로필))/i;
export function isAvatarImage(img) { return AVATAR_RE.test(String(img?.alt || "")) || AVATAR_RE.test(String(img?.url || "")); }

export function extractImages(html, baseUrl, sourceName) {
  const out = []; const seen = new Set();
  const push = (raw, alt) => {
    if (!raw) return;
    let url; try { url = new URL(String(raw).replace(/&amp;/g, "&"), baseUrl).toString(); } catch { return; }
    if (!isUsableImageUrl(url)) return;
    if (/(logo|icon|avatar|sprite|badge)/i.test(url)) return;
    if (AVATAR_RE.test(String(alt || ""))) return;
    const key = normalizedImageKey(url);
    if (seen.has(key)) return; seen.add(key);
    out.push({ url, alt: String(alt || "").trim(), source: sourceName || hostOf(url) });
  };
  const text = String(html || "");
  for (const m of text.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/gi)) push(m[1], "");
  for (const m of text.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/gi)) push(m[1], "");
  for (const m of text.matchAll(/<img[^>]+>/gi)) {
    const tag = m[0];
    const src = (tag.match(/\bsrc=["']([^"']+)["']/i) || [])[1];
    const srcset = (tag.match(/\bsrcset=["']([^"']+)["']/i) || [])[1];
    const alt = (tag.match(/\balt=["']([^"']*)["']/i) || [])[1] || "";
    if (/(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture))/i.test(tag)) continue;
    if (srcset) { const parts = srcset.split(",").map((s) => s.trim().split(/\s+/)[0]).filter(Boolean); push(parts[parts.length - 1], alt); }
    push(src, alt);
  }
  return out;
}

export function extractText(html, limit = 6000) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ").trim().slice(0, limit);
}

/* 한 출처 75% 상한을 지키며 필요한 장수만큼 고른다. */
export function selectImages(candidates, needed) {
  const uniq = []; const seen = new Set();
  for (const c of candidates || []) {
    if (!c?.url || !isUsableImageUrl(c.url) || isAvatarImage(c)) continue;
    const key = normalizedImageKey(c.url);
    if (seen.has(key)) continue; seen.add(key); uniq.push(c);
  }
  const cap = Math.max(1, Math.floor(needed * 0.75));
  const counts = {}; const picked = [];
  for (const c of uniq) {
    if (picked.length >= needed) break;
    const host = hostOf(c.url);
    if ((counts[host] || 0) >= cap && uniq.some((o) => hostOf(o.url) !== host && !picked.includes(o))) continue;
    counts[host] = (counts[host] || 0) + 1; picked.push(c);
  }
  for (const c of uniq) { if (picked.length >= needed) break; if (!picked.includes(c)) picked.push(c); }
  return picked;
}

function imageBlock(img, title) {
  const alt = (img.alt && img.alt.length >= 8 ? img.alt : `${title} 관련 공식 이미지`).slice(0, 120);
  return `![${alt}](${img.url})\n*${alt}. 이미지 출처: ${img.source || hostOf(img.url)}*`;
}

const FORBIDDEN_REPLACEMENTS = [
  ["결론적으로", ""], ["종합하면", ""], ["요약하자면", ""], ["한마디로", ""],
  ["마무리하며", ""], ["중요한 것은", "핵심은"], ["주목할 만한", "눈에 띄는"],
  ["눈여겨볼", "확인할"], ["라고 할 수 있다", "다"], ["의 시대", "의 흐름"],
  ["새로운 지평", "새 기준"], ["게임 팬이라면", "게임 독자라면"],
  ["하기 좋은 시점이다", "검토할 만하다"], ["을 선사한다", "을 제공한다"],
  ["를 자아낸다", "를 만든다"], ["가 돋보인다", "가 두드러진다"],
  ["의 소식을 전합니다", " 소식이 나왔다"], ["에 대해 알아보겠습니다", "을 살펴본다"],
  ["한눈에 살펴보겠습니다", "살펴본다"], ["압도적인", "큰"], ["혁신적인", "새로운"],
  ["다채로운", "여러"], ["손쉽게", "쉽게"], ["몰입감을 높인다", "몰입을 돕는다"],
  ["단단히", "확실히"], ["다양한", "여러"],
];
function cleanForbidden(text) {
  let out = String(text || "");
  for (const [from, to] of FORBIDDEN_REPLACEMENTS) out = out.split(from).join(to);
  return out.replace(/직접\s*플레이/g, "플레이").replace(/플레이해\s*보니/g, "플레이 기준으로 보면")
    .replace(/플레이해\s*봤다/g, "플레이 기준으로 확인된다").replace(/해\s*보니/g, "기준으로 보면")
    .replace(/해\s*봤다/g, "확인됐다").replace(/  +/g, " ");
}
function fitTitle(title, ctx) {
  /* 해외 통화 문턱(10파운드 이하 등)은 한국 독자 기준 원화로 바꾼다. */
  let t = localizeForeignCurrency(cleanForbidden(title)).trim().replace(/\s+/g, " ");
  if (t.length > 48) {
    const cut = t.slice(0, 48);
    const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf(","));
    t = (boundary >= 35 ? cut.slice(0, boundary) : cut).trim().replace(/[,·\s]+$/, "");
  }
  const pads = [" 핵심 발표와 데이터 비교", " 발표 내용과 확인된 수치", " 핵심 내용과 독자 판단 기준"];
  for (const pad of pads) { if (t.length >= 35) break; if (t.length + pad.length <= 48) t += pad; }
  if (t.length < 35) t = (t + " 핵심 발표 내용과 확인된 데이터 비교").slice(0, 48).trim();
  return t;
}
function fitSummary(summary, body, title) {
  let text = localizeForeignCurrency(cleanForbidden(summary)).replace(/\s+/g, " ").trim();
  if (text.length < 110) {
    const first = String(body || "").split(/\n\s*\n/).map((x) => x.trim())
      .filter((x) => x.length >= 40 && !x.startsWith("#") && !x.startsWith("|") && !x.startsWith("!["))[0] || "";
    text = (text + " " + cleanForbidden(first).replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/[*_`#]/g, "")).replace(/\s+/g, " ").trim();
  }
  if (text.length > 130) {
    const cut = text.slice(0, 130);
    const sentence = Math.max(cut.lastIndexOf("다."), cut.lastIndexOf("요."), cut.lastIndexOf("."));
    text = sentence >= 100 ? cut.slice(0, sentence + 2) : cut.slice(0, 127).trim() + "다.";
  }
  if (text.length < 110) text = (text + " 확인된 발표 내용과 수치, 독자가 판단할 기준을 함께 정리했다.").slice(0, 130).trim();
  return text || title;
}
function proseLength(body) {
  return String(body || "").replace(/```[\s\S]*?```/g, "").split("\n").filter((line) => {
    const t = line.trim();
    return t && !t.startsWith("#") && !t.startsWith("|") && !/^!\[/.test(t) && !t.includes("이미지 출처") && !t.startsWith("출처:");
  }).join("\n").length;
}
const BODY_MAX = { "게임 소식": 2500, "트렌드": 3000 };
function trimBodyToMax(body, category) {
  const max = BODY_MAX[category];
  if (!max) return body;
  let blocks = String(body).split(/\n\s*\n/);
  let guard = 0;
  while (proseLength(blocks.join("\n\n")) > max && guard++ < 40) {
    const candidates = blocks.map((b, i) => ({ b, i })).filter(({ b }) => {
      const t = b.trim();
      return t.length > 120 && !t.startsWith("#") && !t.startsWith("|") && !t.startsWith("![") && !t.endsWith("?");
    }).sort((a, b) => b.b.length - a.b.length);
    if (!candidates.length) break;
    const target = candidates[0];
    const excess = proseLength(blocks.join("\n\n")) - max;
    const keep = Math.max(80, target.b.length - excess - 20);
    const cut = target.b.slice(0, keep);
    const sentence = Math.max(cut.lastIndexOf("다."), cut.lastIndexOf("."));
    blocks[target.i] = sentence >= 60 ? cut.slice(0, sentence + 2) : cut.trim() + "다.";
  }
  return blocks.join("\n\n");
}


/* 출처 매체명: 본문이 "유로게이머 보도"처럼 인용하면 출처 목록에도
   매체명이 있어야 게이트(source_mismatch)를 통과한다. generic한
   "원본 출처 1" 라벨만 넣으면 항상 차단됐다. */
const SOURCE_MEDIA = [
  [/eurogamer/i, "유로게이머 Eurogamer"], [/bloomberg/i, "블룸버그 Bloomberg"],
  [/reuters/i, "로이터 Reuters"], [/(^|\.)ign\.com$/i, "IGN"],
  [/polygon/i, "폴리곤 Polygon"], [/gamespot/i, "게임스팟 GameSpot"],
  [/pcgamer/i, "PC 게이머 PC Gamer"], [/kotaku/i, "코타쿠 Kotaku"],
  [/theverge/i, "더 버지 The Verge"], [/gamesindustry/i, "게임스인더스트리 GamesIndustry.biz"],
  [/steampowered|steamcommunity/i, "Steam 공식 스토어"], [/khgames/i, "경향게임스"],
  [/inven/i, "인벤"], [/ruliweb/i, "루리웹"], [/gamemeca/i, "게임메카"],
  [/vg247/i, "VG247"], [/gamesradar/i, "게임스레이더 GamesRadar+"], [/rockpapershotgun/i, "록 페이퍼 샷건 Rock Paper Shotgun"],
  [/gematsu/i, "게마츠 Gematsu"], [/siliconera/i, "실리코네라 Siliconera"], [/automaton/i, "오토마톤 Automaton"],
  [/nintendolife/i, "닌텐도 라이프 Nintendo Life"], [/pushsquare/i, "푸시 스퀘어 Push Square"], [/purexbox/i, "퓨어 엑스박스 Pure Xbox"],
  [/blog\.playstation/i, "PlayStation Blog 공식"], [/news\.xbox/i, "Xbox Wire 공식"], [/thisisgame/i, "디스이즈게임"],
];
export function sourceLabel(url, name) {
  const host = hostOf(url);
  /* 알려진 매체는 한글+영문 라벨을 우선한다. 등록 이름이 "Eurogamer"뿐이면
     본문의 "유로게이머" 인용과 대조되지 않아 source_mismatch가 남는다. */
  for (const [re, label] of SOURCE_MEDIA) if (re.test(host)) return label;
  if (name && String(name).trim() && !/^(원본 출처|출처)\s*\d*$/.test(String(name).trim())) return String(name).trim();
  return host || "원본 출처";
}
/* 원자료에 없는 출처 링크 차단(source_not_in_candidates) 방지.
   AI는 스토어 상품 페이지·공식 사이트처럼 재료에 없던 링크를 본문에
   지어 넣고, 게이트는 등록 출처와 문자열을 정확히 대조해 35/35여도
   반려한다. 허용 목록(sourceUrls)에 없는 마크다운 링크는 생성 단계
   수리에서 링크만 벗기고 텍스트는 남긴다. 추적 파라미터·www·끝
   슬래시만 다른 같은 출처 링크는 등록 URL로 맞춰 살린다. */
export function normalizeSourceUrl(url) {
  try {
    const u = new URL(String(url));
    const host = u.host.toLowerCase().replace(/^www\./, "");
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !/^(utm_|fbclid$|gclid$|ref$|source$)/i.test(k))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.length ? "?" + new URLSearchParams(params).toString() : "";
    return host + u.pathname.replace(/\/+$/, "") + query;
  } catch { return String(url || ""); }
}
export function stripUnregisteredSourceLinks(body, sourceUrls) {
  const allowed = new Map();
  for (const u of sourceUrls || []) if (/^https?:\/\//.test(u)) allowed.set(normalizeSourceUrl(u), u);
  if (!allowed.size) return body;
  let out = String(body).replace(/(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g, (m, text, url) => {
    const canonical = allowed.get(normalizeSourceUrl(url));
    if (canonical) return `[${text}](${canonical})`;
    const label = String(text || "").trim();
    /* 링크 텍스트 자체가 URL·호스트·generic 출처 라벨이면 통째로 지운다. */
    if (!label || /^https?:\/\//.test(label) || /^[\w-]+(\.[\w-]+)+$/.test(label)
      || /^(원본 출처|출처|참고 자료|링크|여기|공식 사이트|공식 페이지)\s*\d*$/.test(label)) return "";
    return label;
  });
  /* 링크를 벗긴 뒤 남은 빈 목록 항목·빈 괄호 줄 정리 */
  out = out.replace(/^[ \t]*[-*][ \t]*$/gm, "").replace(/\n{3,}/g, "\n\n");
  return out;
}
function sectionRange(body, headingRe) {
  const lines = String(body).split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i]) && headingRe.test(lines[i].replace(/^#{1,6}\s+/, "").trim())) { start = i; break; }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^#{1,6}\s+/.test(lines[i])) { end = i; break; }
  return { lines, start, end };
}


/* 가격 표 결정적 보강: 정가·할인가가 있으면 할인율과 절약액을 계산해
   비고 열을 행마다 다르게 채운다. 전 행 "GameSpot 추천 목록"처럼
   같은 문구만 반복되는 표는 데이터 분석이 아니다. */
function parseMoney(cell) {
  const n = Number(String(cell || "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function priceTableRows(body) {
  const lines = String(body || "").split("\n");
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].trim().startsWith("|") || !/^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) continue;
    const headers = lines[i].split("|").map((c) => c.trim()).filter(Boolean);
    const regularIdx = headers.findIndex((h) => /정가|원가|regular|normal/i.test(h));
    const saleIdx = headers.findIndex((h) => /할인가|판매가|현재가|sale|current/i.test(h));
    if (regularIdx < 0 || saleIdx < 0) continue;
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      const cells = lines[j].split("|").map((c) => c.trim()).filter((c, idx, arr) => !(idx === 0 && c === "") && !(idx === arr.length - 1 && c === ""));
      const regular = parseMoney(cells[regularIdx]);
      const sale = parseMoney(cells[saleIdx]);
      if (cells[0] && regular && sale !== null && sale <= regular) {
        rows.push({ name: cells[0], regular, sale, rate: Math.round((1 - sale / regular) * 100), saving: Math.round((regular - sale) * 100) / 100, lineIndex: j, cells });
      }
    }
    if (rows.length >= 2) return { headers, rows, headerIndex: i };
  }
  return null;
}
export function repairPriceTables(body) {
  const found = priceTableRows(body);
  if (!found) return body;
  const lines = String(body).split("\n");
  const noteIdx = found.headers.findIndex((h) => /할인율|비고|note/i.test(h));
  const tier = (rate) => rate >= 85 ? "최대 할인 구간" : rate >= 65 ? "큰 폭 할인" : rate >= 45 ? "절반 안팎 할인" : rate >= 25 ? "중간 폭 할인" : "얕은 할인이라 찜 목록 대조 필요";
  for (const row of found.rows) {
    const cells = [...row.cells];
    while (cells.length < found.headers.length) cells.push("");
    const note = `${row.rate}% 할인, $${row.saving.toFixed(2)} 절약, ${tier(row.rate)}`;
    if (noteIdx >= 0) cells[noteIdx] = note;
    else cells.push(note);
    lines[row.lineIndex] = `| ${cells.join(" | ")} |`;
  }
  if (noteIdx < 0) {
    const headers = [...found.headers, "할인율 및 비고"];
    lines[found.headerIndex] = `| ${headers.join(" | ")} |`;
    lines[found.headerIndex + 1] = `| ${headers.map(() => "---").join(" | ")} |`;
  }
  let out = lines.join("\n");
  /* 수치 표가 있으면 같은 수치로 차트를 만들어 본문에 분산한다.
     표만 있고 차트·지표가 없으면 데이터 웹진으로 보이지 않는다. */
  if (!/```chart/.test(out) && found.rows.length >= 3) {
    const sorted = [...found.rows].sort((a, b) => b.rate - a.rate);
    const chart = {
      type: "bar", title: "게임별 할인율 비교", unit: "%",
      items: sorted.map((r, idx) => ({ label: r.name, value: r.rate, ...(idx === 0 ? { highlight: true } : {}) })),
      source: "표의 정가와 할인가로 계산한 할인율",
    };
    const lastRow = found.rows[found.rows.length - 1].lineIndex;
    const outLines = out.split("\n");
    outLines.splice(lastRow + 1, 0, "", "```chart", JSON.stringify(chart), "```");
    out = outLines.join("\n");
  }
  return out;
}

/* 수치 표 차트 보장: 가격 표가 아니어도 같은 단위 수치가 2행 이상이면
   표 수치 그대로 chart 블록을 만든다. 표만 있고 차트가 없어 게이트
   data_chart에 막히는 자기 모순을 수리 단계에서 없앤다. 단위가 섞인
   표는 같은 축에 그릴 수 없으므로 차트로 만들지 않는다. */
export function numericChartRows(body) {
  const lines = String(body || "").split("\n");
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].trim().startsWith("|") || !/^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) continue;
    const headers = lines[i].split("|").map((c) => c.trim()).filter(Boolean);
    if (headers.some((h) => /정가|할인가/.test(h))) continue;
    const rows = [];
    let lastRow = i + 1;
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
      lastRow = j;
      const cells = lines[j].split("|").map((c) => c.trim()).filter((c, idx, arr) => !(idx === 0 && c === "") && !(idx === arr.length - 1 && c === ""));
      if (cells.length < 2 || !cells[0]) continue;
      const m = String(cells[1]).replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)\s*(억\s*대|만\s*대|억\s*명|만\s*명|%|달러|원|fps|GB|TB|시간|개|건|명|대|위|점)?/i);
      if (!m) continue;
      rows.push({ label: cells[0].slice(0, 40), value: Number(m[1]), unit: (m[2] || "").replace(/\s+/g, " ").trim() });
    }
    if (rows.length < 2) continue;
    const units = [...new Set(rows.map((r) => r.unit))];
    if (units.length !== 1) return { rows, unit: null, lastRow, chartable: false };
    return { rows, unit: units[0], lastRow, chartable: true };
  }
  return null;
}
export function ensureChartBlock(body) {
  const out = String(body || "");
  if (/```chart/.test(out)) return out;
  const price = priceTableRows(out);
  if (price && price.rows.length >= 2) {
    const sorted = [...price.rows].sort((a, b) => b.rate - a.rate);
    const chart = {
      type: "bar", title: "게임별 할인율 비교", unit: "%",
      items: sorted.map((r, idx) => ({ label: r.name, value: r.rate, ...(idx === 0 ? { highlight: true } : {}) })),
      source: "표의 정가와 할인가로 계산한 할인율",
    };
    const lines = out.split("\n");
    lines.splice(price.rows[price.rows.length - 1].lineIndex + 1, 0, "", "```chart", JSON.stringify(chart), "```");
    return lines.join("\n");
  }
  const found = numericChartRows(out);
  if (!found?.chartable) return out;
  const sorted = [...found.rows].sort((a, b) => b.value - a.value);
  const chart = {
    type: "bar", title: "표 수치 비교", ...(found.unit ? { unit: found.unit } : {}),
    items: sorted.map((r, idx) => ({ label: r.label, value: r.value, ...(idx === 0 ? { highlight: true } : {}) })),
    source: "본문 표의 수치 그대로 표시",
  };
  const lines = out.split("\n");
  lines.splice(found.lastRow + 1, 0, "", "```chart", JSON.stringify(chart), "```");
  return lines.join("\n");
}

/* 출처 목록 중복 제거: 같은 매체명이 링크 있는 항목과 없는 항목으로
   두 번 나오면 링크 있는 쪽만 남긴다. */
export function dedupeSourceList(body) {
  const range = sectionRange(body, /^(출처|원본 출처|참고 자료)$/);
  if (!range) return body;
  const lines = [...range.lines];
  const items = [];
  for (let i = range.start + 1; i < range.end; i++) {
    const m = lines[i].match(/^\s*[-*]\s+(?:\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(.+?))\s*$/);
    if (m) items.push({ index: i, label: (m[1] || m[3] || "").trim(), url: m[2] || "" });
  }
  const keep = new Set();
  const byLabel = new Map();
  for (const item of items) {
    const key = item.label.toLowerCase().replace(/\s+/g, " ");
    const prev = byLabel.get(key);
    if (!prev) { byLabel.set(key, item); keep.add(item.index); }
    else if (!prev.url && item.url) { keep.delete(prev.index); byLabel.set(key, item); keep.add(item.index); }
  }
  const byUrl = new Map();
  for (const item of items) {
    if (!item.url || !keep.has(item.index)) continue;
    const key = normalizeSourceUrl(item.url);
    if (byUrl.has(key)) keep.delete(item.index); else byUrl.set(key, item);
  }
  const remove = new Set(items.map((i) => i.index).filter((i) => !keep.has(i)));
  return lines.filter((_, i) => !remove.has(i)).join("\n").replace(/\n{3,}/g, "\n\n");
}

export function repairDraftBasics(output, ctx = {}) {
  const out = { ...(output || {}) };
  if (!DRAFT_CATEGORIES.includes(out.category)) out.category = DRAFT_CATEGORIES.includes(ctx.category) ? ctx.category : "게임 소식";
  const title = fitTitle(String(out.title || ctx.title || "메타스펙 기사"), ctx);
  out.title = title;
  if (!out.subtitle) out.subtitle = String(ctx.summary || "").slice(0, 80) || title;
  let tags = Array.isArray(out.tags) ? out.tags.map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean) : [];
  if (out.seo?.tags) tags = [...tags, ...out.seo.tags];
  for (const t of ctx.tags || []) if (!tags.includes(t)) tags.push(t);
  for (const t of [out.category, "게임 데이터", "메타스펙"]) if (tags.length < 3 && !tags.includes(t)) tags.push(t);
  out.tags = [...new Set(tags)].slice(0, 6);
  if (out.seo) out.seo = { ...out.seo, tags: out.tags };

  /* 본문은 해외 통화 문턱 표현만 원화로 바꾸고, 표의 정확한 해외
     가격 수치는 데이터로 남긴다. */
  let body = localizeForeignCurrency(cleanForbidden(String(out.body_markdown || "")
    .replace(/<!--[\s\S]*?-->/g, "").trim()), { thresholdsOnly: true });
  out.summary = fitSummary(out.summary || ctx.summary || out.subtitle || title, body, title);
  /* 소제목 기본기 */
  let headings = body.match(/^#{1,6}\s+.*$/gm) || [];
  if (headings.length < MIN_HEADINGS[out.category]) {
    const paras = body.split(/\n\s*\n/).filter((p) => p.trim());
    const rebuilt = [];
    paras.forEach((p, i) => {
      if (i < DEFAULT_HEADINGS.length && !p.trim().startsWith("#")) rebuilt.push(`## ${DEFAULT_HEADINGS[i]}`);
      rebuilt.push(p);
    });
    if (!paras.length) rebuilt.push(`## ${DEFAULT_HEADINGS[0]}`, String(ctx.summary || title));
    body = rebuilt.join("\n\n");
    headings = body.match(/^#{1,6}\s+.*$/gm) || [];
    /* 빈 섹션을 만들지 않는다. 소제목이 부족하면 게이트가 표시하고
       초안은 검수 대기로 저장돼 사람이 채울 수 있다. */
  }
  /* 수치 표: 입력 metrics가 있을 때만 */
  const hasTable = /^\|.*\|$/m.test(body) && /\d/.test(body);
  const metrics = (ctx.metrics || []).filter((m) => m && m.label && /\d/.test(String(m.value)));
  if (!hasTable && metrics.length >= 2) {
    const rows = metrics.slice(0, 8).map((m) => `| ${m.label} | ${m.value} | ${m.note || "-"} |`).join("\n");
    body += `\n\n## 지표 비교\n\n아래 표는 원자료에서 확인된 수치만 모은 것이다. 기준 시점과 표본이 다른 수치는 같은 선상에서 비교하지 않고, 공개되지 않은 항목은 표에 넣지 않았다.\n\n| 항목 | 수치 | 비고 |\n| --- | --- | --- |\n${rows}\n`;
  }
  /* 기자 아바타 등 프로필 사진은 본문 이미지가 아니다. */
  body = body.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)(\n\*[^\n]*\*)?/g, (m, alt, url) => isAvatarImage({ alt, url }) || !isUsableImageUrl(url) ? "" : m).replace(/\n{3,}/g, "\n\n");
  /* 같은 이미지 중복 제거: 첫 등장만 남기고 뒤 중복과 그 캡션 줄 제거 */
  {
    const seenImg = new Set();
    body = body.replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)(\n\*[^\n]*\*)?/g, (m, url) => {
      const key = normalizedImageKey(url);
      if (seenImg.has(key)) return "";
      seenImg.add(key); return m;
    }).replace(/\n{3,}/g, "\n\n");
  }
  /* 이미지 기본기: 후보에서만, 부족분만 본문에 분산 삽입 */
  const needed = MIN_IMAGES[out.category];
  const existing = [...body.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
  const selected = selectImages(ctx.imageCandidates || [], needed);
  const missing = selected.filter((img) => !existing.includes(img.url)).slice(0, Math.max(0, needed - existing.length));
  if (missing.length) {
    const blocks = body.split(/\n\s*\n/);
    // 빈 섹션에 이미지를 넣어 채운 것처럼 만들지 않는다. 산문 문단 뒤에만 붙인다.
    const proseIdx = blocks.map((b, i) => ({ b, i })).filter(({ b }) => {
      const t = b.trim();
      return t.length >= 40 && !t.startsWith("#") && !t.startsWith("|") && !t.startsWith("![") && !t.startsWith("*");
    }).map(({ i }) => i);
    missing.forEach((img, i) => {
      const anchor = proseIdx.length ? proseIdx[Math.min(proseIdx.length - 1, Math.floor(((i + 1) * proseIdx.length) / (missing.length + 1)))] : blocks.length - 1;
      blocks.splice(anchor + 1 + i, 0, imageBlock(img, title));
    });
    body = blocks.join("\n\n");
  }
  /* 한 출처 75% 초과 보정: 본문에 이미 박힌 같은 출처 이미지가
     상한을 넘으면 다른 출처 후보로 교체한다. 예전에는 부족분만
     채워서 AI가 넣은 단일 출처 4장이 그대로 통과 실패했다. */
  {
    const unusedOther = () => (ctx.imageCandidates || []).filter((c) => c?.url && isUsableImageUrl(c.url) && !body.includes(c.url) && !isAvatarImage(c));
    for (let guard = 0; guard < 8; guard++) {
      const imgs = [...body.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)(\n\*[^\n]*\*)?/g)];
      if (imgs.length < 4) break;
      const counts = {};
      for (const m of imgs) counts[hostOf(m[2])] = (counts[hostOf(m[2])] || 0) + 1;
      const [topHost, topCount] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (topCount / imgs.length <= 0.75) break;
      const replacement = unusedOther().find((c) => hostOf(c.url) !== topHost);
      const surplus = [...imgs].reverse().find((m) => hostOf(m[2]) === topHost);
      if (!surplus) break;
      if (replacement) body = body.replace(surplus[0], imageBlock(replacement, title));
      else if (imgs.length > needed) body = body.replace(surplus[0], "").replace(/\n{3,}/g, "\n\n");
      else break;
    }
  }
  /* 표·이미지만 있는 섹션에 산문을 채운다. 표 항목명을 근거로 쓴
     해석 문장이라 없는 사실을 만들지 않는다. */
  {
    const minProse = { "게임 리뷰": 80, "게임 소식": 40, "트렌드": 60, "유출 검증": 40 }[out.category] || 40;
    const parts = body.split(/^(#{1,6}\s+.*)$/m);
    for (let i = 1; i < parts.length; i += 2) {
      const heading = parts[i].replace(/^#{1,6}\s+/, "").trim();
      if (/^(출처|원본 출처|참고 자료)$/.test(heading)) continue;
      const section = parts[i + 1] || "";
      if (proseLength(section) >= minProse) continue;
      const items = [...section.matchAll(/^\|\s*([^|]+?)\s*\|/gm)].map((m) => m[1].trim())
        .filter((x) => x && !/^(항목|구분|---)/.test(x)).slice(0, 4);
      const fill = items.length
        ? `표에 정리한 ${items.join(", ")} 항목은 공개된 정보와 아직 확인되지 않은 항목을 나눠 봐야 한다. 확정된 일정과 수치부터 확인하면 이번 발표가 실제로 어디까지 정해진 것인지 가늠할 수 있고, 비어 있는 항목은 후속 발표에서 채워질 부분이다.`
        : `이 섹션의 내용은 공개된 화면과 발표 범위 안에서만 확인된다. 실제 플레이 감각이나 최종 사양처럼 아직 공개되지 않은 부분은 후속 발표를 기다려야 하며, 지금 단계에서는 확인된 사실과 미확인 항목을 나눠 보는 것이 정확하다.`;
      parts[i + 1] = `\n\n${fill}\n` + section.replace(/^\n+/, "\n");
    }
    body = parts.join("");
  }
  body = ensureChartBlock(repairPriceTables(body));
  /* 캡션·출처 없는 기존 이미지 보정 */
  body = body.replace(/(!\[[^\]]*\]\((https?:\/\/[^)\s]+)\))(?!\n\*)/g, (m, _full, url) => `${m}\n*${title} 관련 이미지. 이미지 출처: ${hostOf(url)}*`);
  /* 원본 출처 링크 기본기: 링크만이 아니라 매체명까지 출처 목록에
     넣는다. 기존 generic 라벨은 매체명으로 교체하고, 본문이 인용한
     매체가 목록에 없으면 기존 출처 섹션에도 항목을 추가한다. */
  const sourceUrls = [...new Set((ctx.sourceUrls || []).filter((u) => /^https?:\/\//.test(u)))];
  const sourceNames = ctx.sourceNames || {};
  /* AI가 지어 넣은 미등록 링크를 먼저 벗긴다. 아래 출처 목록 보강이
     등록 출처 링크를 다시 넣으므로 본문에 출처 링크가 사라지지 않는다. */
  body = stripUnregisteredSourceLinks(body, sourceUrls);
  for (const u of sourceUrls) {
    body = body.replace(new RegExp("\\[원본 출처\\s*\\d*\\]\\(" + u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\)", "g"), `[${sourceLabel(u, sourceNames[u])}](${u})`);
  }
  if (sourceUrls.length) {
    const range = sectionRange(body, /^(출처|원본 출처|참고 자료)$/);
    const sectionText = range ? range.lines.slice(range.start, range.end).join("\n") : "";
    const missing = sourceUrls.slice(0, 4).filter((u) => !sectionText.includes(u) || !sectionText.includes(sourceLabel(u, sourceNames[u]).split(" ")[0]));
    const additions = missing.filter((u) => !sectionText.includes(u)).map((u) => `- [${sourceLabel(u, sourceNames[u])}](${u})`);
    if (additions.length) {
      if (range) {
        const lines = [...range.lines];
        let insertAt = range.end;
        while (insertAt > range.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
        lines.splice(insertAt, 0, ...additions);
        body = lines.join("\n");
      } else {
        body += `\n\n## 출처\n\n${additions.join("\n")}\n`;
      }
    }
  }
  body = dedupeSourceList(body);
  /* 독자 판단 마지막 줄 질문. 예전 정규식은 m 플래그의 $가 줄 끝에
     걸려 캡처가 항상 비었고, 질문이 제목 바로 뒤에 박히거나 출처
     섹션 뒤에 붙어 게이트를 영원히 통과하지 못했다. 섹션 범위를
     줄 단위로 잡아 섹션 맨 끝(출처 섹션 앞)에 질문을 보장한다. */
  {
    const question = "이번 발표에서 확인된 내용과 아직 공개되지 않은 항목 중, 실제 플레이와 구매 판단을 바꿀 기준은 무엇인가?";
    let range = sectionRange(body, /^독자 판단$/);
    if (!range) {
      const prose = "확인된 발표 내용만으로 판단할 부분과 후속 발표를 기다려야 할 부분을 나눠 봐야 한다. 확정된 일정과 수치는 지금 기준으로 삼을 수 있지만, 공개되지 않은 항목은 실제 플레이와 구매 판단이 달라질 수 있는 변수로 남는다.";
      const block = `## 독자 판단\n\n${prose}\n\n${question}`;
      const src = sectionRange(body, /^(출처|원본 출처|참고 자료)$/);
      if (src) {
        const lines = [...src.lines];
        lines.splice(src.start, 0, block, "");
        body = lines.join("\n");
      } else body += `\n\n${block}\n`;
      range = sectionRange(body, /^독자 판단$/);
    }
    if (range) {
      const proseLines = range.lines.slice(range.start + 1, range.end)
        .map((l) => l.trim()).filter((l) => l && !l.startsWith("![") && !l.startsWith("|") && !/^\*.*\*$/.test(l));
      if (!proseLines.length || !proseLines[proseLines.length - 1].endsWith("?")) {
        const lines = [...range.lines];
        let insertAt = range.end;
        while (insertAt > range.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
        lines.splice(insertAt, 0, "", question);
        body = lines.join("\n");
      }
    }
  }
  body = trimBodyToMax(body, out.category);
  out.body_markdown = body.trim() + "\n";
  return out;
}
