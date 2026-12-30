/* 기사 출력 계약 — 단일 규칙 원천.
   예전 구조는 글쓰기 AI가 자유 마크다운 한 덩어리에 산문·이미지·표·
   차트·캡션·출처를 다 섞어 내고, 뒤에서 게이트가 위반을 찾으면
   수리가 메우는 방식이었다. 규칙이 늘수록 어딘가 하나는 어긋나고
   수리가 만든 것을 게이트가 다시 막는 자기 모순이 반복됐다.
   이제 AI는 구조화 섹션(sections)만 내고, 마크다운 조립은 이 모듈이
   결정적으로 한다. 허용 목록 밖 이미지·출처, 내부 표기, 채우기
   캡션, 쓸모없는 표·차트는 조립 단계에서 버려져 본문에 들어갈
   통로 자체가 없다. 게이트(_post-rules)와 프롬프트(_definitions)는
   아래 상수를 공유한다. Python 게이트(scripts/post_rules.py)는 같은
   값을 미러링하고 test_article_contract가 대조한다. */

import EDITORIAL_POLICY from "./_editorial-policy.js"; /* 원본: src/data/editorial-policy.json (생성 모듈, check_prompt_sync 검사) */
import { isKoreanText, koreanCaption } from "./_caption-ko.js";
import { CHECKLIST_PROMPT, isOpinionQuestion, isTemplateCaption } from "./_checklist.js";
export { EDITORIAL_POLICY };
export const CONTRACT_VERSION = "article-contract-v1";
export const CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];
const _bodyRange = [EDITORIAL_POLICY.body_chars.min, EDITORIAL_POLICY.body_chars.max];
export const BODY_CHARS = Object.fromEntries(EDITORIAL_POLICY.body_chars.categories.map((c) => [c, _bodyRange])); /* 공통 정책 파일 기준. 제목·태그·출처 목록·SEO 메타데이터 제외 */
export const MIN_HEADINGS = { "게임 리뷰": 0, "게임 소식": 0, "트렌드": 0, "유출 검증": 0 };
export const MIN_SECTION_PROSE = { "게임 리뷰": 1, "게임 소식": 1, "트렌드": 1, "유출 검증": 1 } /* 산문 0자 섹션만 차단 */;
export const TITLE_CHARS = [0, null];
export const DESCRIPTION_CHARS = [0, null];

/* 내부 시스템 표기·빈 값 문자열. 산문에 섞이면 그 문장째 버린다.
   차단 사유 문구를 베껴 본문에 넣은 사고(id=26) 재발 방지. */
export const INTERNAL_LABEL_RE = /(핵심 지표|data_features|metric_not_in_body|data_metrics|data_poll|품질 게이트|차단 사유|검수 지시)/;
export const NULLISH_TEXT_RE = /\b(None|null|undefined|NaN)\b/;
/* 장면을 확인하지 않고 붙이는 채우기 캡션. */
export const FILLER_CAPTION_RE = /(기사에서 다룬 발표와 함께 공개된 자료|함께 공개된 자료다|보도와 연계된 미디어 자료|관련된 초기 시각 자료|메인 메뉴 탐색 화면|가이드라인 안내 화면|토론 플랫폼 인터페이스 화면|미디어 기사 아카이브 화면|정책 변경 소식 화면|관련\s*(자료|보도)\s*사진|자료 사진|보도 사진|함께 공개된 자료|관련해 공개된 자료|맥락의 자료|공식 자료 사진)/;
/* 장면을 말하지 않는 상투 캡션. 게이트(caption_generic)와 수리가
   같은 정규식을 쓴다. 예전에는 게이트만 이 패턴을 알아서, 수정
   요청을 반복해도 "Layton Br 대표 이미지" 같은 캡션이 그대로
   남아 차단이 풀리지 않았다(id=33). */
/* 주어·보어가 빠진 질문. 개방형 질문 변환이 "이유가 무엇이라고
   생각하십니까?"에서 무엇만 걷어내 "이유가 라고 생각하십니까?"를
   만들어 발행됐다(아크 레이더스 기사 id=43). 조사 뒤에 라고·보는가가
   바로 붙거나 조사만 남고 끝나는 질문은 문장이 완성되지 않은 것이다.
   게이트(_post-rules·post_rules.py)와 수리(toYesNoQuestion)가 같은
   정규식을 쓴다. */
