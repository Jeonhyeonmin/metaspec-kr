/* 기계 검증 게이트 post-rules-v2 — scripts/post_rules.py와 같은 상수·규칙.
   상수를 바꿀 때는 Python 쪽과 테스트를 함께 바꾼다.
   캡션-이미지 일치, 분석 독창성, 번역 복사 여부는 기계 판정 불가라
   여기서 통과로 간주하지 않는다(프롬프트 지시 + 사람 검수 영역). */

/* 규칙 상수는 _article-contract.js가 단일 원천이다. 게이트·수리·
   프롬프트가 각자 값을 들고 있으면 자기 모순이 반복된다. */
import { BODY_CHARS, BROKEN_QUESTION_RE, CATEGORIES, FILLER_CAPTION_RE, GENERIC_CAPTION_RE, INTERNAL_LABEL_RE, MIN_HEADINGS, MIN_SECTION_PROSE, NULLISH_TEXT_RE, isFilenameAlt } from "./_article-contract.js";
import { assessImageFitness } from "./_image-fitness.js";
/* 이미지 규칙 단일 원천: 게이트와 수리가 같은 판정을 공유한다. */
export { assessImageFitness, isMeaningfulImageCandidate, isNonSceneImage, NON_SCENE_IMAGE_RE } from "./_image-fitness.js";
export { BODY_CHARS, CATEGORIES };
export const GATE_VERSION = "post-rules-v2";
/* 이미지 장수는 강제하지 않는다. 장수 채우기가 의미 없는 이미지를
   넣었다. 맞는 이미지가 없으면 그래프만 넣거나 비운다
   (2026-12-25 지시, post_rules.py와 동일). */
const MAX_SINGLE_HOST_SHARE = 0.75;
const AVATAR_IMAGE_RE = /(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture)|기자\s*(사진|프로필)|작성자\s*(사진|프로필))/i;

export const FORBIDDEN_PHRASES = [
  "결론적으로", "종합하면", "요약하자면", "한마디로", "마무리하며", "중요한 것은",
  "주목할 만한", "눈여겨볼", "라고 할 수 있다", "의 시대", "새로운 지평",
  "게임 팬이라면", "하기 좋은 시점이다", "을 선사한다", "를 자아낸다",
  "가 돋보인다", "의 소식을 전합니다", "에 대해 알아보겠습니다",
  "한눈에 살펴보겠습니다", "압도적인", "혁신적인", "다채로운", "손쉽게",
  "몰입감을 높인다", "단단히", "다양한",
  /* 2026-12-19 007 후속작 기사(id=26)에서 확인된 상투 수식.
     근거 수치 없이 성과·전망을 부풀리는 표현이라 차단한다. */
  "전례 없는", "성공적으로 이끌", "본격적으로 예고", "한층 더 확장",
  "긴밀하게 협력", "완전히 안착", "강력한 동력",
];
const FORBIDDEN_TITLE_PATTERNS = [
  "의 실체", "보다 먼저 봐야 할", "분석 기준", "총정리", "완벽 가이드",
  "메타 분석", "스펙 분석", "에서 갈린다",
];
/* 제목 글자수를 채우려고 수리가 붙이던 상투 꼬리. 제목은 수치·대비·
   인용구 훅으로 길이를 채워야지 이런 꼬리로 채우면 AI 티가 난다. */
const TITLE_FILLER_RE = /(핵심 발표와 데이터 비교|발표 내용과 확인된 수치|핵심 내용과 독자 판단 기준|핵심 발표 내용과 확인된 데이터 비교|핵심 발표|데이터 비교)\s*$/;
/* 캡션이 장면을 말하지 않는 상투 문구. 이미지를 직접 확인한 캡션만
   통과시키고, 후보 alt를 그대로 베낀 일반 캡션은 보강으로 돌린다. */
/* 내부 시스템 표기가 본문에 새면 독자에게 그대로 노출된다.
   차단 사유 문구를 베껴 "핵심 지표 발표일인 2026년 12월 18일"을
   다섯 번 반복한 기사(id=26)가 발행됐다. */
/* 장면을 확인하지 않고 붙이는 채우기 캡션. 수리가 만들던 문구와
   AI가 지어낸 "탐색 화면·안내 화면"류가 발행 기사까지 나갔다. */
/* 소제목이 기사 내용이 아니라 작성 과정·상투 틀이면 차단한다. */
const GENERIC_HEADING_RE = /(교차 출처|추가 발언|프랜차이즈의 미래|시장의 기대와 성과|개발 공식 발표와|왜 이슈인가:)/;
/* 표 출처 셀의 모호한 표기. 매체명·공식 발표 주체가 있어야 한다. */
/* 캡션이 alt에 없는 구체 부위를 말하면 이미지를 확인하지 않고 쓴 캡션이다.
   예: alt는 방향 패드·터치패드인데 캡션에 아날로그 스틱이 보이는 경우. */
const CAPTION_PARTS = ["아날로그 스틱", "방향 패드", "터치패드", "트리거", "범퍼", "측면 패널", "디스크 슬롯", "로고", "버튼", "조명", "화면", "키보드", "마우스", "헤드셋", "본체"];
const VAGUE_TABLE_SOURCE_RE = /^(연구 조사 데이터|조사 데이터|자료|보도|언론 보도|해외 보도|공식 발표|업계 자료|통계 자료|리서치 데이터)$/;
/* description 마지막 문장이 술어로 끝나는지 본다. 글자수에 맞춰
   문장 중간을 자르면 "…애널리스트 나카다." 같은 파편이 남는다. */
