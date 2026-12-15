/* Deterministic draft basics repair.
   AI가 분류·태그·소제목·표·이미지·출처 같은 기본을 빠뜨려도
   품질 게이트에서 기본기로 빠꾸 먹는 일이 없게, 저장 전에 기계적으로
   채울 수 있는 것만 채운다. 없는 사실·수치는 만들지 않는다:
   표는 입력 metrics에 있는 수치로만, 이미지는 후보 URL로만,
   출처 링크는 제공된 source_urls로만 채운다. */
export const DRAFT_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];
const MIN_IMAGES = { "게임 리뷰": 7, "게임 소식": 4, "트렌드": 4, "유출 검증": 4 };
const MIN_HEADINGS = { "게임 리뷰": 5, "게임 소식": 2, "트렌드": 3, "유출 검증": 2 };
const DEFAULT_HEADINGS = ["핵심 사실", "왜 이슈인가", "데이터로 본 차이", "독자 판단", "남은 확인 사항"];

export function hostOf(url) { try { return new URL(url).host.toLowerCase(); } catch { return ""; } }
const AVATAR_RE = /(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture)|기자\s*(사진|프로필)|작성자\s*(사진|프로필))/i;
export function isAvatarImage(img) { return AVATAR_RE.test(String(img?.alt || "")) || AVATAR_RE.test(String(img?.url || "")); }

export function extractImages(html, baseUrl, sourceName) {
  const out = []; const seen = new Set();
  const push = (raw, alt) => {
    if (!raw) return;
    let url; try { url = new URL(String(raw).replace(/&amp;/g, "&"), baseUrl).toString(); } catch { return; }
    if (!/^https?:\/\//.test(url) || /\.(svg|gif)(\?|$)/i.test(url)) return;
    if (/(logo|icon|avatar|sprite|pixel|tracking|badge)/i.test(url)) return;
    if (AVATAR_RE.test(String(alt || ""))) return;
    const key = url.split("?")[0].toLowerCase();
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
    if (!c?.url || isAvatarImage(c)) continue;
    const key = String(c.url).split("?")[0].toLowerCase();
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

export function repairDraftBasics(output, ctx = {}) {
  const out = { ...(output || {}) };
  if (!DRAFT_CATEGORIES.includes(out.category)) out.category = DRAFT_CATEGORIES.includes(ctx.category) ? ctx.category : "게임 소식";
  const title = String(out.title || ctx.title || "메타스펙 기사").trim();
  out.title = title;
  if (!out.subtitle) out.subtitle = String(ctx.summary || "").slice(0, 80) || title;
  if (!out.summary || String(out.summary).length < 30) out.summary = String(ctx.summary || out.subtitle || title).slice(0, 200);
  let tags = Array.isArray(out.tags) ? out.tags.map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean) : [];
  if (out.seo?.tags) tags = [...tags, ...out.seo.tags];
  for (const t of ctx.tags || []) if (!tags.includes(t)) tags.push(t);
  for (const t of [out.category, "게임 데이터", "메타스펙"]) if (tags.length < 3 && !tags.includes(t)) tags.push(t);
  out.tags = [...new Set(tags)].slice(0, 6);
  if (out.seo) out.seo = { ...out.seo, tags: out.tags };

  let body = String(out.body_markdown || "")
    .replace(/<!--[\s\S]*?-->/g, "").trim();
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
    for (let i = headings.length; i < MIN_HEADINGS[out.category]; i++) body += `\n\n## ${DEFAULT_HEADINGS[i % DEFAULT_HEADINGS.length]}\n\n확인된 범위 안에서만 판단한다.`;
  }
  /* 수치 표: 입력 metrics가 있을 때만 */
  const hasTable = /^\|.*\|$/m.test(body) && /\d/.test(body);
  const metrics = (ctx.metrics || []).filter((m) => m && m.label && /\d/.test(String(m.value)));
  if (!hasTable && metrics.length >= 2) {
    const rows = metrics.slice(0, 8).map((m) => `| ${m.label} | ${m.value} | ${m.note || "-"} |`).join("\n");
    body += `\n\n## 지표 비교\n\n| 항목 | 수치 | 비고 |\n| --- | --- | --- |\n${rows}\n`;
  }
  /* 기자 아바타 등 프로필 사진은 본문 이미지가 아니다. */
  body = body.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)(\n\*[^\n]*\*)?/g, (m, alt, url) => isAvatarImage({ alt, url }) ? "" : m).replace(/\n{3,}/g, "\n\n");
  /* 같은 이미지 중복 제거: 첫 등장만 남기고 뒤 중복과 그 캡션 줄 제거 */
  {
    const seenImg = new Set();
    body = body.replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)(\n\*[^\n]*\*)?/g, (m, url) => {
      const key = url.split("?")[0].toLowerCase();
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
  /* 캡션·출처 없는 기존 이미지 보정 */
  body = body.replace(/(!\[[^\]]*\]\((https?:\/\/[^)\s]+)\))(?!\n\*)/g, (m, _full, url) => `${m}\n*${title} 관련 이미지. 이미지 출처: ${hostOf(url)}*`);
  /* 원본 출처 링크 기본기 */
  const sourceUrls = (ctx.sourceUrls || []).filter((u) => /^https?:\/\//.test(u));
  const cited = sourceUrls.filter((u) => body.includes(u));
  if (sourceUrls.length && cited.length < Math.min(2, sourceUrls.length)) {
    const links = sourceUrls.slice(0, 3).map((u, i) => `- [원본 출처 ${i + 1}](${u})`).join("\n");
    body += `\n\n## 출처\n\n${links}\n`;
  }
  out.body_markdown = body.trim() + "\n";
  return out;
}