export const BROKEN_QUESTION_RE = /(가|이|은|는|을|를)\s+(라고|이라고)\s*(생각|보)|\s(가|이|은|는|을|를|에|의)\s*\?$/;
export const GENERIC_CAPTION_RE = /(관련\s*(공식\s*)?이미지|공식 이미지|기기 모습|홍보 이미지|게임 화면|플랫폼에서 구동|콘솔 관련|관련 하드웨어|제품 이미지|대표 이미지|핵심 아트워크|인게임 장면|인터뷰 장면|게임 로고|공식 아트워크)\s*\.?$/;
const UNUSABLE_IMAGE_RE = /(images\.purexbox\.com|scorecardresearch|doubleclick|googlesyndication|facebook\.com\/tr|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url|spoiler[-_ ]?warning|warning[-_ ]?banner|spoiler[-_ ]?banner|signup|newsletter|smart[-_]?slot|hamburger|menu[-_]?icon|[-_/]icon[-_.]|[-_/]pattern[-_.]|[-_/]sprite|social[-_]?share|share[-_]?button|avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture))/i;
const DOMAIN_SOURCE_RE = /\b[a-z0-9-]+(?:\.[a-z0-9-]+){2,}\b/i;

/* 이미지 출처 표기의 단일 원천. CDN 호스트(xboxwire.thesourcemediaassets.com,
   cdn.mos.cms.futurecdn.net, assetsio.gnwcdn.com)를 그대로 적으면 게이트가
   caption_source_domain으로 막는데, 수리가 같은 호스트를 다시 써서 수정
   요청을 반복해도 차단이 풀리지 않았다(id=31·32). 호스트·서브도메인 토큰을
   매체명으로 바꾸고, 모르는 도메인은 빈 값으로 돌려 호출자가 등록 출처
   매체명으로 대체하게 한다. 도메인 자체를 출처로 내보내지 않는다. */
export const OUTLET_BY_HOST = {
  "eurogamer.net": "Eurogamer", "gamesindustry.biz": "GamesIndustry.biz",
  "kotaku.com": "Kotaku", "gamespot.com": "GameSpot", "polygon.com": "Polygon",
  "ign.com": "IGN", "pcgamer.com": "PC Gamer", "rockpapershotgun.com": "Rock Paper Shotgun",
  "vg247.com": "VG247", "gamesradar.com": "GamesRadar+", "nintendolife.com": "Nintendo Life",
  "pushsquare.com": "Push Square", "purexbox.com": "Pure Xbox", "gematsu.com": "Gematsu",
  "siliconera.com": "Siliconera", "automaton-media.com": "Automaton",
  "inven.co.kr": "인벤", "thisisgame.com": "디스이즈게임",
  "blog.playstation.com": "PlayStation Blog", "news.xbox.com": "Xbox Wire",
  "xbox.com": "Xbox Wire", "playstation.com": "PlayStation Blog",
};
const OUTLET_BY_TOKEN = [
  [/(^|\.)xboxwire\./, "Xbox Wire"], [/(^|\.)thesourcemediaassets\.com$/, "Xbox Wire"],
  [/(^|\.)gnwcdn\.com$/, "Eurogamer"], [/(^|\.)futurecdn\.net$/, "GamesRadar+"],
  [/(^|\.)steamstatic\.com$/, "Steam"], [/(^|\.)playstation\./, "PlayStation Blog"],
  [/(^|\.)eurogamer\./, "Eurogamer"], [/(^|\.)gamesradar\./, "GamesRadar+"],
];
export function isDomainCredit(value) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(value || "").trim());
}
export function creditNameFor(source, url, fallback = "") {
  const raw = String(source || "").trim();
  if (raw && !isDomainCredit(raw)) return raw;
  let host = "";
  const hostSource = isDomainCredit(raw) ? raw : "";
  try { host = (hostSource || new URL(String(url || "")).host).toLowerCase().replace(/^www\./, ""); } catch { host = hostSource.toLowerCase(); }
  if (OUTLET_BY_HOST[host]) return OUTLET_BY_HOST[host];
  const registrable = host.split(".").slice(-2).join(".");
  if (OUTLET_BY_HOST[registrable]) return OUTLET_BY_HOST[registrable];
  for (const [re, name] of OUTLET_BY_TOKEN) if (re.test(host)) return name;
  const fb = String(fallback || "").trim();
  return fb && !isDomainCredit(fb) ? fb : "";
}
/* 파일명 형태 alt(Starfield-Shattered-Space-hero-...)는 장면 설명이 아니다.
   게이트와 수리가 같은 판정을 공유해야 수리가 고친 alt를 게이트가 다시
   막지 않는다. */