const DESCRIPTION_PREDICATE_RE = /(했다|한다|이다|됐다|되었다|있다|없다|였다|겠다|는다|진다|온다|간다|된다|난다|본다|준다|받는다|넘는다|보인다|달라진다|시작된다|공개된다|예정이다|전망이다|수준이다|상태다|것이다|점이다|때문이다|중이다|셈이다|편이다|쪽이다|기준이다|이상이다|이하이다|가능하다|필요하다|어렵다|쉽다|많다|적다|높다|낮다|같다|다르다|크다|작다|빠르다|느리다|강하다|약하다|새롭다|합리적이다|타당하다|유리하다|불리하다|중요하다|분명하다|확실하다|변수다|과제다|핵심이다|쟁점이다|봤다|썼다|다뤘다|모았다|담았다|높였다|낮췄다|늘렸다|줄였다|바꿨다|지켰다|이어갔다|넘어섰다|미뤘다|앞당겼다|밝혔다|전했다|나왔다|시작됐다|공개됐다|넘었다|기록했다|이어진다|나타났다|확인됐다|알려졌다|(?:었|았|였|졌|쳤|켰|냈|렸|섰|혔|뤘)다)\.?["'”’)]?$/;

function sectionBodies(body: string): { heading: string; text: string }[] {
  const parts = body.split(/^(#{1,6}\s+.*)$/m);
  const out: { heading: string; text: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    out.push({ heading: parts[i].replace(/^#{1,6}\s+/, "").trim(), text: parts[i + 1] || "" });
  }
  return out;
}
function koreanNumberValue(raw: string): number | null {
  /* "1억 2,500만" 같은 복합 표기를 합산한다. */
  const text = String(raw || "").replace(/,/g, "");
  let total = 0; let found = false;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*(억|만|천)?/g)) {
    const mult = m[2] === "억" ? 1e8 : m[2] === "만" ? 1e4 : m[2] === "천" ? 1e3 : 1;
    total += Number(m[1]) * mult; found = true;
  }
  return found ? total : null;
}
export function bodyNumberValues(body: string): number[] {
  const values: number[] = [];
  const text = String(body || "").replace(/```[\s\S]*?```/g, "");
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?\s*(?:억|만|천)?(?:\s*\d[\d,]*(?:\.\d+)?\s*(?:만|천))?/g)) {
    const v = koreanNumberValue(m[0]);
    if (v !== null) values.push(v);
  }
  return values;
}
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

export interface PostViolation { code: string; message: string; severity: "revise" | "block" | "warn"; }
/* 단순화(2026-12-26 사용자 지시): 발행을 막는 규칙은 필수만 남긴다.
   본문 3,000자, 주제 맞는 이미지 1장 이상·캡션·출처, 지어낸
   링크·체험·표기 차단, 유출 검증 필드. 그 외 형식·문체 검사는
   경고(warn)로만 남기고 재작성·발행 차단 사유가 되지 않는다.
   규칙을 필수로 올리려면 docs/SIMPLE_EDITORIAL_SYSTEM.md에
   필수 사유를 먼저 남긴다. */
export const ESSENTIAL_GATE_CODES = new Set([
  "body_too_short", "body_too_long_brief", "unsupported_reward", "time_not_kst", "reader_question_fact", "caption_filler", "image_count", "image_off_topic", "image_non_scene",
  "image_caption_source", "image_alt", "image_invalid_url", "image_avatar",
  "image_banner", "image_duplicate", "image_cover_duplicate",
  "image_not_in_candidates", "source_not_in_candidates", "placeholder",
  "nullish_in_body", "first_person", "exclusive_claim_mismatch",
  "description_missing", "internal_label_in_body",
  "rumor_field", "rumor_title",
  "image_source_mismatch", "unsupported_data_claim", "subject_missing_in_body",
  "meta_sentence", "title_category_suffix",
  "image_subject_mismatch", "subject_not_in_source",
]);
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
  format?: string | null;
  sourceText?: string | null;
  subject?: string | null;
  imageSubjects?: Record<string, string> | null;
  sourceSubjectText?: string | null;
}

const IMAGE_RE = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/g;
const LINK_RE = /(?<!!)\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;

export function proseChars(body: string): number {
  const lines: string[] = [];
  let inSources = false;
  for (const raw of String(body || "").replace(/```[\s\S]*?```/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) { inSources = /^(출처|원본 출처|참고 자료)$/.test(line.replace(/^#+\s*/, "").trim()); continue; }
    if (inSources || line.startsWith("|")) continue;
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
/* 스포일러 경고 배너·안내 배너는 본문 장면 이미지가 아니다.
   SPOILER-WARNING-672x74.png 같은 가로 배너가 이미지 장수를
   채우는 데 쓰인 사례가 있어 URL·alt 양쪽에서 막는다.
   images.purexbox.com은 독자 기기에서 불러오지 못해 깨져 보인 사례가 있어 막는다. */
const UNUSABLE_IMAGE_RE = /(images\.purexbox\.com|scorecardresearch|doubleclick|googlesyndication|facebook\.com\/tr|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url|spoiler[-_ ]?warning|warning[-_ ]?banner|spoiler[-_ ]?banner|signup|newsletter|smart[-_]?slot|hamburger|menu[-_]?icon|[-_/]icon[-_.]|[-_/]pattern[-_.]|[-_/]sprite|social[-_]?share|share[-_]?button)/i;
const BANNER_IMAGE_RE = /(spoiler[-_ ]?warning|warning[-_ ]?banner|spoiler[-_ ]?banner|스포일러\s*경고)/i;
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
  if (input.format === "brief") {
    if (chars < 400) violations.push({ code: "body_too_short", severity: "revise", message: `단신 본문 산문이 ${chars}자로 최소 400자에 못 미칩니다. 원문 사실로 채우세요.` });
    if (chars > 700) violations.push({ code: "body_too_long_brief", severity: "revise", message: `단신 본문 산문이 ${chars}자로 700자를 넘습니다. 짧은 공지를 장문으로 부풀리지 마세요.` });
  } else {
    const [bodyLow] = BODY_CHARS[category] || [3000, null];
    if (chars < bodyLow) {
      violations.push({ code: "body_too_short", severity: "revise", message: `본문 산문이 ${chars}자로 최소 ${bodyLow.toLocaleString()}자에 못 미칩니다(제목·태그·출처 목록·SEO 메타데이터·표·캡션·소제목 제외). 반복·수식어로 채우지 말고 확인된 사실로 채우세요. 핵심 주장만 출처 있는 것만 쓰세요.` });
    }
  }
  if (/\b(GMT|UTC)\b/.test(body) && !/(KST|한국\s*시간)/.test(body)) {
    violations.push({ code: "time_not_kst", severity: "revise", message: "GMT/UTC 시각이 KST(한국 시간)와 연도로 변환되지 않았습니다." });
  }
  if (input.sourceText && /(보상|지급|획득할 수|받을 수 있|얻을 수 있)/.test(body)
    && !/(reward|receive|claim|earn|obtain|보상|지급|획득|받을 수|얻을 수)/i.test(input.sourceText)) {
    violations.push({ code: "unsupported_reward", severity: "block", message: "원문에 없는 보상·지급·획득 표현이 본문에 있습니다." });
  }

  const headings = body.match(/^#{1,6}\s+.*$/gm) || [];
  for (const part of body.split(/^#{1,6}\s+/m).slice(1)) {
    const heading = (part.split("\n")[0] || "").trim();
    if (/^(출처|원본 출처|참고 자료)$/.test(heading)) continue;
    if (proseChars(part.split("\n").slice(1).join("\n")) < MIN_SECTION_PROSE[category]) {
      violations.push({ code: "empty_section", severity: "revise", message: `소제목 '${heading}' 아래 산문이 없습니다. 이미지·표만으로 섹션을 채우지 마세요.` });
    }
  }
  /* 표는 강제하지 않는다. 비교할 수치가 없는 기사에 표를
     요구하면 출처·기준 시점 열까지 붙은 빈 표가 생긴다.
     표가 있을 때의 품질은 아래 table_bloated 등으로 검사한다. */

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

  const images = [...body.matchAll(IMAGE_RE)].map((m) => ({ alt: m[1], url: m[2], evidence: m[3] || "" }));
  /* 이미지 0장은 결함이다(id=55: 0장인 채 검수 대기에 올라가
     운영자가 이유를 알 수 없었다). 의미 없는 이미지를 채우라는
     뜻이 아니라, 맞는 이미지·그래프를 찾거나 못 찾은 사유가
     게이트에 남아야 한다는 뜻이다. 차트 이미지는 이미지로 센다. */
  /* 화면은 본문 첫 장을 대표로 올리고 본문 복사본을 지우므로
     본문 1장이면 화면에서 본문 이미지가 0장이 된다. 최소 2장. */
  const minBodyImages = input.format === "brief" ? 1 : 2;
  if (images.length < minBodyImages && !body.includes("/api/chart?")) {
    violations.push({ code: "image_count", severity: "revise", message: `본문 이미지가 ${images.length}장입니다. 대표로 빠지는 첫 장을 빼고도 남도록 본문과 직접 맞는 이미지를 ${minBodyImages}장 이상 넣으세요(짧은 공지 단신은 1장). 맞는 이미지를 찾지 못했다면 그 사유가 수리 로그에 남아야 합니다.` });
  }
  const bodyLines = body.split("\n");
  const seen = new Set<string>();
  const hosts: Record<string, number> = {};
  for (const { alt, url } of images) {
    if (!isUsableImageUrl(url)) violations.push({ code: "image_invalid_url", severity: "block", message: `추적 픽셀·자리표시자 등 실제 이미지가 아닌 URL입니다: ${url}` });
    if (alt.trim().length < 8 || isFilenameAlt(alt, url)) violations.push({ code: "image_alt", severity: "revise", message: `이미지 alt가 비었거나 파일명 형태입니다: ${alt || url}. 실제 장면 설명으로 바꾸세요.` });
    if (AVATAR_IMAGE_RE.test(alt) || AVATAR_IMAGE_RE.test(url)) violations.push({ code: "image_avatar", severity: "block", message: `기자·작성자 프로필 사진은 본문 이미지가 아닙니다: ${alt || url}` });
    if (BANNER_IMAGE_RE.test(alt) || BANNER_IMAGE_RE.test(url)) violations.push({ code: "image_banner", severity: "block", message: `스포일러 경고 배너는 본문 장면 이미지가 아닙니다: ${alt || url}. 실제 장면 이미지로 교체하세요.` });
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
  /* 이미지 적절성: 본문 주제 토큰이 alt·캡션·주소에 전혀 없는
     이미지는 주제와 어긋난 것으로 본다. 수리 단계가 검색 이미지
     삽입이나 그래프 이미지 제작으로 교체한다. */
  if (images.length > 6) {
    violations.push({ code: "image_count_max", severity: "revise", message: `본문 이미지가 ${images.length}장으로 상한 6장을 넘습니다. 주제와 가장 맞는 6장만 남기세요.` });
  }
  for (const img of assessImageFitness({ title, body }).unfit) {
    if (img.reasons.includes("non_scene_image")) {
      violations.push({ code: "image_non_scene", severity: "revise", message: `로고·아이콘·아바타는 본문 장면 이미지가 아닙니다: ${img.alt || img.url}. 실제 장면 이미지나 그래프로 교체하세요.` });
    }
    if (img.reasons.includes("off_topic")) {
      violations.push({ code: "image_off_topic", severity: "revise", message: `이미지가 본문 주제와 맞지 않습니다: ${img.alt || img.url}. 본문을 분석해 맞는 이미지를 검색해 넣거나 실제 수치 그래프 이미지를 만들어 넣으세요.` });
    }
  }
  if (images.length >= 4) {
    const [topHost, topCount] = Object.entries(hosts).sort((a, b) => b[1] - a[1])[0];
    if (topCount / images.length > MAX_SINGLE_HOST_SHARE) {
      violations.push({ code: "image_single_source", severity: "revise", message: `이미지 ${images.length}장 중 ${topCount}장이 한 출처(${topHost})입니다. 다른 출처로 채우지 말고 같은 출처 surplus 이미지를 걷어내세요.` });
    }
  }

  const imageUrls = new Set(images.map((i) => i.url));
  const links = [...body.matchAll(LINK_RE)].map((m) => m[2]).filter((url) => !imageUrls.has(url));
  if (input.allowedSourceUrls) {
    const allowedNormalized = new Set([...input.allowedSourceUrls].map(normalizeSourceUrl));
    for (const url of links) {
      if (!allowedNormalized.has(normalizeSourceUrl(url))) {
        violations.push({ code: "source_not_in_candidates", severity: "block", message: `원자료에 없는 출처 링크입니다: ${url}` });
      }
    }
  }

  const description = String(input.description || "");
  if (!description) violations.push({ code: "description_missing", severity: "block", message: "description이 없습니다. 검색 결과에 보일 완결 문장으로 쓰세요." });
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

  /* 독자·단독 표기는 메타스펙이 직접 집계한 데이터에서 주제가
     나온 경우에만 허용한다. 다른 매체 보도를 인용하면서 단독·독자·
     독립 기사라고 쓰거나, 자체 집계 근거 없이 표기만 붙이면 막는다. */
  {
    const claimText = title + "\n" + description + "\n" + body;
    const exclusiveClaim = /(\[단독\]|메타스펙\s*(단독|독자)|단독\s*(보도|기사|취재)|독자\s*(보도|기사|취재|데이터)|독립\s*분석)/.test(claimText)
      && !/(독자|단독|독립)\s*(기사|보도)?\s*(가|는|이)?\s*아니/.test(claimText);
    const citesMedia = /(보도에 따르면|인용해|인용한|매체 보도|(IGN|Eurogamer|유로게이머|Polygon|폴리곤|GameSpot|게임스팟|PC Gamer|GamesRadar|인벤|디스이즈게임)[^\n]{0,24}(보도|인용|전했|밝혔))/.test(body);
    const ownAggregation = /메타스펙(이|은|에서)[^\n]{0,40}(직접\s*)?(집계|측정|조사|수집)/.test(body);
    if (exclusiveClaim && (citesMedia || !ownAggregation)) {
      violations.push({ code: "exclusive_claim_mismatch", severity: "revise", message: "독자·단독 표기는 다른 매체 보도를 인용하지 않고 메타스펙이 직접 집계한 데이터에서 주제가 나온 경우에만 쓸 수 있습니다. 인용 기반 기사면 표기를 지우고 인용 매체나 발표 주체를 밝히세요." });
    }
  }

  /* ---- 내용 검사: 형식만 맞는 AI 글을 막는다 ---- */
  if (/(을|를|에|에서|으로|와|과|의|위해|통해|대해|관해|인해|따라|하며|하고|이며|이고|지만|는데|면서|거나|든지|놓고|두고)$/.test(title.trim().replace(/[,·\s]+$/, ""))) {
    violations.push({ code: "title_incomplete", severity: "revise", message: "제목이 조사·연결어미에서 끊긴 형태입니다. 완결된 문장으로 제목을 다시 쓰세요." });
  }
  if (TITLE_FILLER_RE.test(title.trim())) {
    violations.push({ code: "title_filler", severity: "revise", message: "제목이 '핵심 발표와 데이터 비교' 같은 상투 꼬리로 끝나 글자수를 채운 형태입니다. 수치·규모 또는 대비·인용구 훅으로 제목을 다시 쓰세요." });
  }
  if (description) {
    const sentences = description.split(/(?<=[.!?。])\s+/).map((x) => x.trim()).filter(Boolean);
    const last = sentences[sentences.length - 1] || "";
    if (!/[.!?。]["'”’)]?$/.test(description.trim()) || !DESCRIPTION_PREDICATE_RE.test(last)) {
      violations.push({ code: "description_incomplete", severity: "revise", message: "description 마지막 문장이 잘린 형태입니다. 완결 문장으로 다시 쓰세요." });
    }
  }
  {
    const sections = sectionBodies(body);
    const sourceIdx = sections.findIndex((x) => /^(출처|원본 출처|참고 자료)$/.test(x.heading));
    /* 부제가 붙은 "데이터로 본 차이: ..."도 데이터 섹션이다. 정확
       일치만 보면 표·차트 위치 검사가 통째로 건너뛰어진다. */
    const dataSection = sections.find((x) => /^데이터로 본 차이(?:\s*[:：\-–—(].*)?$/.test(x.heading));
    /* 주요 섹션이 ###로 내려가면 목차(##만 수집)에서 사라지고
       위계가 깨진다. 핵심 사실·데이터로 본 차이 같은 본문 섹션은
       ##여야 한다. */
    for (const m of body.matchAll(/^(#{3,6})\s+(.*)$/gm)) {
      if (/^(핵심 사실|왜 이슈인가|데이터로 본 차이|독자 판단|출처|남은 확인 사항)/.test(m[2].trim())) {
        violations.push({ code: "heading_level", severity: "revise", message: `주요 섹션 '${m[2].trim()}'이 ###로 내려가 있습니다. 본문 섹션 소제목은 ##로 쓰세요.` });
        break;
      }
    }
    const readerSection = sections.find((x) => /^독자\s*판단(?:\s*[:：\-–—(].*)?$/.test(x.heading));
    const chartAt = body.indexOf("```chart");
    const sourceHeadingAt = body.search(/^#{1,6}\s+(출처|원본 출처|참고 자료)\s*$/m);
    if (chartAt >= 0 && sourceHeadingAt >= 0 && chartAt > sourceHeadingAt) {
      violations.push({ code: "chart_after_sources", severity: "revise", message: "차트가 출처 섹션 뒤에 떨어져 있습니다. 표 바로 아래, 데이터로 본 차이 섹션 안에 넣으세요." });
    }
    if (dataSection && readerSection && !/^\|/m.test(dataSection.text) && /^\|/m.test(readerSection.text)) {
      violations.push({ code: "table_misplaced", severity: "revise", message: "수치 표가 데이터로 본 차이가 아니라 독자 판단에 들어가 있습니다. 표와 차트는 데이터로 본 차이에 두고 독자 판단은 판단 문장과 질문만 남기세요." });
    }
    if (dataSection && hasDataTable(body) && !/^\|/m.test(dataSection.text) && !/```chart/.test(dataSection.text)) {
      violations.push({ code: "data_section_empty", severity: "revise", message: "데이터로 본 차이 섹션에 표도 차트도 없습니다. 매체 시각 차이만 나열하지 말고 수치 표를 이 섹션에 넣으세요." });
    }
    /* 독자 질문은 독자 판단 마지막 줄 하나만. 남은 확인 사항 등
       다른 섹션에 또 질문이 있으면 같은 쟁점을 두 번 묻는 글이다. */
    const questionLines = (readerSection?.text || "").split("\n").map((l) => l.trim().replace(/？/g, "?").replace(/(\*\*|__|\*|_|`|“|”|"|')+$/, "")).filter((l) => l.endsWith("?") && l.length >= 10 && !l.startsWith("|") && !l.startsWith("!["));
    if (questionLines.length > 1) {
      violations.push({ code: "duplicate_question", severity: "revise", message: `독자 질문이 ${questionLines.length}개입니다. 독자 판단 마지막 줄 질문 하나만 남기고 나머지는 판단 문장으로 바꾸세요.` });
    }
    /* 주어·보어가 빠진 질문("이유가 라고 생각하십니까?")은 개방형
       변환이 무엇만 걷어내 만든 문장이라 형식 검사를 통과했다
       (아크 레이더스 id=43). 완성된 질문으로 다시 쓰게 막는다. */
    for (const q of questionLines) {
      if (BROKEN_QUESTION_RE.test(q)) {
        violations.push({ code: "question_incomplete", severity: "revise", message: `독자 질문 문장이 완성되지 않았습니다: ${q}. 주어와 보어를 채워 예/아니오로 답할 수 있는 질문으로 다시 쓰세요.` });
        break;
      }
    }
    /* 이미지 몰림: 산문 없이 이미지 블록만 연속되거나 본문 끝
       섹션 뒤에 전부 몰리면 장식이다. 섹션마다 분산한다. */
    const blocks = body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    let run = 0; let maxRun = 0;
    for (const b of blocks) {
      if (/^!\[/.test(b)) { run++; maxRun = Math.max(maxRun, run); } else if (!/^\*.*이미지 출처/.test(b)) run = 0;
    }
    if (maxRun >= 3) {
      violations.push({ code: "image_cluster", severity: "revise", message: `이미지가 산문 없이 ${maxRun}장 연속으로 몰려 있습니다. 각 섹션 산문 뒤에 나눠 배치하세요.` });
    }
    for (const { alt, url } of images) {
      const idx = bodyLines.findIndex((line) => line.includes(url));
      const captionLine = idx >= 0 ? (bodyLines.slice(idx + 1, idx + 3).find((l) => l.includes("이미지 출처")) || "") : "";
      const captionText = captionLine.replace(/^\*/, "").split(/\.\s*이미지 출처/)[0].trim();
      const captionScene = captionText.split(".")[0] || ""; const unseenPart = captionScene ? CAPTION_PARTS.find((part) => captionScene.includes(part) && !alt.includes(part)) : "";
      if (unseenPart) {
        violations.push({ code: "caption_alt_mismatch", severity: "revise", message: `캡션이 alt에 없는 '${unseenPart}'을 말합니다. 이미지를 직접 확인해 alt와 캡션을 실제 장면으로 맞추세요.` });
      }
      /* 캡션 출처가 assetsio.gnwcdn.com·kotaku.com 같은 도메인
         그대로면 매체 표기가 아니다. CDN 호스트가 아니라 보도
         매체명으로 적어야 한다. */
      const credit = captionLine.match(/이미지 출처:\s*([^\s*]+)/)?.[1] || "";
      if (/\.(com|net|org|co\.kr|io)$/i.test(credit)) {
        violations.push({ code: "caption_source_domain", severity: "revise", message: `이미지 출처가 도메인 그대로입니다: ${credit}. CDN 호스트가 아니라 보도 매체명으로 적으세요.` });
      }
      if (GENERIC_CAPTION_RE.test(alt.trim()) || (captionText && GENERIC_CAPTION_RE.test(captionText))) {
        violations.push({ code: "caption_generic", severity: "revise", message: `이미지 캡션이 장면을 말하지 않는 상투 문구입니다: ${captionText || alt}. 이미지를 직접 확인한 대상·장면으로 다시 쓰세요.` });
      }
      if (FILLER_CAPTION_RE.test(captionText) || (captionLine.match(/이미지 출처/g) || []).length > 1) {
        violations.push({ code: "caption_filler", severity: "revise", message: `캡션에 장면과 무관한 채우기 문구나 중복 출처가 있습니다: ${captionLine.trim()}. 실제 장면 설명과 출처 한 번만 남기세요.` });
      }
    }
    /* 고아 캡션: 이미지 없이 홀로 남은 캡션 줄. 중복 이미지 제거에서
       이미지만 지워지고 캡션이 남아 발행됐다(밸브 기사). 이미지 줄
       바로 아래(빈 줄 1개 허용)가 아닌 캡션 줄은 차단한다. */
    bodyLines.forEach((line, i) => {
      /* 출처만 있는 캡션("*이미지 출처: 조선비즈*")도 캡션이다.
         예전 정규식은 장면 문구가 앞에 있어야 걸려서, 출처만 있는
         중복 캡션 두 줄이 게이트를 통과해 발행됐다(id=43). */
      if (!/^\*[^*]*이미지 출처:.*\*$/.test(line.trim())) return;
      let p = i - 1;
      while (p >= 0 && !bodyLines[p].trim()) p--;
      const prev = p >= 0 ? bodyLines[p].trim() : "";
      if (/^\*[^*]*이미지 출처:/.test(prev)) {
        violations.push({ code: "caption_source_duplicate", severity: "revise", message: `같은 이미지에 캡션·출처 줄이 두 개입니다: ${prev} / ${line.trim()}. 실제 출처 하나로 합치세요.` });
        return;
      }
      if (!prev.includes("![")) violations.push({ code: "orphan_caption", severity: "revise", message: `이미지 없이 캡션만 홀로 남아 있습니다: ${line.trim()}. 붙을 이미지가 없으면 캡션 줄을 지우세요.` });
    });
    /* 제목 복사 캡션: 기사 제목을 그대로 옮긴 캡션은 장면 설명이 아니다. */
    {
      const titleKey = title.toLowerCase().replace(/[^0-9a-z가-힣]+/g, "");
      for (const { url } of images) {
        const idx = bodyLines.findIndex((line) => line.includes(url));
        const line = idx >= 0 ? (bodyLines.slice(idx + 1, idx + 3).find((l) => l.includes("이미지 출처")) || "") : "";
        const scene = line.replace(/^\*/, "").split(/\.\s*이미지 출처/)[0].trim();
        if (scene && scene.toLowerCase().replace(/[^0-9a-z가-힣]+/g, "") === titleKey) {
          violations.push({ code: "caption_title_copy", severity: "revise", message: "이미지 캡션이 기사 제목을 그대로 복사한 형태입니다. 실제 장면을 설명하거나 출처 표기만 남기세요." });
          break;
        }
      }
    }
    const captionTexts = images.map(({ url }) => {
      const idx = bodyLines.findIndex((line) => line.includes(url));
      const line = idx >= 0 ? (bodyLines.slice(idx + 1, idx + 3).find((l) => l.includes("이미지 출처")) || "") : "";
      return line.replace(/^\*/, "").split(/\.\s*이미지 출처/)[0].trim();
    }).filter(Boolean);
    if (captionTexts.length >= 2 && new Set(captionTexts).size < captionTexts.length) {
      violations.push({ code: "caption_duplicate", severity: "revise", message: "같은 캡션이 여러 이미지에 반복됩니다. 이미지마다 실제 장면으로 다르게 쓰세요." });
    }
    /* 표 출처 셀 모호 표기 */
    for (const line of body.split("\n")) {
      if (!line.trim().startsWith("|")) continue;
      const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
      if (cells.some((c) => VAGUE_TABLE_SOURCE_RE.test(c))) {
        violations.push({ code: "table_source_vague", severity: "revise", message: "표 출처가 '연구 조사 데이터'처럼 모호합니다. 매체명이나 발표 주체와 기준 시점을 적으세요." });
        break;
      }
    }
    /* 연도·날짜 막대 차트와 항목 2개짜리 차트는 비교 정보가
       없다. 방송 연도 2026 대 개봉 연도 2027 차트가 발행된
       적이 있다. 차트는 같은 단위 수치가 3개 이상 비교될 때만
       쓰고, 아니면 표·산문으로 전한다. */
    for (const m of body.matchAll(/```chart\s*\n([\s\S]*?)```/g)) {
      let chart: any = null;
      try { chart = JSON.parse(m[1].trim()); } catch { chart = null; }
      if (!chart || !Array.isArray(chart.items)) continue;
      const values = chart.items.map((i: any) => Number(i?.value));
      const yearChart = values.length > 0 && values.every((v: number) => Number.isInteger(v) && v >= 1900 && v <= 2100)
        && chart.items.every((i: any) => /(연도|년|일정|개봉|방송|출시)/.test(String(i?.label || "")));
      if (chart.items.length < 3 || yearChart || /^(년|연도|날짜)$/.test(String(chart.unit || ""))) {
        violations.push({ code: "chart_useless", severity: "revise", message: "차트가 연도·날짜를 막대로 그리거나 항목이 2개뿐이라 비교 정보가 없습니다. 차트를 지우고 표·산문으로 전하거나, 같은 단위 수치 3개 이상이 비교될 때만 차트를 쓰세요." });
        break;
      }
    }
    /* 열이 5개 이상인데 수치 셀이 절반도 안 되는 표는 모바일에서
       글자가 한 자씩 끊긴다. 출처·기준 시점·비고 열을 걷어내
       핵심 열만 남기거나 산문으로 풀어야 한다. */
    {
      const tableLines = body.split("\n").filter((l) => l.trim().startsWith("|"));
      const blocks: string[][] = [];
      let current: string[] = [];
      for (const line of body.split("\n")) {
        if (line.trim().startsWith("|")) current.push(line);
        else if (current.length) { blocks.push(current); current = []; }
      }
      if (current.length) blocks.push(current);
      void tableLines;
      for (const block of blocks) {
        const rows = block.filter((l) => !/^\|?[\s:|-]+\|?$/.test(l.trim()))
          .map((l) => l.split("|").map((c) => c.trim()).filter((c, idx, arr) => !(idx === 0 && c === "") && !(idx === arr.length - 1 && c === "")));
        if (rows.length < 2) continue;
        const cols = Math.max(...rows.map((r) => r.length));
        const cells = rows.slice(1).flat();
        const numeric = cells.filter((c) => /\d/.test(c)).length;
        if (cols >= 5 && cells.length && numeric / cells.length < 0.5) {
          violations.push({ code: "table_bloated", severity: "revise", message: `표가 ${cols}열인데 수치 셀이 절반도 안 돼 모바일에서 글자가 끊깁니다. 출처·기준 시점·비고 열을 걷어내 핵심 열만 남기거나 산문으로 푸세요.` });
          break;
        }
      }
    }
    /* 차트 수치가 본문 표·산문 수치와 맞는지 본다. 단위가 백만이면
       125는 1억 2,500만과 같아야 한다. */
    for (const m of body.matchAll(/```chart\s*\n([\s\S]*?)```/g)) {
      let chart: any = null;
      try { chart = JSON.parse(m[1].trim()); } catch { chart = null; }
      if (!chart || !Array.isArray(chart.items)) continue;
      /* 수리가 붙이던 "표 수치 비교" 제목과 "본문 표의 수치 그대로
         표시" 출처는 독자에게 아무 정보도 주지 않는 상투 문구다. */
      if (/^(표 수치 비교|수치 비교|데이터 비교|표 비교)$/.test(String(chart.title || "").trim())
        || /본문 표의 수치 그대로/.test(String(chart.source || ""))) {
        violations.push({ code: "chart_generic", severity: "revise", message: "차트 제목·출처가 '표 수치 비교' 같은 상투 문구입니다. 비교 대상과 수치 출처(조사 기관·기준 시점)를 제목과 출처에 적으세요." });
      }
      const unitText = String(chart.unit || chart.title || "");
      const scale = /백만/.test(unitText) ? 1e6 : /억/.test(unitText) ? 1e8 : /만/.test(unitText) ? 1e4 : 1;
      const bodyNumbers = bodyNumberValues(body);
      for (const item of chart.items) {
        const value = Number(item?.value);
        if (!Number.isFinite(value)) continue;
        const scaled = value * scale;
        const found = bodyNumbers.some((n) => Math.abs(n - scaled) <= Math.max(1, scaled * 0.01) || n === value);
        if (!found) {
          violations.push({ code: "chart_value_mismatch", severity: "revise", message: `차트 수치 ${item?.label || ""} ${value}가 본문 표·산문 수치와 맞지 않습니다. 표 수치 그대로 차트를 다시 만드세요.` });
        }
        /* 표·본문이 '1억 대 돌파'·'1억 2,500만 명 이상'이면 차트도
           display에 돌파·이상을 붙여야 확정값처럼 보이지 않는다. */
        const labelCore = String(item?.label || "").replace(/\s+/g, "");
        /* 한정어는 수치 바로 뒤에 붙은 경우만 인정한다. 같은 줄의
           무관한 '이상'(예: 절반 이상 할인)을 잡으면 오탐이다. */
        const qualifierLine = body.split("\n").find((l) => l.replace(/\s+/g, "").includes(labelCore) && !l.includes("```"));
        const qualifier = (typeof value === "number"
          ? body.match(new RegExp(`${value}\\s*(?:%|대|명|개|종|달러|원)?\\s*(돌파|이상|초과|미만|이하)`))?.[1]
          : undefined) || qualifierLine?.match(/(?:대|명|개)\s*(돌파|이상|초과|미만|이하)/)?.[1];
        const displayText = String(item?.display || item?.qualifier || "");
        if (qualifier && !displayText.includes(qualifier)) {
          violations.push({ code: "chart_qualifier", severity: "revise", message: `차트 ${item?.label || ""} 수치에 '${qualifier}' 한정어가 빠져 확정값처럼 보입니다. display에 "${value} ${qualifier}"처럼 붙이세요.` });
        }
      }
    }
    /* 섹션 간 문장 반복: 같은 문장이 두 섹션에 나오면 동어반복이다. */
    const seenSentences = new Map<string, string>();
    let repeated = "";
    for (const section of sections) {
      if (/^(출처|원본 출처|참고 자료)$/.test(section.heading)) continue;
      const prose = section.text.replace(/```[\s\S]*?```/g, "").split("\n")
        .filter((l) => { const t = l.trim(); return t && !t.startsWith("|") && !t.startsWith("![") && !t.includes("이미지 출처"); }).join(" ");
      for (const rawSentence of prose.split(/(?<=[.!?。])\s+/)) {
        const sentence = rawSentence.trim().replace(/\s+/g, " ");
        if (sentence.length < 30) continue;
        const prev = seenSentences.get(sentence);
        if (prev && prev !== section.heading) { repeated = sentence; break; }
        seenSentences.set(sentence, section.heading);
      }
      if (repeated) break;
    }
    if (repeated) {
      violations.push({ code: "section_repetition", severity: "revise", message: "같은 문장이 여러 섹션에 반복됩니다. 섹션마다 새 정보나 논점만 남기세요." });
    }
    /* 내부 표기·빈 값 노출: 차단 사유나 데이터 기능 이름을 본문에
       옮기거나, 비어 있는 값을 None 같은 문자열로 채우면 그대로
       발행된다(id=26). 제목·설명·본문 어디에도 있으면 차단한다. */
    const internalHit = `${title}\n${description}\n${body}`.match(INTERNAL_LABEL_RE);
    if (internalHit) {
      violations.push({ code: "internal_label_in_body", severity: "revise", message: `내부 시스템 표기 '${internalHit[1]}'가 기사에 들어 있습니다. 차단 사유 문구를 본문에 옮기지 말고 사건을 설명하는 문장으로 다시 쓰세요.` });
    }
    const nullishHit = `${title}\n${description}\n${body}`.match(NULLISH_TEXT_RE);
    if (nullishHit) {
      violations.push({ code: "nullish_in_body", severity: "block", message: `빈 값 표기 '${nullishHit[1]}'가 기사에 노출됩니다. 확인되지 않은 값은 필드 자체를 비우고 본문에서도 빼세요.` });
    }
    /* 같은 날짜 반복: 발표일을 지표로 올리면 섹션마다 같은 날짜를
       다시 쓰게 된다(id=26에서 5회). 같은 날짜가 3회 이상이면
       한 번만 쓰고 나머지는 사건 서술로 바꾸게 한다. */
    const dateCounts = new Map<string, number>();
    /* URL 경로 속 날짜는 읽는 반복이 아니므로 빼고 센다. 안 그러면
       이미지·출처 링크 날짜만으로 차단이 남고 수리로도 못 푼다. */
    for (const m of body.replace(/https?:\/\/[^\s)]+/g, "").matchAll(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일|(\d{4})-(\d{1,2})-(\d{1,2})/g)) {
      const key = `${m[1] || m[4]}-${Number(m[2] || m[5])}-${Number(m[3] || m[6])}`;
      dateCounts.set(key, (dateCounts.get(key) || 0) + 1);
    }
    for (const [key, count] of dateCounts) {
      if (count >= 3) {
        violations.push({ code: "date_repeat", severity: "revise", message: `같은 날짜(${key})가 본문에 ${count}회 반복됩니다. 날짜는 처음 한 번만 쓰고 나머지는 사건 서술로 바꾸세요.` });
        break;
      }
    }
    /* 빈 표: 한 열이 전부 미확인 값이면 비교표가 아니다(id=26
       후속작 열 네 칸 전부 "확인되지 않았다"). 확인된 수치와
       기준을 보여주는 표로 바꾸거나 열을 지우게 한다. */
    {
      const tableBlocks: string[][] = [];
      let current: string[] = [];
      for (const line of body.split("\n")) {
        if (line.trim().startsWith("|")) current.push(line);
        else if (current.length) { tableBlocks.push(current); current = []; }
      }
      if (current.length) tableBlocks.push(current);
      for (const block of tableBlocks) {
        const rows = block
          .filter((l) => !/^\|?[\s:|-]+\|?$/.test(l.trim()))
          .map((l) => l.split("|").map((c) => c.trim()).filter(Boolean));
        if (rows.length < 4) continue;
        const width = Math.max(...rows.map((r) => r.length));
        for (let col = 1; col < width; col++) {
          const cells = rows.slice(1).map((r) => r[col] || "");
          if (cells.length >= 3 && cells.every((c) => /^(확인되지 않았다|미공개|미정|알 수 없다|해당 없음|없다|-)$/.test(c))) {
            violations.push({ code: "table_unknown_column", severity: "revise", message: `표의 '${rows[0][col] || col + 1 + "번째"}' 열이 전부 미확인 값입니다. 확인된 수치와 기준을 보여주는 표로 바꾸거나, 미공개 항목은 산문에서 한 번만 밝히세요.` });
            break;
          }
        }
      }
    }
    /* 상투 소제목: 작성 과정 이름이나 막연한 전망 틀이 소제목이면
       기사 내용이 아니라 AI 구조가 드러난다(id=26). */
    for (const section of sections) {
      if (GENERIC_HEADING_RE.test(section.heading)) {
        violations.push({ code: "generic_heading", severity: "revise", message: `소제목 '${section.heading}'이 상투 틀입니다. 그 섹션에서 확인된 사실이나 수치를 소제목으로 쓰세요.` });
        break;
      }
    }
    /* 제목 날짜 꼬리: 발표 날짜를 제목 끝에 붙여 길이를 채우면
       수치 훅이 아니라 일정 나열이 된다(id=26). */
    if (/\d{4}년\s*\d{1,2}월\s*\d{1,2}일/.test(title)) {
      violations.push({ code: "title_date", severity: "revise", message: "제목에 전체 날짜가 들어 있습니다. 날짜는 본문에 쓰고 제목은 수치·규모 또는 대비 훅으로 채우세요." });
    }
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


  /* 2027-01-02 결함 재발 방지 게이트 (post_rules.py와 동일) */
  if (/[:：\-–—]\s*(게임\s*소식|게임소식|게임\s*리뷰|게임리뷰|트렌드|유출\s*검증|뉴스|기사)\s*$/.test(title.trim())) {
    violations.push({ code: "title_category_suffix", severity: "block", message: "제목 끝에 카테고리 접미사가 붙어 있습니다. 카테고리는 메타데이터로 두고 제목에서 지우세요." });
  }
  const metaHit = body.match(/((첫|두|세|네|다섯|여섯)\s*번째\s*)?소제목(으로|은|에서는|에서)?\s*(살펴볼|다룰|소개할|살펴보|다루)|이번 기사에서는[^.]{0,80}(살펴봅니다|살펴보겠습니다|분석합니다|다룹니다|소개합니다)|본 기사에서는[^.]{0,80}(살펴봅니다|분석합니다|다룹니다)/);
  if (metaHit) violations.push({ code: "meta_sentence", severity: "block", message: `작성 과정을 말하는 메타 문장이 있습니다: ${metaHit[0]}. 소제목 안내 없이 내용 문장으로 바꾸세요.` });
  for (const sentence of body.split(/(?<=[.!?。])\s+/)) {
    if (/(메타스펙[^.]{0,30}(데이터\s*분석|집계|분석\s*결과)|데이터\s*분석\s*결과|집계\s*결과|잔존율|리텐션|유저\s*이탈률)/.test(sentence) && !/\d/.test(sentence)) {
      violations.push({ code: "unsupported_data_claim", severity: "block", message: `근거 수치 없는 데이터 주장이 있습니다: ${sentence.trim().slice(0, 120)}. 실제 집계 수치와 기준을 넣거나 문장을 지우세요.` });
      break;
    }
  }
  {
    const generic = new Set(["steam","스팀","valve","밸브","epic games","에픽게임즈","gog","nintendo","닌텐도","playstation","플레이스테이션","xbox","엑스박스"]);
    const cands: string[] = [];
    if (input.subject?.trim()) cands.push(input.subject.trim());
    for (const m of title.matchAll(/\(([A-Za-z][A-Za-z0-9 :\-']{2,})\)/g)) cands.push(m[1].trim());
    for (const m of title.matchAll(/['‘’"]([^'‘’"]{2,40})['‘’"]/g)) cands.push(m[1].trim());
    const normSubject = (x: string) => x.replace(/\([^)]*\)/g, "").replace(/[\s&'’‘"“”]/g, "").toLowerCase();
    const bodyNorm = body.replace(/[\s&'’‘"“”()]/g, "").toLowerCase();
    for (const cand of [...new Set(cands.map((c) => c.toLowerCase()))]) {
      if (generic.has(cand)) violations.push({ code: "subject_missing_in_body", severity: "block", message: `핵심 대상이 플랫폼명(${cand})뿐입니다. 실제 게임·작품명을 제목과 본문에 명시하세요.` });
      else if (!bodyNorm.includes(normSubject(cand))) violations.push({ code: "subject_missing_in_body", severity: "block", message: `제목이 가리키는 핵심 대상 '${cand}'이 본문에 등장하지 않습니다.` });
    }
    const sourceNames: [string[], string[]][] = [
      [["steamstatic","steampowered"],["steam","스팀"]], [["gog-statics","gog.com"],["gog"]],
      [["nintendo"],["닌텐도","nintendo"]], [["epicgames","unrealengine"],["에픽","epic"]],
      [["playstation"],["플레이스테이션","playstation"]], [["xbox","microsoft"],["엑스박스","xbox","마이크로소프트"]],
      [["gamerant"],["gamerant","게임랜트"]], [["gamespot"],["gamespot","게임스팟"]],
      [["ign.com","ignimgs"],["ign"]], [["youtube","ytimg"],["유튜브","youtube"]],
    ];
    for (const { url } of images) {
      const idx = bodyLines.findIndex((line) => line.includes(url));
      const following = idx >= 0 ? bodyLines.slice(idx + 1, idx + 3).join("\n") : "";
      if (!following.includes("이미지 출처:")) continue;
      const credit = following.split("이미지 출처:").pop()!.toLowerCase();
      const host = hostOf(url);
      const matched = sourceNames.find(([keys]) => keys.some((k) => host.includes(k)));
      const mismatch = matched
        ? !matched[1].some((n) => credit.includes(n))
        : sourceNames.some(([keys, names]) => names.some((n) => credit.includes(n)) && !keys.some((k) => host.includes(k)));
      if (mismatch) violations.push({ code: "image_source_mismatch", severity: "block", message: `이미지 출처 표기가 실제 출처와 다릅니다: ${url} / 표기 ${credit.trim().slice(0, 60)}. 실제 출처명으로 고치거나 이미지를 교체하세요.` });
    }
  }

  {
    // 대상 고정(post_rules.py와 동일): 고정 대상이 후보 원자료에
    // 없거나 이미지 대상이 기사 대상과 다르면 차단한다.
    const generic = new Set(["steam","스팀","valve","밸브","epic games","에픽게임즈","gog","nintendo","닌텐도","playstation","플레이스테이션","xbox","엑스박스"]);
    const edition = new Set(["deluxe","edition","ultimate","complete","gold","goty","definitive","enhanced","bundle","pack"]);
    const tokens = (x: string) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
    const titleMatches = (a: string, b: string) => {
      const q = tokens(a), n = tokens(b);
      if (!q.length || !n.length || generic.has(q.join(" ")) || generic.has(n.join(" "))) return false;
      if (q.join(" ") === n.join(" ")) return true;
      if (n.slice(0, q.length).join(" ") === q.join(" ") && n.slice(q.length).every((t) => edition.has(t))) return true;
      if (q.slice(0, n.length).join(" ") === n.join(" ") && q.slice(n.length).every((t) => edition.has(t))) return true;
      return false;
    };
    const fixed = String(input.subject || "").trim();
    if (fixed && input.sourceSubjectText) {
      const norm = (x: string) => String(x || "").replace(/[\s&'’‘"“”()\-]/g, "").toLowerCase();
      const qt = tokens(fixed).filter((t) => t.length > 1);
      const nt = new Set(tokens(input.sourceSubjectText));
      const inSource = norm(fixed) && norm(input.sourceSubjectText).includes(norm(fixed))
        || (qt.length > 0 && qt.filter((t) => nt.has(t)).length / qt.length >= 0.8);
      if (generic.has(fixed.toLowerCase()) || !inSource) {
        violations.push({ code: "subject_not_in_source", severity: "block", message: `고정 대상 '${fixed}'이 후보 원자료 제목·설명에 없습니다. 서로 다른 대상이 한 후보로 합쳐졌을 수 있어 발행을 막습니다.` });
      }
    }
    if (fixed && input.imageSubjects) {
      for (const { url } of images) {
        const imgSubject = String(input.imageSubjects[url] || "").trim();
        if (imgSubject && !titleMatches(fixed, imgSubject)) {
          violations.push({ code: "image_subject_mismatch", severity: "block", message: `이미지 대상 '${imgSubject}'이 기사 대상 '${fixed}'과 다릅니다: ${url}.` });
        }
      }
      const coverSubject = input.coverImage ? String(input.imageSubjects[input.coverImage] || "").trim() : "";
      if (coverSubject && input.coverImage && !titleMatches(fixed, coverSubject)) {
        violations.push({ code: "image_subject_mismatch", severity: "block", message: `대표 이미지 대상 '${coverSubject}'이 기사 대상 '${fixed}'과 다릅니다: ${input.coverImage}.` });
      }
    }
  }
  for (const v of violations) if (!ESSENTIAL_GATE_CODES.has(v.code)) v.severity = "warn";
  return { ok: !violations.some((v) => v.severity !== "warn"), violations, stats: { proseChars: chars, headings: headings.length, images: images.length, sourceLinks: links.length } };
}
