/* 기계 검증 게이트 post-rules-v1 — scripts/post_rules.py와 같은 상수·규칙.
   카테고리별 분량: 게임 리뷰 3,000자 이상, 게임 소식 1,800~2,500자, 트렌드 2,000~3,000자.
   상수를 바꿀 때는 Python 쪽과 테스트를 함께 바꾼다.
   캡션-이미지 일치, 분석 독창성, 번역 복사 여부는 기계 판정 불가라
   여기서 통과로 간주하지 않는다(프롬프트 지시 + 사람 검수 영역). */

export const GATE_VERSION = "post-rules-v1";
export const CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];

export const BODY_CHARS: Record<string, [number, number | null]> = {
  "게임 리뷰": [3000, null],
  "게임 소식": [1800, 2500],
  "트렌드": [2000, 3000],
  "유출 검증": [500, null],
};
const MIN_IMAGES: Record<string, number> = { "게임 리뷰": 7, "게임 소식": 4, "트렌드": 4, "유출 검증": 4 };
const MIN_HEADINGS: Record<string, number> = { "게임 리뷰": 5, "게임 소식": 2, "트렌드": 3, "유출 검증": 2 };
const MAX_SINGLE_HOST_SHARE = 0.75;
/* 소제목만 있고 이미지·표로 채운 빈 섹션 차단. 전체 분량만 보면
   첫 섹션에 글을 몰고 나머지를 이미지로 채우는 편법이 통과한다. */
const MIN_SECTION_PROSE: Record<string, number> = { "게임 리뷰": 80, "게임 소식": 40, "트렌드": 60, "유출 검증": 40 };
const AVATAR_IMAGE_RE = /(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture)|기자\s*(사진|프로필)|작성자\s*(사진|프로필))/i;

export const FORBIDDEN_PHRASES = [
  "결론적으로", "종합하면", "요약하자면", "한마디로", "마무리하며", "중요한 것은",
  "주목할 만한", "눈여겨볼", "라고 할 수 있다", "의 시대", "새로운 지평",
  "게임 팬이라면", "하기 좋은 시점이다", "을 선사한다", "를 자아낸다",
  "가 돋보인다", "의 소식을 전합니다", "에 대해 알아보겠습니다",
  "한눈에 살펴보겠습니다", "압도적인", "혁신적인", "다채로운", "손쉽게",
  "몰입감을 높인다", "단단히", "다양한",
];
const FORBIDDEN_TITLE_PATTERNS = [
  "의 실체", "보다 먼저 봐야 할", "분석 기준", "총정리", "완벽 가이드",
  "메타 분석", "스펙 분석", "에서 갈린다",
];
const FIRST_PERSON_PATTERNS = [
  /직접\s*플레이/, /플레이해\s*보니/, /플레이해\s*봤/, /해\s*보니/, /해\s*봤다/,
  /내\s*PC에서는/, /제\s*PC에서는/, /내가\s*(직접\s*)?플레이/,
  /저는\s*(직접\s*)?플레이/, /필자가\s*(직접\s*)?플레이/,
  /플레이하면서\s*(느꼈|확인했|겪었)/,
];
const OPINION_MARKERS = ["라고 느꼈다", "라고 본다", "로 보인다"];
const PLACEHOLDERS = [
  "[이미지 필요", "[이미지 확인 필요]", "[사용 조건 확인 필요]",
  "[내용 입력]", "TODO", "TBD", "작성 중", "lorem ipsum",
];

export interface PostViolation { code: string; message: string; severity: "revise" | "block"; }
export interface PostGateInput {
  category?: string | null;
  title?: string | null;
  body?: string | null;
  description?: string | null;
  tags?: string[] | null;
  coverImage?: string | null;
  playMemo?: boolean;
  allowedImageUrls?: Set<string> | null;
  allowedSourceUrls?: Set<string> | null;
  rumor?: Record<string, unknown> | null;
}

const IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const LINK_RE = /(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;

export function proseChars(body: string): number {
  const lines: string[] = [];
  for (const raw of String(body || "").replace(/```[\s\S]*?```/g, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("|")) continue;
    if (/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/.test(line)) continue;
    if (line.includes("이미지 출처") || line.startsWith("출처:") || line.startsWith("*출처")) continue;
    if (line.startsWith("현재 한국 스토어 가격:") || line.startsWith(">") || line.startsWith("---")) continue;
    lines.push(
      line
        .replace(/(?<!!)\[([^\]]*)\]\(https?:\/\/[^)\s]+\)/g, "$1")
        .replace(/https?:\/\/[^\s)"'<>]+/g, "")
        .replace(/[*_`]/g, ""),
    );
  }
  return lines.join("\n").length;
}

function normalizeImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname
      .replace(/-\d{3,4}-\d{1,3}(?=\.(?:jpe?g|png|webp|avif)$)/i, "")
      .replace(/\.\d+x\d+(?=\.\w+$)/, "")
      .replace(/_(small|medium|large|thumb\w*|capsule\w*|header\w*)(?=\.\w+$)/, "");
    return (parsed.host + path).toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}
const UNUSABLE_IMAGE_RE = /(scorecardresearch|doubleclick|googlesyndication|facebook\.com\/tr|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url)/i;
function isUsableImageUrl(url: string): boolean {
  if (UNUSABLE_IMAGE_RE.test(url)) return false;
  try {
    const parsed = new URL(url);
    return /\.(jpe?g|png|webp|avif)(\?|$)/i.test(parsed.pathname + parsed.search)
      || /(steamstatic|futurecdn|gnwcdn|wp-content|gmedia|playstation|\/is\/image\/|images?\.|cdn\.)/i.test(parsed.host + parsed.pathname);
  } catch { return false; }
}

function hostOf(url: string): string {
  try { return new URL(url).host.toLowerCase().replace(/^www\./, ""); } catch { return ""; }
}

/* 등록 출처와 www·추적 파라미터·끝 슬래시만 다른 링크는 같은 출처다.
   문자열 정확 대조만 하면 수리가 맞춰 놓은 링크도, 근거 URL 변형도
   원자료에 없는 링크로 영원히 차단된다(_draft-repair normalizeSourceUrl과 동일 규칙). */
export function normalizeSourceUrl(url: string): string {
  try {
    const u = new URL(String(url));
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !/^(utm_|fbclid$|gclid$|ref$|source$)/i.test(k))
      .sort(([a], [b]) => a.localeCompare(b));
    const query = params.length ? "?" + new URLSearchParams(params).toString() : "";
    return hostOf(url) + u.pathname.replace(/\/+$/, "") + query;
  } catch { return String(url || ""); }
}

function hasDataTable(body: string): boolean {
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes("-")) {
      const rows: string[] = [];
      for (let j = i + 1; j < lines.length && lines[j].trim().startsWith("|"); j++) rows.push(lines[j]);
      if (rows.length >= 2 && rows.some((r) => /\d/.test(r))) return true;
    }
  }
  return false;
}

export function validatePost(input: PostGateInput): { ok: boolean; violations: PostViolation[]; stats: Record<string, unknown> } {
  const violations: PostViolation[] = [];
  const body = String(input.body || "");
  const title = String(input.title || "");
  let category = String(input.category || "");
  if (!CATEGORIES.includes(category)) {
    violations.push({ code: "category", severity: "revise", message: `카테고리가 ${CATEGORIES.join("/")} 중 하나가 아닙니다: ${category}` });
    category = "게임 소식";
  }

  const chars = proseChars(body);
  const [low, high] = BODY_CHARS[category];
  if (chars < low) violations.push({ code: "body_too_short", severity: "revise", message: `${category} 본문 산문이 ${chars}자로 최소 ${low}자에 못 미칩니다.` });
  if (high !== null && chars > high) violations.push({ code: "body_too_long", severity: "revise", message: `${category} 본문 산문이 ${chars}자로 상한 ${high}자를 넘습니다.` });

  const headings = body.match(/^#{1,6}\s+.*$/gm) || [];
  if (headings.length < MIN_HEADINGS[category]) {
    violations.push({ code: "headings", severity: "revise", message: `소제목이 ${headings.length}개로 ${category} 최소 ${MIN_HEADINGS[category]}개에 못 미칩니다.` });
  }
  const sectionParts = body.split(/^#{1,6}\s+/m).slice(1);
  for (const part of sectionParts) {
    const heading = (part.split("\n")[0] || "").trim();
    if (/^(출처|원본 출처|참고 자료)$/.test(heading)) continue;
    const sectionProse = proseChars(part.split("\n").slice(1).join("\n"));
    if (sectionProse < MIN_SECTION_PROSE[category]) {
      violations.push({ code: "empty_section", severity: "revise", message: `소제목 '${heading}' 아래 산문이 ${sectionProse}자뿐입니다. 이미지·표만으로 섹션을 채우지 말고 실제 문장으로 쓰세요.` });
    }
  }
  if (category === "게임 리뷰" && !body.includes("구매 가이드 및 종합 평가")) {
    violations.push({ code: "review_section", severity: "revise", message: "리뷰에 [구매 가이드 및 종합 평가] 통합 섹션이 없습니다." });
  }
  if (!hasDataTable(body)) {
    violations.push({ code: "data_table", severity: "revise", message: "수치가 든 비교표·지표표가 없습니다. 없는 수치는 지어내지 않습니다." });
  }

  for (const phrase of FORBIDDEN_PHRASES) {
    if (body.includes(phrase) || title.includes(phrase)) {
      violations.push({ code: "forbidden_phrase", severity: "revise", message: `금지 표현이 남아 있습니다: ${phrase}` });
    }
  }
  for (const pattern of FORBIDDEN_TITLE_PATTERNS) {
    if (title.includes(pattern)) {
      violations.push({ code: "forbidden_title", severity: "revise", message: `제목 금지 틀이 남아 있습니다: ${pattern}` });
    }
  }
  for (const placeholder of PLACEHOLDERS) {
    if (body.includes(placeholder)) {
      violations.push({ code: "placeholder", severity: "block", message: `자리표시자가 남아 있습니다: ${placeholder}` });
    }
  }

  if (!input.playMemo) {
    for (const pattern of FIRST_PERSON_PATTERNS) {
      const match = body.match(pattern);
      if (match) {
        violations.push({ code: "first_person", severity: "block", message: `플레이 메모가 없는데 1인칭 체험 표현이 있습니다: ${match[0]}` });
        break;
      }
    }
  }
  const opinionCount = OPINION_MARKERS.reduce((sum, marker) => sum + body.split(marker).length - 1, 0);
  if (opinionCount > 3) {
    violations.push({ code: "opinion_markers", severity: "revise", message: `에디터 의견 표지가 ${opinionCount}회로 상한 3회를 넘습니다.` });
  }

  const images = [...body.matchAll(IMAGE_RE)].map((m) => ({ alt: m[1], url: m[2] }));
  if (images.length < MIN_IMAGES[category]) {
    violations.push({ code: "image_count", severity: "revise", message: `본문 이미지가 ${images.length}장으로 ${category} 최소 ${MIN_IMAGES[category]}장에 못 미칩니다.` });
  }
  const bodyLines = body.split("\n");
  const seen = new Set<string>();
  const hosts: Record<string, number> = {};
  for (const { alt, url } of images) {
    if (!isUsableImageUrl(url)) violations.push({ code: "image_invalid_url", severity: "block", message: `추적 픽셀·자리표시자 등 실제 이미지가 아닌 URL입니다: ${url}` });
    if (alt.trim().length < 8) violations.push({ code: "image_alt", severity: "revise", message: `이미지 alt가 비었거나 너무 짧습니다: ${url}` });
    if (AVATAR_IMAGE_RE.test(alt) || AVATAR_IMAGE_RE.test(url)) violations.push({ code: "image_avatar", severity: "block", message: `기자·작성자 프로필 사진은 본문 이미지가 아닙니다: ${alt || url}` });
    const normalized = normalizeImageUrl(url);
    if (seen.has(normalized)) violations.push({ code: "image_duplicate", severity: "block", message: `같은 이미지가 중복됩니다: ${url}` });
    seen.add(normalized);
    if (input.coverImage && normalizeImageUrl(input.coverImage) === normalized) {
      violations.push({ code: "image_cover_duplicate", severity: "block", message: "대표 이미지와 같은 이미지를 본문에 다시 썼습니다." });
    }
    hosts[hostOf(url)] = (hosts[hostOf(url)] || 0) + 1;
    if (input.allowedImageUrls && !input.allowedImageUrls.has(url)) {
      violations.push({ code: "image_not_in_candidates", severity: "block", message: `제공된 이미지 후보에 없는 URL입니다: ${url}` });
    }
    const idx = bodyLines.findIndex((line) => line.includes(url));
    const following = idx >= 0 ? bodyLines.slice(idx + 1, idx + 3).join("\n") : "";
    if (!following.includes("출처")) {
      violations.push({ code: "image_caption_source", severity: "revise", message: `이미지 바로 아래 캡션·출처 표기가 없습니다: ${url}` });
    }
  }
  if (images.length >= 4) {
    const [topHost, topCount] = Object.entries(hosts).sort((a, b) => b[1] - a[1])[0];
    if (topCount / images.length > MAX_SINGLE_HOST_SHARE) {
      violations.push({ code: "image_single_source", severity: "revise", message: `이미지 ${images.length}장 중 ${topCount}장이 한 출처(${topHost})입니다. 스팀 공식만 반복하지 않습니다.` });
    }
  }

  const imageUrls = new Set(images.map((i) => i.url));
  const links = [...body.matchAll(LINK_RE)].map((m) => m[2]).filter((url) => !imageUrls.has(url));
  if (!links.length) {
    violations.push({ code: "source_link", severity: "revise", message: "본문에 원본 출처 링크가 없습니다." });
  }
  if (input.allowedSourceUrls) {
    const allowedNormalized = new Set([...input.allowedSourceUrls].map(normalizeSourceUrl));
    for (const url of links) {
      if (!allowedNormalized.has(normalizeSourceUrl(url))) {
        violations.push({ code: "source_not_in_candidates", severity: "block", message: `원자료에 없는 출처 링크입니다: ${url}` });
      }
    }
    const allowedHosts = new Set([...input.allowedSourceUrls].map(hostOf));
    const citedHosts = new Set(links.map(hostOf));
    if (allowedHosts.size >= 2 && [...citedHosts].filter((h) => allowedHosts.has(h)).length < 2) {
      violations.push({ code: "cross_source", severity: "revise", message: "독립 출처가 둘 이상 제공됐는데 본문이 한 출처만 인용합니다." });
    }
  }

  if (!(title.length >= 35 && title.length <= 48)) {
    violations.push({ code: "title_length", severity: "revise", message: `제목이 ${title.length}자로 기준 35~48자를 벗어납니다. 개발사+게임명+핵심 발표에 수치·규모 또는 대비·인용구 훅을 결합하세요.` });
  }
  const description = String(input.description || "");
  if (!description) violations.push({ code: "description_missing", severity: "block", message: "description 프론트매터가 없습니다. 110~130자 완결 문장으로 필수 생성하세요." });
  else if (description.length > 135) violations.push({ code: "description_too_long", severity: "revise", message: `description이 ${description.length}자로 135자를 초과합니다(기준 110~130자).` });
  /* 가격 표: 할인율이 비었거나 비고가 전 행 동일하면 데이터 분석이 아니다. */
  {
    const tableLines = body.split("\n").filter((l) => l.trim().startsWith("|"));
    const header = tableLines.find((l) => /정가/.test(l) && /할인가/.test(l));
    if (header && /할인율|비고/.test(header)) {
      const rows = tableLines.filter((l) => !/정가/.test(l) && !/^[|\s:-]+$/.test(l.trim()));
      const notes = rows.map((l) => l.split("|").map((c) => c.trim()).filter(Boolean).pop() || "");
      if (rows.length >= 3 && notes.some((n) => !/\d+%/.test(n))) {
        violations.push({ code: "table_discount", severity: "revise", message: "가격 표 비고에 계산된 할인율(%)이 없습니다. 정가와 할인가로 할인율·절약액을 채우세요." });
      }
      if (rows.length >= 3 && new Set(notes).size === 1) {
        violations.push({ code: "table_note_repeat", severity: "revise", message: "가격 표 비고가 전 행 같은 문구입니다. 행마다 할인율·절약액·구간을 다르게 쓰세요." });
      }
    }
  }
  /* 출처 목록 중복 */
  {
    const sourceSection = body.split(/^#{1,6}\s+/m).find((part) => /^(출처|원본 출처|참고 자료)\s*\n/.test(part)) || "";
    const labels = [...sourceSection.matchAll(/^\s*[-*]\s+(?:\[([^\]]+)\]\([^)]+\)|(.+?))\s*$/gm)].map((m) => (m[1] || m[2] || "").trim().toLowerCase());
    if (labels.length !== new Set(labels).size) {
      violations.push({ code: "source_duplicate", severity: "revise", message: "출처 목록에 같은 매체가 중복됩니다. 링크 있는 항목만 남기세요." });
    }
  }
  /* 해외 통화 기준(10파운드 이하 등)은 한국 독자 기준 원화로 바꿔 쓴다.
     제목의 해외 통화 금액과 본문의 이하·미만 문턱 표현을 차단한다.
     표의 정확한 해외 가격 수치는 데이터라 허용한다. */
  if (/\d[\d,]*(?:\.\d+)?\s*(파운드|달러|유로|엔|위안)|[£$€¥]\s*\d/.test(title)
    || /\d[\d,]*(?:\.\d+)?\s*(파운드|달러|유로|엔|위안)\s*(이하|미만|이내)|[£$€¥]\s*\d[\d,]*(?:\.\d+)?\s*(이하|미만|이내)/.test(body)) {
    violations.push({ code: "foreign_currency", severity: "revise", message: "해외 통화 기준이 남아 있습니다. 한국 독자 기준 원화 구간으로 바꿔 쓰세요(예: 10파운드 이하 -> 2만 원 이하)." });
  }
  /* m 플래그 정규식의 $는 줄 끝에 걸려 캡처가 비므로 섹션을 줄 단위로 자른다. */
  const readerLines: string[] = [];
  let inReader = false; let hasReader = false;
  for (const rawLine of body.split("\n")) {
    const heading = rawLine.match(/^#{1,6}\s+(.*)$/);
    if (heading) { inReader = heading[1].trim() === "독자 판단"; hasReader = hasReader || inReader; continue; }
    if (inReader) readerLines.push(rawLine);
  }
  const readerProse = readerLines.map((l) => l.trim()).filter((l) => l && !l.startsWith("![") && !l.startsWith("|") && !/^\*.*\*$/.test(l));
  if (!hasReader || !readerProse.length || !readerProse[readerProse.length - 1].endsWith("?")) {
    violations.push({ code: "reader_question", severity: "revise", message: "'독자 판단' 마지막 줄에 핵심 쟁점을 짚는 구체적인 1줄 질문이 없습니다." });
  }
  if (input.tags && !(input.tags.length >= 3 && input.tags.length <= 6)) {
    violations.push({ code: "tags", severity: "revise", message: `태그가 ${input.tags.length}개로 기준 3~6개를 벗어납니다.` });
  }

  if (category === "유출 검증") {
    const rumor = input.rumor || {};
    for (const field of ["evidence_level", "verification_status", "credibility_score", "leaker_name", "claim_summary"]) {
      if (rumor[field] === undefined || rumor[field] === null || rumor[field] === "") {
        violations.push({ code: "rumor_field", severity: "block", message: `유출 검증 필수 필드가 없습니다: ${field}` });
      }
    }
    if (!["루머", "유출", "미확인"].some((word) => title.includes(word))) {
      violations.push({ code: "rumor_title", severity: "block", message: "유출 검증 제목에 루머·유출·미확인 중 하나가 없습니다." });
    }
    const score = Number(rumor.credibility_score);
    const level = String(rumor.evidence_level || "");
    if (Number.isFinite(score) && ["evidence", "reviewing", "low"].includes(level)) {
      const expected = score >= 80 ? "evidence" : score >= 45 ? "reviewing" : "low";
      if (level !== expected) {
        violations.push({ code: "rumor_score_band", severity: "revise", message: `credibility_score ${score}는 ${expected} 밴드인데 evidence_level이 ${level}입니다.` });
      }
    }
  }

  return { ok: violations.length === 0, violations, stats: { proseChars: chars, headings: headings.length, images: images.length, sourceLinks: links.length } };
}