export function isFilenameAlt(alt, url = "") {
  const a = String(alt || "").trim();
  if (!a) return true;
  if (/\.(jpe?g|png|webp|avif|gif|svg)$/i.test(a)) return true;
  if (!/\s/.test(a) && /[-_]/.test(a) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(a)) return true;
  try {
    const base = new URL(String(url)).pathname.split("/").pop().replace(/\.[a-z0-9]+$/i, "");
    if (base && a.toLowerCase() === base.toLowerCase()) return true;
  } catch {}
  return false;
}
export function humanizeFilenameAlt(alt, url = "") {
  let stem = String(alt || "").trim();
  if (!stem || /\s/.test(stem)) {
    try { stem = new URL(String(url)).pathname.split("/").pop() || ""; } catch {}
  }
  const words = stem.replace(/\.[a-z0-9]+$/i, "").split(/[-_]+/)
    .filter((w) => w && !/^\d+$/.test(w) && !/^(hero|keyart|key|art|screenshot|image|img|photo|thumb|thumbnail|banner|header|capsule|1920x1080|2560|1200)$/i.test(w));
  if (!words.length) return "";
  return words.map((w) => (/^[a-z]+$/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(" ") + " 대표 이미지";
}

export const CONTRACT_PROMPT = [
  "출력 계약(article-contract-v1): 본문을 자유 마크다운으로 쓰지 말고 sections 배열로 반환하라. 각 섹션은 heading, paragraphs(산문 문단 배열), 선택 항목 image{url,alt,caption,source}, table{headers,rows}, chart{title,unit,items[{label,value,display}]}로 구성한다. 독자 질문은 reader_question 한 줄로, 출처는 sources[{name,url}]로 따로 반환하라. body_markdown 필드는 쓰지 마라. 마크다운 조립은 시스템이 한다.",
  "섹션 산문에는 내부 표기(핵심 지표·차단 사유·data_features 등 검수 용어)와 None·null 같은 빈 값 문자열을 절대 넣지 마라. 그런 문장은 시스템이 버린다.",
  "이미지는 image_candidates에 있는 URL만 쓰고, 주제와 직접 맞는 것만 섹션에 붙여라. 맞는 이미지가 없는 섹션은 image를 비워라. 캡션은 반드시 자연스러운 한국어 한 줄로 실제 장면만 쓰고, 영어 alt·제목을 그대로 옮기지 마라. 고유명사는 한국어 표기 관례를 따르고, 기사 제목을 복사하거나 채우기 문구와 도메인 출처를 쓰지 마라. 장면을 모르면 caption을 비워 출처만 남겨라.",
  "표는 비교할 수치가 있을 때만, 핵심 열만 남겨 넣고, 차트는 같은 단위 수치가 3개 이상 비교될 때만 넣어라. 연도·날짜 차트와 미확인 값으로 찬 표는 시스템이 버린다.",
  "데이터 기능은 판단 가치가 있을 때만 채운다. poll·reactions도 필수가 아니며, 독자 질문이 자연스러울 때만 넣는다. 개수를 채우려고 지표·표·차트·투표를 만들지 마라.",
  CHECKLIST_PROMPT,
].join("\n");

const str = (v, max = 4000) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function cleanSentence(sentence) {
  const s = str(sentence, 2000);
  if (!s) return "";
  if (INTERNAL_LABEL_RE.test(s) || NULLISH_TEXT_RE.test(s)) return "";
  return s;
}
function cleanParagraph(text) {
  /* 문장 단위로 걸러 내부 표기 문장만 버리고 나머지는 살린다. */
  const raw = String(text ?? "").replace(/!\[([^\]]*)\]\([^)]*\)/g, "").replace(/^#{1,6}\s+.*$/gm, "");
  const sentences = raw.split(/(?<=[.!?。])\s+/).map(cleanSentence).filter(Boolean);
  return sentences.join(" ").trim();
}
function cleanCaption(caption, alt, title = "", heading = "") {
  let c = str(caption || alt, 300);
  c = c.replace(FILLER_CAPTION_RE, "").replace(/이미지 출처\s*:\s*[^.]*\.?/g, "").trim();
  /* 상투 캡션("대표 이미지")은 조립 단계에서 버린다. 남기면 게이트가
     막고 AI 수정으로도 같은 캡션이 돌아와 차단이 반복된다(id=33). */
  if (GENERIC_CAPTION_RE.test(c) || isTemplateCaption(c)) return "";
  /* 기사 제목 복사 캡션은 장면 설명이 아니라 버린다(밸브 기사 사례). */
  const key = (v) => String(v || "").toLowerCase().replace(/[^0-9a-z가-힣]+/g, "");
  if (title && key(c) === key(title)) return "";
  if (DOMAIN_SOURCE_RE.test(c)) c = c.replace(DOMAIN_SOURCE_RE, "").replace(/\s{2,}/g, " ").trim();
  /* 영어 캡션은 한국어로 바꾼다(id=55). */
  return koreanCaption(c.replace(/[.\s]+$/, ""), { title, heading });
}
function usableTable(table) {
  const headers = (Array.isArray(table?.headers) ? table.headers : []).map((h) => str(h, 80)).filter(Boolean);
  const rows = (Array.isArray(table?.rows) ? table.rows : [])
    .map((r) => (Array.isArray(r) ? r.map((c) => str(c, 200)) : []))
    .filter((r) => r.length);
  if (headers.length < 2 || rows.length < 1) return null;
  /* 출처·기준 시점·비고 열은 걷어낸다. 핵심 열만 남긴다. */
  const keep = headers.map((h, i) => (/^(출처|기준\s*시점|비고|참고)$/.test(h) ? -1 : i)).filter((i) => i >= 0);
  if (keep.length < 2) return null;
  const h2 = keep.map((i) => headers[i]);
  const r2 = rows.map((r) => keep.map((i) => r[i] ?? ""));
  const cells = r2.flat();
  const numeric = cells.filter((c) => /\d/.test(c)).length;
  /* 수치 셀이 절반 미만인 표는 판단 자료가 아니라 채우기다. */
  if (!cells.length || numeric / cells.length < 0.4) return null;
  if (r2.every((r) => r.slice(1).every((c) => /확인되지|미공개|미정|알 수 없/.test(c)))) return null;
  return { headers: h2, rows: r2 };
}
function usableChart(chart) {
  const items = (Array.isArray(chart?.items) ? chart.items : [])
    .map((it) => ({ label: str(it?.label, 80), value: Number(it?.value), display: str(it?.display, 80) }))
    .filter((it) => it.label && Number.isFinite(it.value));
  if (items.length < 3) return null;
  /* 연도·날짜 나열 차트 금지. */
  if (items.every((it) => /^(19|20)\d{2}/.test(it.label) || (it.value >= 1900 && it.value <= 2100))) return null;
  return { title: str(chart?.title, 120), unit: str(chart?.unit, 40), source: str(chart?.source, 120), items };
}

/* 구형 body_markdown 출력을 섹션으로 파싱한다(스키마 없는 폴백 호출 대비). */
export function parseMarkdownSections(body) {
  const sections = [];
  let current = null;
  for (const block of String(body || "").split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t) continue;
    const heading = t.match(/^#{1,6}\s+(.+)$/m);
    if (heading && t.startsWith("#")) {
      current = { heading: heading[1].trim(), paragraphs: [] };
      sections.push(current);
      const rest = t.replace(/^#{1,6}\s+.+$/m, "").trim();
      if (rest) current.paragraphs.push(rest);
      continue;
    }
    if (!current) { current = { heading: "핵심 사실", paragraphs: [] }; sections.push(current); }
    const img = t.match(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/);
    if (img && !current.image) {
      current.image = { url: img[2], alt: img[1], evidence: img[3] || "", caption: "", source: "" };
      const rest = t.replace(/!\[[^\]]*\]\([^)]*\)/, "").replace(/^\*.*\*$/m, "").trim();
      if (rest) current.paragraphs.push(rest);
      continue;
    }
    if (/^\|/.test(t)) {
      const lines = t.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|"));
      const cells = (l) => l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (lines.length >= 3) current.table = { headers: cells(lines[0]), rows: lines.slice(2).map(cells) };
      continue;
    }
    if (/^```chart/.test(t)) {
      try { current.chart = JSON.parse(t.replace(/^```chart\s*|```$/g, "")); } catch {}
      continue;
    }
    current.paragraphs.push(t);
  }
  return sections;
}

/* AI 출력을 계약대로 정규화하고 마크다운을 조립한다.
   ctx: { allowedImageUrls:Set|null, allowedSourceUrls:Set|null, imageCandidates:[{url,alt,source}] }
   반환: { output, errors:[{code,message}], dropped:[string] } */
export function normalizeArticleOutput(output, ctx = {}) {
  const errors = [];
  const dropped = [];
  const out = { ...(output || {}) };
  let sections = Array.isArray(out.sections) && out.sections.length ? out.sections : null;
  if (!sections && out.body_markdown) sections = parseMarkdownSections(out.body_markdown);
  if (!sections || !sections.length) {
    errors.push({ code: "contract_sections", message: "sections 배열이 비어 있습니다. 구조화 섹션으로 다시 반환하세요." });
    sections = [];
  }
  const candidateByUrl = new Map((ctx.imageCandidates || []).map((c) => [c?.url, c]));
  const seenParagraphs = new Set();
  const seenImages = new Set();
  const cleanSections = [];
  for (const raw of sections) {
    const heading = str(raw?.heading, 120).replace(/^#{1,6}\s+/, "");
    if (!heading || /^(출처|원본 출처|참고 자료)$/.test(heading)) continue;
    const paragraphs = [];
    for (const p of Array.isArray(raw?.paragraphs) ? raw.paragraphs : [raw?.paragraphs].filter(Boolean)) {
      const cleaned = cleanParagraph(p);
      if (!cleaned) { if (str(p)) dropped.push("내부 표기·빈 값 문단"); continue; }
      const key = cleaned.replace(/\s+/g, "");
      if (seenParagraphs.has(key)) { dropped.push("중복 문단"); continue; }
      seenParagraphs.add(key);
      paragraphs.push(cleaned);
    }
    const section = { heading, paragraphs };
    const img = raw?.image;
    if (img?.url) {
      const allowed = !ctx.allowedImageUrls || ctx.allowedImageUrls.has(img.url);
      if (!allowed || UNUSABLE_IMAGE_RE.test(img.url) || seenImages.has(img.url)) {
        dropped.push("허용 목록 밖·사용 불가 이미지");
      } else {
        seenImages.add(img.url);
        const cand = candidateByUrl.get(img.url) || {};
        let alt = str(img.alt || cand.alt, 200);
        const caption = cleanCaption(img.caption, alt, out.title, heading);
        /* 파일명 alt는 캡션 장면으로, 캡션도 없으면 파일명을 풀어 쓴다.
           그대로 두면 게이트가 막고 수정 요청으로도 안 풀린다. */
        if (isFilenameAlt(alt, img.url) || alt.length < 8 || GENERIC_CAPTION_RE.test(alt)) {
          alt = (caption && !isFilenameAlt(caption, img.url) ? caption : humanizeFilenameAlt(alt, img.url)) || alt;
          if (GENERIC_CAPTION_RE.test(alt)) alt = str(out.title, 200) || alt;
        }
        const evidence = img.evidence || cand.alt || (!isKoreanText(alt) ? alt : "");
        if (!isKoreanText(alt)) alt = caption || koreanCaption(alt, { title: out.title, heading });
        section.image = {
          url: img.url,
          alt,
          evidence,
          caption,
          source: creditNameFor(img.source || cand.source, img.url, ctx.fallbackCredit || ""),
        };
      }
    }
    const table = usableTable(raw?.table);
    if (raw?.table && !table) dropped.push("쓸모없는 표");
    if (table) section.table = table;
    const chart = usableChart(raw?.chart);
    if (raw?.chart && !chart) dropped.push("쓸모없는 차트");
    if (chart) section.chart = chart;
    /* 산문 없는 섹션은 이미지·표로 채우지 않고 버린다. */
    if (!paragraphs.length) { dropped.push("산문 없는 섹션: " + heading); continue; }
    cleanSections.push(section);
  }
  if (!cleanSections.length) errors.push({ code: "contract_sections", message: "산문이 있는 섹션이 없습니다." });

  /* 독자 질문: 마지막 섹션(독자 판단) 끝 한 줄로만 둔다. */
  let readerQuestion = str(out.reader_question, 160);
  if (readerQuestion && !readerQuestion.endsWith("?")) readerQuestion += "?";
  // 사실 확인형 독자 질문은 버린다. 찬반·의견형만 남긴다.
  if (readerQuestion && !isOpinionQuestion(readerQuestion)) {
    dropped.push("사실 확인형 독자 질문");
    readerQuestion = "";
  }
  const sources = (Array.isArray(out.sources) ? out.sources : [])
    .map((s) => ({ name: str(s?.name, 80), url: str(s?.url, 500) }))
    .filter((s) => /^https?:\/\//.test(s.url) && (!ctx.allowedSourceUrls || ctx.allowedSourceUrls.has(s.url)));
  if (Array.isArray(out.sources) && out.sources.length && !sources.length) dropped.push("허용 목록 밖 출처");

  const parts = [];
  cleanSections.forEach((section, idx) => {
    parts.push("## " + section.heading);
    parts.push(...section.paragraphs);
    if (section.table) {
      parts.push([
        "| " + section.table.headers.join(" | ") + " |",
        "| " + section.table.headers.map(() => "---").join(" | ") + " |",
        ...section.table.rows.map((r) => "| " + r.join(" | ") + " |"),
      ].join("\n"));
    }
    if (section.chart) parts.push("```chart\n" + JSON.stringify(section.chart) + "\n```");
    if (section.image) {
      const ev = String(section.image.evidence || "").replace(/["\[\]]/g, "").trim().slice(0, 160);
      parts.push(`![${section.image.alt}](${section.image.url}${ev && !/[가-힣]/.test(ev) && !GENERIC_CAPTION_RE.test(ev) ? ` "${ev}"` : ""})`);
      const cap = [section.image.caption, section.image.source ? `이미지 출처: ${section.image.source}` : ""].filter(Boolean).join(". ");
      if (cap) parts.push(`*${cap}*`);
    }
    if (readerQuestion && idx === cleanSections.length - 1) parts.push(readerQuestion);
  });
  if (sources.length) {
    parts.push("## 출처");
    parts.push(sources.map((s) => `- [${s.name || "원문"}](${s.url})`).join("\n"));
  }
  out.sections = cleanSections;
  out.reader_question = readerQuestion || undefined;
  out.sources = sources;
  out.body_markdown = parts.join("\n\n");
  return { output: out, errors, dropped };
}

export const SECTION_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: {
      heading: { type: "string" },
      paragraphs: { type: "array", items: { type: "string" } },
      image: { type: "object", properties: { url: { type: "string" }, alt: { type: "string" }, caption: { type: "string" } } }, /* 출처는 후보 메타데이터로 시스템이 채운다 */
      table: {
        type: "object",
        properties: {
          headers: { type: "array", items: { type: "string" } },
          rows: { type: "array", items: { type: "array", items: { type: "string" } } },
        },
      },
      chart: {
        type: "object",
        properties: {
          title: { type: "string" }, unit: { type: "string" }, source: { type: "string" },
          items: { type: "array", items: { type: "object", properties: { label: { type: "string" }, value: { type: "number" }, display: { type: "string" } } } },
        },
      },
    },
    required: ["heading", "paragraphs"],
  },
};
export const SOURCE_SCHEMA = {
  type: "array",
  items: { type: "object", properties: { name: { type: "string" }, url: { type: "string" } }, required: ["name", "url"] },
};
