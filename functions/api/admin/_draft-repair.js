/* Deterministic draft basics repair.
   AI가 분류·태그·소제목·표·이미지·출처 같은 기본을 빠뜨려도
   품질 게이트에서 기본기로 빠꾸 먹는 일이 없게, 저장 전에 기계적으로
   채울 수 있는 것만 채운다. 없는 사실·수치는 만들지 않는다:
   표는 입력 metrics에 있는 수치로만, 이미지는 후보 URL로만,
   출처 링크는 제공된 source_urls로만 채운다. */
import { localizeForeignCurrency } from "./_localize.js";
import { BROKEN_QUESTION_RE, GENERIC_CAPTION_RE, creditNameFor, humanizeFilenameAlt, isDomainCredit, isFilenameAlt } from "./_article-contract.js";
import { isMeaningfulImageCandidate, isNonSceneImage } from "./_image-fitness.js";
import { isKoreanText, koreanCaption } from "./_caption-ko.js";
import { isOpinionQuestion } from "./_checklist.js";
import { applyQualityGate, assignImagesToSections, filterImageCandidates, insertTrailerEmbed, normalizeArticleStructure, normalizedCandidateKey, pickHeroImage } from "./_image-pipeline.js";
/* alt는 한국어, 원본 영어 제목은 마크다운 title 속성에 증거로 보존한다. */
const evidenceTitle = (evidence) => {
  const clean = String(evidence || "").replace(/["\[\]]/g, "").trim().slice(0, 160);
  return clean && !/[가-힣]/.test(clean) && !GENERIC_CAPTION_RE.test(clean) ? ` "${clean}"` : "";
};

export const DRAFT_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];
/* 이미지 장수는 강제하지 않는다. 3~6장 채우기가 의미 없는
   이미지를 넣었다(2026-12-25 지시). 본문 내용과 직접 맞는
   이미지만 최대 4장까지, 맞는 게 없으면 그래프만 넣거나 비운다. */
const MIN_HEADINGS = { "게임 리뷰": 5, "게임 소식": 2, "트렌드": 3, "유출 검증": 2 };
const DEFAULT_HEADINGS = ["핵심 사실", "왜 이슈인가", "데이터로 본 차이", "독자 판단", "남은 확인 사항"];

export function hostOf(url) { try { return new URL(url).host.toLowerCase(); } catch { return ""; } }
/* 캡션 출처는 CDN 호스트·도메인이 아니라 보도 매체명으로 적는다.
   재료 단계가 페이지 호스트(eurogamer.net)를 출처로 넘기면 여기서
   매체명으로 바꾸고, 모르는 도메인은 그대로 둬 게이트가 막게 한다. */
/* 매체명 매핑은 계약 모듈이 단일 원천이다. 모르는 CDN 도메인은
   fallback(등록 출처 매체명)으로 대체하고, 그래도 없으면 빈 값을
   돌려 도메인이 캡션에 남지 않게 한다. 예전에는 모르는 도메인을
   그대로 반환해 게이트가 막고 수리가 같은 도메인을 다시 썼다. */
export function creditName(source, url, fallback = "") {
  return creditNameFor(source, url, fallback);
}
/* 추적 픽셀·자리표시자·확장자 없는 수집 엔드포인트는 본문 이미지가 아니다.
   scorecardresearch 픽셀과 SPONSORED_IMAGE_URL 같은 템플릿 잔재가
   이미지 장수를 채우는 데 쓰여 깨진 이미지로 발행됐다.
   images.purexbox.com은 독자 기기에서 불러오지 못해 깨져 보인 사례가 있어 막는다. */
const UNUSABLE_IMAGE_RE = /(images\.purexbox\.com|scorecardresearch|doubleclick|googlesyndication|facebook\.com\/tr|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url|spoiler[-_ ]?warning|warning[-_ ]?banner|spoiler[-_ ]?banner|signup|newsletter|smart[-_]?slot|hamburger|menu[-_]?icon|[-_/]icon[-_.]|[-_/]pattern[-_.]|[-_/]sprite|social[-_]?share|share[-_]?button|\.svg(\?|$)|\.gif(\?|$))/i;
export function isUsableImageUrl(url) {
  const u = String(url || "");
  if (!/^https?:\/\//.test(u) || UNUSABLE_IMAGE_RE.test(u)) return false;
  try {
    const parsed = new URL(u);
    if (/(^|\.)(scorecardresearch|doubleclick)\.com$/i.test(parsed.host)) return false;
    if (/\.(avif|webp)(\?|$)/i.test(parsed.pathname + parsed.search)) return false;
    return /\.(jpe?g|png)(\?|$)/i.test(parsed.pathname + parsed.search);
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

/* 출처 페이지 전체를 긁으면 추천 기사 썸네일·뉴스레터 가입 그림·
   메뉴 아이콘이 후보에 섞이고, 장수 강제가 그걸 본문에 넣었다
   (Valve 기사에 GTA 6·PS5 사진, 젤다 기사에 GTA 6 이미지).
   og:image와 주제 단어가 alt·URL에 걸리는 본문 이미지만 후보로 둔다. */
const TOPIC_STOPWORDS = new Set(["the", "and", "with", "from", "this", "that", "will", "has", "have", "its", "for", "are", "was", "were", "after", "before", "over", "into", "about", "says", "said", "new", "game", "games", "video", "first", "more", "than", "then", "when", "what", "how", "why", "who", "all", "not", "but", "you", "your"]);
function topicTokens(text) {
  return [...new Set((String(text || "").toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [])
    .filter((t) => !TOPIC_STOPWORDS.has(t)))];
}
/* HTML img 크롤링은 제거했다. 이미지 후보는 Steam API와 공식
   허용 목록 경로에서만 만든다. 옛 호출이 남아 있어도 후보를
   만들지 않게 빈 배열을 돌려준다. */
export function extractImages() {
  return [];
}

export function extractText(html, limit = 6000) {
  let text = String(html || "");
  // 본문 영역 우선: article/main이 있으면 그 안만 쓴다. 내비게이션·
  // 헤더·푸터·사이드바 텍스트가 재료 길이를 채우는 것을 막는다.
  const main = text.match(/<article[\s\S]*?<\/article>/i) || text.match(/<main[\s\S]*?<\/main>/i);
  if (main) text = main[0];
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ").trim().slice(0, limit);
}

/* 한 출처 75% 상한을 지키며 필요한 장수만큼 고른다. */
export function selectImages(candidates, needed) {
  const { kept } = filterImageCandidates((candidates || []).filter((c) => c?.url && !isAvatarImage(c) && !isNonSceneImage(c)));
  const pool = kept.filter((c) => !c.heroFallbackOnly);
  const picked = [];
  const usedScenes = new Map();
  // 장면 종류를 round-robin으로 돌려 전투 화면만 몰리지 않게 한다.
  const sorted = [...pool].sort((a, b) =>
    ((b.suitability?.article || b.quality_score || 0) - (a.suitability?.article || a.quality_score || 0)));
  while (picked.length < needed && sorted.length) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    sorted.forEach((cand, idx) => {
      const sceneCount = usedScenes.get(cand.scene_type || "unknown") || 0;
      const score = (cand.suitability?.article || cand.quality_score || 0) - sceneCount * 4 - idx * 0.01;
      if (score > bestScore) { bestScore = score; bestIdx = idx; }
    });
    const [cand] = sorted.splice(bestIdx, 1);
    picked.push(cand);
    usedScenes.set(cand.scene_type || "unknown", (usedScenes.get(cand.scene_type || "unknown") || 0) + 1);
  }
  return picked;
}

/* 본문 이미지 상한. 목표 장수가 아니다. 맞는 이미지가 이보다
   적으면 적은 대로 둔다. */
export const MAX_BODY_IMAGES = 6;
export function targetBodyImageCount() {
  return MAX_BODY_IMAGES;
}

function imageBlock(img, title) {
  /* 후보 alt가 없으면 장면을 지어내지 않는다. 제목을 임시 alt로만
     두고 캡션은 게이트(caption_generic·caption_duplicate)가 막아
     작성·편집 AI가 실제 장면 캡션을 쓰게 한다. */
  const rawAlt = img.alt && img.alt.length >= 8 && !isFilenameAlt(img.alt, img.url) ? img.alt : (humanizeFilenameAlt(img.alt, img.url) || title);
  /* 캡션에 없는 맥락을 지어내지 않는다. 예전에는 alt와 다르게
     만들려고 "기사에서 다룬 발표와 함께 공개된 자료다"를 붙였고
     그 상투 문구가 발행 기사까지 나갔다. alt 장면 설명과 출처만 둔다. */
  const credit = creditName(img.source, img.url);
  /* 캡션은 영어 alt를 그대로 쓰지 않고 한국어 한 줄로 만든다(id=55). */
  const caption = img.caption_ko || koreanCaption(img.caption || rawAlt, { title });
  const seq = String(rawAlt).match(/(\d+)\s*$/);
  const alt = (img.alt_ko || ((isKoreanText(rawAlt) ? rawAlt : caption) + (seq && !caption.endsWith(seq[1]) ? ` ${seq[1]}` : ""))).slice(0, 120);
  return `![${alt}](${img.url}${evidenceTitle(rawAlt)})${credit ? `\n*${[caption, `이미지 출처: ${credit}`].filter(Boolean).join(". ")}*` : ""}`;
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
export const TITLE_INCOMPLETE_RE = /(을|를|에|에서|으로|와|과|의|위해|통해|대해|관해|인해|따라|하며|하고|이며|이고|지만|는데|면서|거나|든지|놓고|두고)$/;
export function isIncompleteTitle(title) {
  return TITLE_INCOMPLETE_RE.test(String(title || "").trim().replace(/[,·\s]+$/, ""));
}
function fitTitle(title, ctx) {
  /* 해외 통화 문턱(10파운드 이하 등)은 한국 독자 기준 원화로 바꾼다. */
  let t = localizeForeignCurrency(cleanForbidden(title)).trim().replace(/\s+/g, " ");
  /* 이미 끊긴 제목은 후보 원제목이 그 제목으로 시작하면 원제목으로
     복원한다(id=48: 48자 절단으로 "…이유를"에서 끊겼다). */
  const candidateTitle = localizeForeignCurrency(cleanForbidden(ctx?.candidateTitle || "")).trim().replace(/\s+/g, " ");
  if (isIncompleteTitle(t) && candidateTitle.startsWith(t) && !isIncompleteTitle(candidateTitle)) t = candidateTitle;
  /* 제목을 문장 중간에서 자르지 않는다. 예전 48자 상한이
     "…피한 이유를 설명하다"(52자)를 "…이유를"로 끊었다.
     게이트 허용 범위(80자) 안에서는 완결된 제목을 그대로 두고,
     넘을 때만 완결된 경계에서 자른다. */
  if (t.length > 80) {
    const cut = t.slice(0, 80);
    const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf(","));
    const shortened = (boundary >= 35 ? cut.slice(0, boundary) : cut).trim().replace(/[,·\s]+$/, "");
    if (!isIncompleteTitle(shortened)) t = shortened;
  }
  /* 글자수를 상투 꼬리로 채우지 않는다. 짧으면 게이트 title_length가
     막고 작성·편집 AI가 수치·대비·인용구 훅으로 다시 쓴다.
     이미 붙은 상투 꼬리는 떼어낸다. */
  t = t.replace(/\s*(핵심 발표와 데이터 비교|발표 내용과 확인된 수치|핵심 내용과 독자 판단 기준|핵심 발표 내용과 확인된 데이터 비교)\s*$/, "").trim();
  return t;
}
const SUMMARY_PREDICATE_RE = /(했다|한다|이다|됐다|되었다|있다|없다|였다|겠다|는다|진다|온다|간다|된다|난다|본다|준다|받는다|넘는다|보인다|달라진다|시작된다|공개된다|예정이다|전망이다|수준이다|상태다|것이다|점이다|때문이다|중이다|셈이다|편이다|쪽이다|기준이다|이상이다|이하이다|가능하다|필요하다|어렵다|쉽다|많다|적다|높다|낮다|같다|다르다|크다|작다|빠르다|느리다|강하다|약하다|새롭다|합리적이다|타당하다|유리하다|불리하다|중요하다|분명하다|확실하다|변수다|과제다|핵심이다|쟁점이다|봤다|썼다|다뤘다|모았다|담았다|높였다|낮췄다|늘렸다|줄였다|바꿨다|지켰다|이어갔다|넘어섰다|미뤘다|앞당겼다|밝혔다|전했다|나왔다|시작됐다|공개됐다|넘었다|기록했다|이어진다|나타났다|확인됐다|알려졌다)\.?["'”’)]?$/;
function completeSentences(text) {
  /* 마침표만으로 완결이 아니다. 술어로 끝나지 않는 파편 문장은
     요약에서 버린다("…애널리스트 나카다." 같은 잘린 문장). */
  return String(text || "").replace(/\s+/g, " ").trim()
    .split(/(?<=[.!?。])\s+/).map((x) => x.trim())
    .filter((x) => /[.!?。]["'”’)]?$/.test(x) && SUMMARY_PREDICATE_RE.test(x));
}
function fitSummary(summary, body, title) {
  /* 문장 중간을 잘라 글자수를 맞추지 않는다. 완결 문장만 모아
     110~130자에 넣고, 모자라면 짧은 채로 두어 게이트가 막고
     작성·편집 AI가 완결 문장으로 다시 쓰게 한다. */
  let sentences = completeSentences(localizeForeignCurrency(cleanForbidden(summary)));
  let text = sentences.join(" ");
  if (text.length < 110) {
    const first = String(body || "").split(/\n\s*\n/).map((x) => x.trim())
      .filter((x) => x.length >= 40 && !x.startsWith("#") && !x.startsWith("|") && !x.startsWith("!["))[0] || "";
    const extra = completeSentences(cleanForbidden(first).replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/[*_`#]/g, ""));
    for (const sentence of extra) {
      if (text.length >= 110) break;
      if (sentences.includes(sentence)) continue;
      if ((text + " " + sentence).trim().length <= 130) { sentences.push(sentence); text = sentences.join(" "); }
    }
  }
  while (text.length > 130 && sentences.length > 1) { sentences.pop(); text = sentences.join(" "); }
  if (text && SUMMARY_PREDICATE_RE.test(text)) return text;
  /* 제목을 그대로 요약으로 쓰면 술어 없는 파편이 description이 된다.
     본문의 완결 문장을 쓰고, 없으면 완결 문장으로 만든다. */
  const bodySentences = completeSentences(cleanForbidden(String(body || "")).replace(/\[[^\]]*\]\([^)]*\)/g, "").replace(/[*_`#>]/g, ""));
  const pick = bodySentences.find((s) => s.length >= 80 && s.length <= 130) || bodySentences[0];
  if (pick) return pick;
  const cleanTitle = String(title || "").trim().replace(/[.。]+$/, "");
  return cleanTitle ? cleanTitle + " 소식을 정리했다." : "게임 소식을 정리했다.";
}
function proseLength(body) {
  return String(body || "").replace(/```[\s\S]*?```/g, "").split("\n").filter((line) => {
    const t = line.trim();
    return t && !t.startsWith("#") && !t.startsWith("|") && !/^!\[/.test(t) && !t.includes("이미지 출처") && !t.startsWith("출처:");
  }).join("\n").length;
}
const BODY_MAX = { "게임 소식": 5000, "트렌드": 5000, "게임 리뷰": 5000, "유출 검증": 5000 };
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
/* 주요 섹션 이름. 게이트(_post-rules heading_level)와 같은 접두
   기준을 쓴다. "데이터로 본 차이와 영화 프로젝트 주요 지표 비교"처럼
   부제가 붙어도 데이터 섹션이다. 정확 일치만 보면 수리가 섹션을
   못 찾아 표 재배치·소제목 승격이 통째로 건너뛰어진다(id=27). */
export const MAJOR_SECTION_RE = /^(핵심 사실|왜 이슈인가|데이터로 본 차이|독자 판단|출처|남은 확인 사항)/;
export const DATA_SECTION_RE = /^데이터로 본 차이(?:\s*[:：\-–—(].*)?$|^데이터로 본 차이와\s+.*$/;
export const READER_SECTION_RE = /^독자\s*판단(?:\s*[:：\-–—(].*)?$/;

/* 주요 섹션이 ###로 내려가면 게이트가 heading_level로 막는데
   예전 수리에는 레벨을 올리는 정규화가 없어 게이트를 다시 눌러도
   차단이 그대로 남았다(id=27). 제목 글자는 그대로 두고 레벨만
   ##로 맞춘다. 코드 블록 안의 # 줄은 건드리지 않는다. */
export function normalizeMajorHeadings(body) {
  const seen = new Map();
  let inFence = false;
  return String(body || "").split("\n").map((line) => {
    if (/^```/.test(line.trim())) { inFence = !inFence; return line; }
    if (inFence) return line;
    const m = line.match(/^(#{1,6})\s+(.*)$/);
    if (!m || m[1] === "##" || !MAJOR_SECTION_RE.test(m[2].trim())) return line;
    return "## " + m[2].trim();
  }).join("\n");
}

/* 캡션 상투 문구와 중복 출처를 걷어낸다. 예전 수리는 alt와 같은
   캡션을 피하려고 "기사에서 다룬 발표와 함께 공개된 자료다"를
   붙였고, AI 캡션에 이미 출처가 있는데도 도메인 출처를 또 붙여
   "이미지 출처: GamesRadar+. … 이미지 출처: cdn…futurecdn.net"이
   됐다. 장면을 지어내지 않고 채우기 문장과 두 번째 출처만 지운다. */
const CAPTION_FILLER_RE = /\s*기사에서 다룬 발표와 함께 공개된 자료다\.?/g;
/* 이미지 메타데이터 정규화 — 수정 요청 반복 차단의 핵심 수리.
   id=31·32에서 게이트는 35/35인데 파일명 alt, CDN 도메인 출처,
   중복 캡션이 별도 차단으로 남아 판정이 뒤집혔고, AI가 본문을
   다시 써도 저장·수리 경로가 같은 메타데이터를 그대로 다시 써서
   풀리지 않았다. alt·캡션·출처는 AI 재작성이 아니라 여기서
   결정적으로 맞춘다:
   - 파일명 alt·짧은 alt·캡션과 무관한 alt는 캡션 장면으로 교체
   - 이미지 아래 중복 캡션 줄은 하나로 합치고 도메인 출처 버전 제거
   - 도메인 출처는 매체명으로, 모르면 등록 출처 매체명(fallback)으로
   - 캡션 장면이 파일명이면 alt와 같은 기준으로 교체 */
const normCaptionKey = (v) => String(v || "").toLowerCase().replace(/[^0-9a-z가-힣]+/g, "");
export function normalizeImageMetadata(body, ctx = {}) {
  const text = String(body || "");
  const candidateByUrl = new Map((ctx.imageCandidates || []).map((c) => [c?.url, c]));
  const fallback = ctx.fallbackCredit
    || Object.values(ctx.sourceNames || {}).find((v) => v && !isDomainCredit(v))
    || (text.match(/이미지 출처:\s*([^\s*.]+(?: [^\s*.]+)?)/g) || [])
      .map((m) => m.replace(/^이미지 출처:\s*/, "").trim())
      .find((v) => v && !isDomainCredit(v))
    || "";
  const lines = text.split("\n");
  const out = [];
  let currentHeading = "";
  const usedCaptions = new Set();
  for (let i = 0; i < lines.length; i++) {
    const headingMatch = lines[i].match(/^#{1,6}\s+(.*)$/);
    if (headingMatch) currentHeading = headingMatch[1].trim();
    const m = lines[i].match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)\s*$/);
    if (!m) {
      /* 이미지 없이 홀로 남은 캡션 줄(고아 캡션)은 지운다. 중복 이미지
         제거에서 이미지만 지워지고 캡션이 남아 발행된 사례(밸브 기사)가
         있었다. 이미지 바로 아래 캡션은 아래 이미지 분기가 수집하므로,
         여기로 오는 캡션 줄은 붙을 이미지가 없는 것이다. */
      if (/^\*[^*]*이미지 출처:.*\*$/.test(lines[i].trim())) continue;
      let line = lines[i];
      if (line.includes("이미지 출처")) {
        line = line.replace(CAPTION_FILLER_RE, "");
        const first = line.indexOf("이미지 출처");
        const second = line.indexOf("이미지 출처", first + 1);
        if (second >= 0) line = line.slice(0, second).replace(/[\s.]+$/, "") + (line.trimEnd().endsWith("*") ? ".*" : ".");
        line = line.replace(/이미지 출처:\s*([A-Za-z0-9.-]+\.(?:com|net|org|co\.kr|io))/g,
          (mm, domain) => `이미지 출처: ${creditName(domain, "", fallback) || "공식 자료"}`);
      }
      out.push(line); continue;
    }
    const [, rawAlt, url, rawEvidence] = m;
    /* 이미지 바로 아래(빈 줄 허용) 캡션 줄들을 전부 모은다. */
    const captions = [];
    let j = i + 1;
    while (j < lines.length) {
      const t = lines[j].trim();
      if (!t) {
        /* 빈 줄 뒤에 캡션이 또 있으면 같은 이미지의 중복 캡션이다.
           빈 줄에서 수집을 끊으면 두 번째 출처 줄이 그대로 남아
           "공식 자료"와 "조선비즈"가 두 줄로 발행됐다(id=43). */
        let k = j + 1;
        while (k < lines.length && !lines[k].trim()) k++;
        const next = (lines[k] || "").trim();
        if (captions.length && /^\*[^*]*이미지 출처:.*\*$/.test(next)) { j = k; continue; }
        if (!captions.length) { j++; continue; }
        break;
      }
      if (/^\*[^*].*\*$/.test(t) && (t.includes("이미지 출처") || captions.length)) { captions.push(t); j++; continue; }
      break;
    }
    const scenes = [];
    let credit = "";
    for (const cap of captions) {
      const inner = cap.replace(/^\*+|\*+$/g, "").replace(CAPTION_FILLER_RE, "").trim();
      const creditMatch = inner.match(/이미지 출처:\s*([^.*]+(?:\.[a-z]{2,})?)/i);
      const scene = inner.split(/\.?\s*이미지 출처:/)[0].replace(/[.\s]+$/, "").trim();
      if (scene && !scenes.includes(scene)) scenes.push(scene);
      const name = creditName(creditMatch?.[1]?.trim() || "", url, fallback);
      /* 중복 캡션을 합칠 때는 "공식 자료" 같은 일반 표기보다 실제
         매체명을 남긴다. 먼저 나온 일반 표기가 실제 출처를 덮으면
         캡션 출처가 틀린 표기로 발행된다(id=43). */
      if (name && (!credit || (/^(공식 자료|공식|자료)$/.test(credit) && !/^(공식 자료|공식|자료)$/.test(name)))) credit = name;
    }
    if (!credit) credit = creditName(candidateByUrl.get(url)?.source || "", url, fallback);
    /* 기사 제목을 그대로 복사한 캡션은 장면 설명이 아니다. 제목과 같은
       장면 문구는 버리고 출처 표기만 남긴다(장면을 지어내지 않는다). */
    const titleKey = normCaptionKey(ctx.title);
    let scene = scenes.find((x) => !isFilenameAlt(x, url) && x.length >= 8 && normCaptionKey(x) !== titleKey) || "";
    let alt = String(rawAlt || "").trim();
    const altTokens = alt.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [];
    const sceneLower = scene.toLowerCase();
    const unrelatedAlt = altTokens.length >= 2 && scene
      && !altTokens.some((t) => sceneLower.includes(t) || url.toLowerCase().includes(t));
    if (isFilenameAlt(alt, url) || alt.length < 8 || unrelatedAlt) {
      alt = scene || humanizeFilenameAlt(alt, url) || String(ctx.title || "").trim() || alt;
    }
    /* 캡션 줄이 있었는데 장면이 버려진 경우(제목 복사 등)는 alt로
       장면을 되살리지 않는다. 되살리면 재수리마다 캡션이 달라져
       멱등성이 깨진다. 캡션이 아예 없을 때만 alt를 장면으로 쓴다. */
    if (!scene && !captions.length && normCaptionKey(alt) !== titleKey) scene = alt;
    /* 영어 캡션은 한국어로 바꾼다. 기존 초안(id=55)도 게이트
       재실행 수리에서 한국어 캡션이 된다. 같은 캡션이 반복되면
       섹션 맥락을 붙여 구분한다. */
    if (scene) {
      scene = koreanCaption(scene, { title: ctx.title, topic: ctx.topic, heading: currentHeading });
      if (usedCaptions.has(scene) && currentHeading) {
        const withHeading = koreanCaption("", { title: ctx.title, topic: ctx.topic, heading: currentHeading });
        if (withHeading !== scene) scene = withHeading;
      }
      usedCaptions.add(scene);
    }
    /* alt도 한국어로 바꾼다. 원본 영어 제목은 title 속성에
       증거로 남겨 주제 판정이 alt 한국어화 때문에 적합한
       이미지를 탈락시키지 않게 한다(id=55 과잉 제거). */
    const evidence = rawEvidence || (!isKoreanText(alt) ? alt : "") || candidateByUrl.get(url)?.alt || "";
    if (!isKoreanText(alt)) alt = scene || koreanCaption(alt, { title: ctx.title, topic: ctx.topic, heading: currentHeading });
    out.push(`![${alt}](${url}${evidenceTitle(evidence)})`);
    if (scene || credit) out.push(`*${[scene, credit ? `이미지 출처: ${credit}` : ""].filter(Boolean).join(". ")}*`);
    i = j - 1;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
export function repairCaptionAltSame(body, ctx = {}) {
  return normalizeImageMetadata(body, ctx);
}

/* 같은 날짜가 본문에 3회 이상 반복되면 게이트(date_repeat)가
   막는데 수리에는 날짜 중복을 푸는 경로가 없어, 새 규칙이 생긴
   뒤 기존 초안(id=27, 같은 날짜 5회)은 게이트를 다시 눌러도
   차단이 그대로 남았다. 첫 등장은 남기고 이후 산문 등장만
   "같은 날"로 바꿔 사건 서술로 읽히게 한다. 게이트가 표·제목·
   캡션 날짜까지 세므로 전체 등장 횟수 기준으로 줄인다. */
export function dedupeRepeatedDates(body) {
  const dateRe = /(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일|(\d{4})-(\d{1,2})-(\d{1,2})/g;
  const keyOf = (m) => `${m[1] || m[4]}-${Number(m[2] || m[5])}-${Number(m[3] || m[6])}`;
  const lines = String(body || "").split("\n");
  /* URL 속 날짜(예: 이미지·출처 링크 경로의 2026-12-18)는 독자가
     읽는 반복이 아니고 바꾸면 링크가 깨진다. 예전에는 게이트가
     URL 날짜까지 세고 수리는 이미지 줄을 통째로 건너뛰어, 보이는
     날짜를 2회로 줄여도 URL 날짜가 뒤에 붙으면 3회가 돼 차단이
     남았다(id=27 재발). 게이트(_post-rules·post_rules)도 URL을
     빼고 세도록 맞췄고, 수리도 URL 밖 날짜만 센다. 이미지 줄의
     alt·캡션 날짜는 보이는 텍스트라 수리 대상이다. */
  const urlSpans = (line) => [...line.matchAll(/https?:\/\/[^\s)]+/g)]
    .map((m) => [m.index, m.index + m[0].length]);
  const inUrl = (spans, index) => spans.some(([a, b]) => index >= a && index < b);
  const totals = new Map();
  for (const line of lines) {
    const spans = urlSpans(line);
    for (const m of line.matchAll(dateRe)) {
      if (inUrl(spans, m.index)) continue;
      totals.set(keyOf(m), (totals.get(keyOf(m)) || 0) + 1);
    }
  }
  if (![...totals.values()].some((n) => n >= 3)) return body;
  /* 게이트는 표·제목·캡션·차트 속 날짜까지 전부 센다. 산문만
     줄이면 표 2회 + 제목 1회만으로 다시 3회가 돼 차단이 남았다.
     전체 등장 횟수가 2회를 넘지 않게, 산문 첫 등장과 표·제목 등
     비산문 첫 등장만 남기고 나머지는 전부 "같은 날"로 바꾼다. */
  const isProse = (t) => !(t.startsWith("|") || t.startsWith("#")
    || t.includes("![") || t.includes("이미지 출처")
    || t.startsWith("- [") || t.startsWith("```"));
  const kept = new Map(); // key -> {prose, other, total}
  const stateOf = (key) => {
    if (!kept.has(key)) kept.set(key, { prose: 0, other: 0, total: 0 });
    return kept.get(key);
  };
  return lines.map((line) => {
    const spans = urlSpans(line);
    const prose = isProse(line.trim());
    return line.replace(dateRe, (whole, ...args) => {
      const offset = args[args.length - 2];
      if (inUrl(spans, offset)) return whole;
      const key = keyOf([whole, ...args.slice(0, 6)]);
      if ((totals.get(key) || 0) < 3) return whole;
      const st = stateOf(key);
      const slot = prose ? "prose" : "other";
      if (st.total < 2 && st[slot] < 1) {
        st[slot]++; st.total++;
        return whole;
      }
      return "같은 날";
    });
  }).join("\n");
}

function sectionRange(body, headingRe) {
  const lines = String(body).split("\n");
  let start = -1; let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
    if (m && headingRe.test(m[2].trim())) { start = i; level = m[1].length; break; }
  }
  if (start < 0) return null;
  /* 섹션은 같은 레벨 이하의 다음 소제목에서 끝난다. ### 하위
     소제목에서 자르면 그 아래 표·질문이 섹션 밖으로 밀려난다. */
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+/);
    if (m && m[1].length <= level) { end = i; break; }
  }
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
      /* 연도(2026·2027)는 비교 수치가 아니다. 연도 막대 차트는
         길이가 같아 아무 정보도 주지 않는다(젤다 영화 기사). */
      if (!m[2] && Number(m[1]) >= 1900 && Number(m[1]) <= 2100) continue;
      const qualifier = String(cells[1]).match(/(돌파|이상|초과|미만|이하)/)?.[1] || ""; rows.push({ label: cells[0].slice(0, 40), value: Number(m[1]), unit: (m[2] || "").replace(/\s+/g, " ").trim(), qualifier, note: String(cells[cells.length - 1] || "").slice(0, 60) });
    }
    if (rows.length < 3) continue;
    const units = [...new Set(rows.map((r) => r.unit))];
    if (units.length !== 1) return { rows, unit: null, lastRow, chartable: false };
    return { rows, unit: units[0], lastRow, chartable: true };
  }
  return null;
}
/* 연도·날짜를 막대로 그린 차트와 항목이 2개뿐인 차트는 비교
   정보가 없다. AI가 만든 차트라도 여기서 걷어낸다. 표와 산문이
   같은 정보를 이미 전한다. */
export function isUselessChart(chart) {
  const items = Array.isArray(chart?.items) ? chart.items : [];
  if (items.length < 3) return true;
  const values = items.map((i) => Number(i?.value));
  if (values.some((v) => !Number.isFinite(v))) return true;
  const unit = String(chart?.unit || "");
  if (/^(년|연도|날짜)$/.test(unit)) return true;
  if (values.every((v) => Number.isInteger(v) && v >= 1900 && v <= 2100)
    && items.every((i) => /(연도|년|일정|개봉|방송|출시)/.test(String(i?.label || "")))) return true;
  if (new Set(values).size === 1) return true;
  return false;
}
export function stripUselessCharts(body) {
  return String(body || "").replace(/```chart\s*\n([\s\S]*?)```\n?/g, (whole, raw) => {
    let chart; try { chart = JSON.parse(raw.trim()); } catch { return whole; }
    return isUselessChart(chart) ? "" : whole;
  }).replace(/\n{3,}/g, "\n\n");
}
export function ensureChartBlock(body, ctx = {}) {
  let out = stripUselessCharts(body);
  if (/```chart/.test(out)) {
    /* 기존 차트라도 표의 돌파·이상 한정어를 display에 붙여
       확정값처럼 보이지 않게 한다. */
    return out.replace(/```chart\s*\n([\s\S]*?)```/g, (whole, raw) => {
      let chart; try { chart = JSON.parse(raw.trim()); } catch { return whole; }
      if (!Array.isArray(chart?.items)) return whole;
      let changed = false;
      for (const item of chart.items) {
        const core = String(item?.label || "").replace(/\s+/g, "");
        const line = out.split("\n").find((l) => core && l.replace(/\s+/g, "").includes(core) && /(돌파|이상|초과|미만|이하)/.test(l) && !l.includes("```"));
        const qualifier = line?.match(/(돌파|이상|초과|미만|이하)/)?.[1];
        if (qualifier && !String(item.display || "").includes(qualifier)) {
          item.display = `${item.value} ${qualifier}`; changed = true;
        }
      }
      return changed ? "```chart\n" + JSON.stringify(chart) + "\n```" : whole;
    });
  }
  const price = priceTableRows(out);
  if (price && price.rows.length >= 3) {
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
  if (!found?.chartable) {
    /* 표가 차트로 안 되면 재료 지표(metrics) 중 같은 단위 수치로
       그래프를 만든다. 이제부터 발행되는 모든 글에 실제 데이터
       그래프 이미지가 기본으로 들어가게 하기 위해서다. 수치가
       모자라면 만들지 않는다(가짜 수치 금지). */
    const parsed = (ctx.metrics || []).map((m) => {
      const mm = String(m?.value || "").replace(/,/g, "").match(/(-?\d+(?:\.\d+)?)\s*(억\s*대|만\s*대|억\s*명|만\s*명|%|달러|원|fps|GB|TB|시간|개|건|명|대|위|점)?/i);
      return mm && m?.label ? { label: String(m.label).slice(0, 40), value: Number(mm[1]), unit: (mm[2] || "").replace(/\s+/g, " ").trim(), note: String(m.note || "").slice(0, 60) } : null;
    }).filter(Boolean);
    const byUnit = new Map();
    for (const r of parsed) { if (!byUnit.has(r.unit)) byUnit.set(r.unit, []); byUnit.get(r.unit).push(r); }
    const group = [...byUnit.entries()].filter(([, rows]) => rows.length >= 3 && new Set(rows.map((r) => r.value)).size > 1)
      .sort((a, b) => b[1].length - a[1].length)[0];
    if (!group) return out;
    const [unit, rows] = group;
    const sorted = [...rows].sort((a, b) => b.value - a.value).slice(0, 8);
    const chart = {
      type: "bar", title: sorted.slice(0, 2).map((r) => r.label).join("와 ") + (unit ? ` (단위: ${unit})` : ""),
      ...(unit ? { unit } : {}),
      items: sorted.map((r, idx) => ({ label: r.label, value: r.value, ...(idx === 0 ? { highlight: true } : {}) })),
      source: [...new Set(rows.map((r) => r.note).filter(Boolean))].join(", ") || "기사 지표 기준",
    };
    const lines = out.split("\n");
    const srcIdx = lines.findIndex((l) => /^##\s*(출처|원본 출처|참고 자료)\s*$/.test(l.trim()));
    lines.splice(srcIdx >= 0 ? srcIdx : lines.length, 0, "", "```chart", JSON.stringify(chart), "```", "");
    return lines.join("\n");
  }
  const sorted = [...found.rows].sort((a, b) => b.value - a.value);
  /* 제목은 비교 대상 라벨로, 출처는 표 비고의 조사 기관·기준으로
     만든다. "표 수치 비교" 같은 상투 문구를 붙이지 않는다. */
  const chartTitle = sorted.slice(0, 2).map((r) => r.label).join("와 ") + (found.unit ? ` (단위: ${found.unit})` : "");
  const chartSources = [...new Set(found.rows.map((r) => r.note).filter((n) => n && !/^\d/.test(n)))];
  const chart = {
    type: "bar", title: chartTitle, ...(found.unit ? { unit: found.unit } : {}),
    items: sorted.map((r, idx) => ({ label: r.label, value: r.value, ...(r.qualifier ? { display: `${r.value} ${r.qualifier}` } : {}), ...(idx === 0 ? { highlight: true } : {}) })),
    source: chartSources.length ? chartSources.join(", ") : "본문 표 기준",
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

/* 산문 없는 섹션의 소제목만 걷어낸다. 예전 수리는 "AI가 실제 해석
   문장을 쓴다"며 empty_section을 그대로 뒀는데, 편집 AI가 그 섹션을
   채우지 못하면 수정 요청을 반복해도 차단이 남았다(id=33). 길이·구성
   강제 제거 원칙대로 상투 산문을 채우지 않고, 이미지·표는 앞 섹션에
   합쳐지도록 소제목만 지운다. 내용이 아예 없으면 섹션째 사라진다. */
function sectionProseChars(text) {
  let chars = 0;
  for (const raw of String(text || "").replace(/```[\s\S]*?```/g, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("|")) continue;
    if (/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/.test(line)) continue;
    if (line.includes("이미지 출처") || line.startsWith("출처:") || line.startsWith("*출처")) continue;
    if (line.startsWith(">") || line.startsWith("---")) continue;
    chars += line.replace(/(?<!!)\[([^\]]*)\]\(https?:\/\/[^)\s]+\)/g, "$1").replace(/[*_`]/g, "").length;
  }
  return chars;
}
export function dropEmptySections(body) {
  const lines = String(body || "").split("\n");
  const headingIdx = [];
  let inFence = false;
  lines.forEach((line, i) => {
    if (/^```/.test(line.trim())) { inFence = !inFence; return; }
    if (!inFence && /^#{1,6}\s+/.test(line)) headingIdx.push(i);
  });
  const drop = new Set();
  headingIdx.forEach((start, k) => {
    const end = k + 1 < headingIdx.length ? headingIdx[k + 1] : lines.length;
    const heading = lines[start].replace(/^#{1,6}\s+/, "").trim();
    if (/^(출처|원본 출처|참고 자료)$/.test(heading)) return;
    if (sectionProseChars(lines.slice(start + 1, end).join("\n")) < 1) drop.add(start);
  });
  if (!drop.size) return body;
  return lines.filter((_, i) => !drop.has(i)).join("\n").replace(/\n{3,}/g, "\n\n");
}

/* 상투 캡션("Layton Br 대표 이미지")은 장면을 지어내지 않고 걷어낸다.
   캡션 장면이 상투 문구면 출처 표기만 남기고, alt까지 상투 문구면
   기사 제목으로 바꾼다. 게이트 caption_generic과 같은 정규식을 쓴다. */
export function stripGenericCaptions(body, ctx = {}) {
  const title = String(ctx.title || "").trim();
  const lines = String(body || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const img = lines[i].match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)\s*$/);
    if (!img) continue;
    let alt = img[1].trim();
    let captionIdx = -1;
    for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
      if (lines[j].includes("이미지 출처")) { captionIdx = j; break; }
      if (lines[j].trim()) break;
    }
    const captionLine = captionIdx >= 0 ? lines[captionIdx] : "";
    const captionText = captionLine.replace(/^\*/, "").split(/\.\s*이미지 출처/)[0].trim();
    const credit = captionLine.match(/이미지 출처:\s*([^*]+?)\*?\s*$/)?.[1]?.trim() || "";
    const altGeneric = GENERIC_CAPTION_RE.test(alt);
    const captionGeneric = Boolean(captionText) && GENERIC_CAPTION_RE.test(captionText);
    if (!altGeneric && !captionGeneric) continue;
    if (altGeneric) alt = captionGeneric || !captionText ? (title || alt) : captionText;
    lines[i] = `![${isKoreanText(alt) ? alt : koreanCaption(alt, { title })}](${img[2]}${evidenceTitle(img[3] || alt)})`;
    if (captionIdx >= 0 && captionGeneric) {
      lines[captionIdx] = credit ? `*이미지 출처: ${credit}*` : "";
    }
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/* 본문이 인용한 매체가 출처 목록에 없으면 source_mismatch로 막힌다.
   등록 출처에 그 매체가 있으면 링크 항목을 넣고, 없으면 링크를
   지어내지 않고 매체명만 목록에 남긴다. 인용 자체의 사실 여부는
   사실 검증이 따로 본다. 매체 목록은 criticalReviewChecks와 같다. */
const CITED_MEDIA = ["블룸버그", "로이터", "유로게이머", "IGN", "폴리곤", "Polygon", "Eurogamer", "Bloomberg", "Reuters"];
export function fixCitedMediaSources(body, ctx = {}) {
  const text = String(body || "");
  const range = sectionRange(text, /^(출처|원본 출처|참고 자료)$/);
  if (!range) return body;
  const lines = [...range.lines];
  const sectionText = lines.slice(range.start, range.end).join("\n");
  const bodyText = lines.slice(0, range.start).join("\n");
  const sourceUrls = (ctx.sourceUrls || []).filter((u) => /^https?:\/\//.test(u));
  const additions = [];
  for (const media of CITED_MEDIA) {
    if (!bodyText.includes(media)) continue;
    if (sectionText.toLowerCase().includes(media.toLowerCase())) continue;
    const registered = sourceUrls.find((u) => sourceLabel(u, (ctx.sourceNames || {})[u]).toLowerCase().includes(media.toLowerCase()));
    additions.push(registered ? `- [${sourceLabel(registered, (ctx.sourceNames || {})[registered])}](${registered})` : `- ${media}`);
  }
  if (!additions.length) return body;
  let insertAt = range.end;
  while (insertAt > range.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
  lines.splice(insertAt, 0, ...additions);
  return lines.join("\n");
}


/* 표·차트 위치 수리: 표가 독자 판단에만 있고 데이터로 본 차이가
   비었으면 표를 데이터 섹션으로 옮기고, 출처 뒤 차트도 표 아래로
   옮긴다. 내용 자체는 바꾸지 않는다. */

/* 열이 5개 이상인데 수치 셀이 절반도 안 되는 표는 모바일에서
   글자가 한 자씩 끊긴다(젤다 영화 기사: 구분·내용·출처·기준
   시점·비고 5열). 기준 시점·비고 열을 걷어내 핵심 열만
   남긴다. 가격 표처럼 수치 위주인 표는 건드리지 않는다. */
export function trimBloatedTables(body) {
  const lines = String(body || "").split("\n");
  const splitCells = (line) => line.split("|").map((c) => c.trim())
    .filter((c, idx, arr) => !(idx === 0 && c === "") && !(idx === arr.length - 1 && c === ""));
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].trim().startsWith("|") || !/^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) continue;
    const headers = splitCells(lines[i]);
    if (headers.length < 5) continue;
    const rowIdx = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) rowIdx.push(j);
    if (!rowIdx.length) continue;
    const cells = rowIdx.flatMap((j) => splitCells(lines[j]));
    const numeric = cells.filter((c) => /\d/.test(c)).length;
    if (cells.length && numeric / cells.length >= 0.5) continue;
    const drop = new Set(headers.map((h, idx) => (/^(기준\s*시점|보도\s*기준|비고)$/.test(h.trim()) ? idx : -1)).filter((x) => x >= 0));
    if (!drop.size || headers.length - drop.size < 2) continue;
    const keep = (arr) => arr.filter((_, idx) => !drop.has(idx));
    lines[i] = `| ${keep(headers).join(" | ")} |`;
    lines[i + 1] = `| ${keep(headers).map(() => "---").join(" | ")} |`;
    for (const j of rowIdx) lines[j] = `| ${keep(splitCells(lines[j])).join(" | ")} |`;
  }
  return lines.join("\n");
}

export function relocateDataBlocks(body) {
  let out = String(body || "");
  const dataRange = sectionRange(out, DATA_SECTION_RE);
  const readerRange = sectionRange(out, READER_SECTION_RE);
  if (dataRange && readerRange) {
    const dataText = out.split("\n").slice(dataRange.start, dataRange.end).join("\n");
    if (!/^\|/m.test(dataText)) {
      const lines = out.split("\n");
      const tableStart = lines.findIndex((l, i) => i > readerRange.start && i < readerRange.end && l.trim().startsWith("|"));
      if (tableStart >= 0) {
        let tableEnd = tableStart;
        while (tableEnd < readerRange.end && lines[tableEnd].trim().startsWith("|")) tableEnd++;
        const table = lines.splice(tableStart, tableEnd - tableStart);
        const newData = sectionRange(lines.join("\n"), DATA_SECTION_RE);
        let insertAt = newData.end;
        while (insertAt > newData.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
        lines.splice(insertAt, 0, "", ...table, "");
        out = lines.join("\n").replace(/\n{3,}/g, "\n\n");
      }
    }
  }
  const chartMatch = out.match(/```chart\s*\n[\s\S]*?```/);
  const sourceRange = sectionRange(out, /^(출처|원본 출처|참고 자료)$/);
  if (chartMatch && sourceRange) {
    const chartAt = out.indexOf(chartMatch[0]);
    const sourceAt = out.split("\n").slice(0, sourceRange.start).join("\n").length;
    if (chartAt > sourceAt) {
      out = out.replace(chartMatch[0], "").replace(/\n{3,}/g, "\n\n");
      const data2 = sectionRange(out, DATA_SECTION_RE);
      if (data2) {
        const lines = out.split("\n");
        let insertAt = data2.end;
        while (insertAt > data2.start + 1 && !lines[insertAt - 1].trim()) insertAt--;
        lines.splice(insertAt, 0, "", chartMatch[0], "");
        out = lines.join("\n");
      } else {
        const src2 = sectionRange(out, /^(출처|원본 출처|참고 자료)$/);
        const lines = out.split("\n");
        lines.splice(src2 ? src2.start : lines.length, 0, chartMatch[0], "");
        out = lines.join("\n");
      }
    }
  }
  return out;
}

/* 이미지 몰림 수리: 산문 없이 연속된 이미지 블록을 섹션 산문 뒤로
   나눠 배치한다. 순서와 캡션은 그대로 둔다. */
export function redistributeClusteredImages(body) {
  const blocks = String(body || "").split(/\n\s*\n/);
  const isImage = (b) => /^!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/.test(b.trim());
  let run = 0; let clustered = false;
  for (const b of blocks) { run = isImage(b) ? run + 1 : 0; if (run >= 3) clustered = true; }
  if (!clustered) return body;
  const images = blocks.filter(isImage);
  const rest = blocks.filter((b) => !isImage(b));
  const proseIdx = rest.map((b, i) => ({ b, i })).filter(({ b }) => {
    const t = b.trim();
    return t.length >= 40 && !t.startsWith("#") && !t.startsWith("|") && !t.startsWith("*") && !t.startsWith("```");
  }).map(({ i }) => i);
  if (!proseIdx.length) return body;
  const out = [...rest];
  images.forEach((img, i) => {
    const anchor = proseIdx[Math.min(proseIdx.length - 1, Math.floor(((i + 1) * proseIdx.length) / (images.length + 1)))];
    out.splice(anchor + 1 + i, 0, img);
  });
  return out.join("\n\n");
}

/* 독자 판단 질문 정규화.
   질문을 상투 문구로 지어내지는 않는다. 대신 이미 본문이나
   투표(poll)에 있는 질문을 독자 판단 마지막 줄 하나로 모은다.
   예전 수리는 독자 판단에 질문이 이미 있을 때만 다른 섹션의
   중복 질문을 지웠고, 질문이 마지막 줄이 아니거나 다른 섹션에만
   있거나 **굵은 질문?** 형태면 reader_question·data_poll 차단이
   AI 수정을 해도 그대로 남았다. */
export function cleanReaderQuestion(value) {
  let text = String(value || "").trim()
    .replace(/^[-*+]\s+/, "").replace(/^>\s*/, "")
    .replace(/？/g, "?")
    .replace(/^(\*\*|__|\*|_|`|“|”|"|')+/, "")
    .replace(/(\*\*|__|\*|_|`|“|”|"|')+$/, "")
    .trim();
  if (!text.endsWith("?") || text.length < 4) return "";
  /* 문단 끝에 붙은 질문이면 마지막 문장만 질문으로 본다. */
  const sentence = text.match(/[^.!?。]*\?$/)?.[0]?.trim() || text;
  return sentence.length >= 4 ? sentence : "";
}

/* 개방형 독자 질문을 그렇다/아니다로 답할 수 있는 형태로 바꾼다.
   투표 선택지는 그렇다/아니다로 고정이라 "어떤 영향을 미칠
   것인가?" 같은 질문은 게이트 poll_option_mismatch로 막힌다.
   1차 수정은 어떤·무엇을·어떻게만 걷어내고 왜·언제·어디·누가·
   얼마나가 든 질문은 그대로 둬, AI가 그 형태로 다시 쓰면 수정
   요청을 눌러도 차단이 반복됐다(id=27). 의문 부사·대명사를
   걷어내고 남은 술어를 "~것으로 보는가?"로 맞추면 쟁점(주어·
   목적어)은 그대로 두고 예/아니오 질문이 된다. 게이트의 개방형
   판정과 같은 단어 목록을 쓴다. */
/* 의문사는 낱말 경계에서만 본다. 왜곡·어디선가 같은 합성어 속
   왜·어디까지 개방형으로 보면 예/아니오 질문이 막히고, 변환이
   합성어를 잘라 문장을 망가뜨린다. */
export const OPEN_QUESTION_RE = /(어떠한|어떤)(?=\s|것|가\?|가요\?)|무엇보다|무엇(?=[이을를으로에은는과와인일\s?])|어떻게(?=\s|든|될)|왜(?=[\s?])|언제(?=[\s쯤?])|어디(?=[\s에서로에?])|누가(?=\s)|얼마나(?=\s)/;
export function toYesNoQuestion(value) {
  const question = cleanReaderQuestion(value);
  if (!question || !OPEN_QUESTION_RE.test(question)) return question;
  let out = question;
  /* 술어 자체가 의문사인 형태는 먼저 바꾼다. 뒤에서 의문사만
     지우면 "핵심은?"처럼 술어 없는 질문이 남는다. */
  out = out
    /* "이유가 무엇이라고 생각하십니까?"에서 무엇만 걷어내면
       "이유가 라고 생각하십니까?"로 주어·보어가 빠진 문장이 된다
       (아크 레이더스 id=43). 술어째 예/아니오 형태로 바꾼다. */
    .replace(/\s*(무엇|뭐)(이라고|이라|라고|으로|로)\s*(생각하십니까|생각하는가|생각합니까|보는가|보십니까|봅니까)\?$/, " 있다고 보는가?")
    .replace(/\s*(무엇|뭐)(이라고|이라|라고)\s*(할 수 있는가|할 수 있을까)\?$/, " 있다고 보는가?")
    .replace(/\s*(무엇|어떤 것)(인가|일까|일까요)\?$/, " 있다고 보는가?")
    .replace(/\s*(어떤가|어떠한가|어떨까|어떻겠는가)\?$/, " 긍정적이라고 보는가?")
    .replace(/어떻게 될( 것인가|까|까요)?\?$/, "성공할 것으로 보는가?");
  /* 의문 부사·대명사를 걷어낸다. 어떤+명사는 명사를 남기고,
     어떤 방식/형태/수준으로 같은 수단 표현은 통째로 걷어낸다. */
  out = out
    .replace(/(어떠한|어떤)\s+(방식|형태|수준|정도)(으로|로)\s+/g, "")
    .replace(/(어떠한|어떤)\s+/g, "")
    .replace(/어떻게든\s*/g, "")
    .replace(/어떻게\s*/g, "")
    .replace(/무엇보다\s*/g, "")
    .replace(/무엇(이|을|를|으로|로|에|은|는|과|와)?\s*/g, "")
    .replace(/(왜(?=[\s?])|언제쯤|언제|어디에서|어디로|어디에|어디(?=[\s?])|누구에게|누구를|누가|얼마나)\s*/g, "")
    .replace(/\s{2,}/g, " ").trim()
    .replace(/^(은|는|이|가|을|를|에|에서|으로|로)\s+/, "");
  /* 어미를 예/아니오 형태로 맞춘다. -ㄹ까(가져올까·받을까·
     남길까·보일까)는 -ㄹ 것으로 바꾼다. 의문 부사만 걷어내고
     -하는가로 두면 "지금 공개하는가?"처럼 사실 확인 질문이 돼
     독자 판단이 되지 않으므로 -할 것으로 맞춘다. */
  out = out
    .replace(/수 있을(까|까요)\?$/, "수 있다고 보는가?")
    .replace(/것(인가|일까|일까요)\?$/, "것으로 보는가?")
    .replace(/하는지\?$/, "한다고 보는가?")
    .replace(/되는지\?$/, "된다고 보는가?")
    .replace(/있는지\?$/, "있다고 보는가?")
    .replace(/없는지\?$/, "없다고 보는가?")
    .replace(/하는가\?$/, "할 것으로 보는가?")
    .replace(/되는가\?$/, "될 것으로 보는가?")
    .replace(/겠는가\?$/, "겠다고 보는가?")
    /* 받는가·예상되는가처럼 -는가로 끝나는 술어, -을지·-ㄹ지,
       -나요·-습니까 같은 구어 어미도 예/아니오 형태로 맞춘다.
       이 형태가 남으면 변환이 실패해 차단이 반복된다(id=27). */
    .replace(/(을지|될지|할지)\?$/, (m) => m.slice(0, 1) + " 것으로 보는가?")
    .replace(/(는지|은지|인지)\?$/, "다고 보는가?")
    .replace(/(겠습니까|겠나요)\?$/, "겠다고 보는가?")
    .replace(/(습니까|ㅂ니까)\?$/, "다고 보는가?")
    /* 이미 "~다고 보는가"로 바꾼 질문의 보는가를 다시 바꾸지 않는다. */
    .replace(/(는|은|인)가\?$/, (m, tail, offset, whole) =>
      /(보는가|있는가|없는가)\?$/.test(whole) ? m : tail + "다고 보는가?")
    .replace(/([가-힣])(까|까요)\?$/, (m, ch) => {
      const code = ch.charCodeAt(0);
      const jong = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 : 0;
      /* 종성 ㄹ(8)인 어간만 "-ㄹ 것으로"가 자연스럽다. */
      return jong === 8 ? ch + " 것으로 보는가?" : m;
    })
    .replace(/\s{2,}/g, " ");
  /* 개방형 표현이 남았거나, 변환으로 주어·보어가 빠졌거나, 너무
     짧아지면 반쯤 바꾼 질문을 쓰지 않는다. 원래 질문이 남으면
     게이트가 개방형으로 막아 AI가 다시 쓰게 된다. */
  if (OPEN_QUESTION_RE.test(out) || BROKEN_QUESTION_RE.test(out) || out.length < 8) return question;
  return out;
}

export function readerQuestionOf(body) {
  const range = sectionRange(String(body || ""), /^독자\s*판단(?:\s*[:：\-–—(].*)?$/);
  if (!range) return "";
  const lines = range.lines.slice(range.start + 1, range.end);
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (!t || t.startsWith("![") || t.startsWith("|") || /^\*.*이미지 출처/.test(t)) continue;
    return cleanReaderQuestion(t);
  }
  return "";
}

export function normalizeReaderQuestion(body, ctx = {}) {
  let lines = normalizeMajorHeadings(body).split("\n").map((line) =>
    /^#{1,6}\s+독자\s*판단(?:\s*[:：\-–—(].*)?\s*$/.test(line) ? "## 독자 판단" : line);
  /* 질문 후보 수집: 출처·표·이미지·캡션·코드 블록은 제외한다. */
  const candidates = [];
  let heading = "";
  const seen = new Map();
  let inFence = false;
  lines.forEach((line, index) => {
    const t = line.trim();
    if (/^```/.test(t)) { inFence = !inFence; return; }
    if (inFence) return;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) { heading = h[1].trim(); return; }
    if (!t || t.startsWith("![") || t.startsWith("|") || /^\*.*이미지 출처/.test(t)) return;
    if (/^(출처|원본 출처|참고 자료)$/.test(heading)) return;
    const question = cleanReaderQuestion(t);
    if (question) candidates.push({ index, question, inReader: heading === "독자 판단" });
  });
  const readerCandidates = candidates.filter((c) => c.inReader && isOpinionQuestion(toYesNoQuestion(c.question)));
  const opinionCandidates = candidates.filter((c) => isOpinionQuestion(toYesNoQuestion(c.question)));
  /* 개방형 질문은 그렇다/아니다 투표와 맞게 바꿔서 남긴다.
     본문 질문과 투표 질문이 같은 변환을 거치므로 서로 어긋나지 않는다. */
  const ctxQuestion = cleanReaderQuestion(ctx.readerQuestion || ctx.pollQuestion || "");
  const keepRaw = (readerCandidates[readerCandidates.length - 1] || opinionCandidates[opinionCandidates.length - 1])?.question
    || (ctxQuestion && isOpinionQuestion(toYesNoQuestion(ctxQuestion)) ? ctxQuestion : "");
  const keep = keepRaw ? toYesNoQuestion(keepRaw) : "";
  if (!keep) {
    // 사실 확인형 질문만 있으면 독자 판단 질문으로 남기지 않는다.
    const factIndexes = new Set(candidates.filter((c) => c.inReader).map((c) => c.index));
    return lines.filter((_, index) => !factIndexes.has(index)).join("\n").replace(/\n{3,}/g, "\n\n");
  }
  /* 모든 질문 문장을 걷어낸 뒤 keep 하나만 독자 판단 끝에 둔다.
     문단 중간 질문은 그 문장만 지우고 앞 문장은 남긴다. */
  const candidateIndexes = new Set(candidates.map((c) => c.index));
  lines = lines.map((line, index) => {
    if (!candidateIndexes.has(index)) return line;
    const stripped = line.replace(/[^.!?。]*[?？](\*\*|__|\*|_|`|“|”|"|')?\s*$/, "").trimEnd();
    return stripped === line.trim() ? "" : stripped;
  });
  const range = sectionRange(lines.join("\n"), /^독자 판단$/);
  if (range) {
    const out = [...range.lines];
    let insertAt = range.end;
    while (insertAt > range.start + 1 && !out[insertAt - 1].trim()) insertAt--;
    out.splice(insertAt, 0, "", keep, "");
    return out.join("\n").replace(/\n{3,}/g, "\n\n");
  }
  /* 섹션이 없어도 이미 있는 질문은 버리지 않는다. 출처 앞에
     독자 판단 섹션을 만들어 질문을 둔다(산문은 AI·사람이 채운다). */
  const sourceRange = sectionRange(lines.join("\n"), /^(출처|원본 출처|참고 자료)$/);
  const out = [...lines];
  const block = ["## 독자 판단", "", keep, ""];
  if (sourceRange) out.splice(sourceRange.start, 0, ...block);
  else out.push("", ...block);
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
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
  let body = normalizeArticleStructure(normalizeMajorHeadings(localizeForeignCurrency(cleanForbidden(String(out.body_markdown || "")
    .replace(/<!--[\s\S]*?-->/g, "").trim()), { thresholdsOnly: true })));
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
  /* 지표만으로 표를 자동 생성하지 않는다. 비교 대상·단위가 실제로
     맞는 표는 작성 단계가 본문 문맥 안에 직접 넣을 때만 남긴다. */
  /* 기자 아바타 등 프로필 사진은 본문 이미지가 아니다. */
  body = body.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)(\n\*[^\n]*\*)?/g, (m, alt, url, evidence) => isAvatarImage({ alt: `${alt} ${evidence || ""}`, url }) || isNonSceneImage({ alt, url }) || !isUsableImageUrl(url) ? "" : m).replace(/\n{3,}/g, "\n\n");
  /* 같은 이미지 중복 제거: 첫 등장만 남기고 뒤 중복과 그 캡션 줄 제거 */
  {
    const seenImg = new Set();
    body = body.replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)(\n\*[^\n]*\*)?/g, (m, url) => {
      const key = normalizedImageKey(url);
      if (seenImg.has(key)) return "";
      seenImg.add(key); return m;
    }).replace(/\n{3,}/g, "\n\n");
  }
  /* 이미지 삽입: 장수를 채우지 않는다. 섹션마다 최대 1장,
     전체 섹션과 이미지의 전역 최적 배정으로 넣고, 대표 이미지는
     본문에서 재사용하지 않는다. 맞는 이미지가 없는 섹션은 비운다. */
  {
    const heroPool = (ctx.imageCandidates || []).filter((c) => c.hero || c.scene_type === "key_art" || c.heroFallbackOnly);
    const hero = heroPool.length ? pickHeroImage(heroPool, {}) : null;
    const heroUrl = ctx.heroImage || ctx.coverImage || hero?.url || "";
    if (heroUrl) {
      body = body.replace(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)(\n\*[^\n]*\*)?/g,
        (m, url) => normalizedCandidateKey(url) === normalizedCandidateKey(heroUrl) ? "" : m)
        .replace(/\n{3,}/g, "\n\n");
      if (!out.cover_image && !out.coverImage) out.cover_image = heroUrl;
    }
    const existing = [...body.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/g)];
    if (existing.length < MAX_BODY_IMAGES) {
      const usedKeys = new Set(existing.map((m) => normalizedCandidateKey(m[2])));
      const tagged = (ctx.imageCandidates || []).filter((c) => c.scene_type);
      const pool = tagged.length ? applyQualityGate(tagged) : selectImages(ctx.imageCandidates || [], 12);
      const fresh = pool
        .filter((c) => !usedKeys.has(normalizedCandidateKey(c.url)))
        .filter((c) => c.scene_type || isMeaningfulImageCandidate(c, { title, topic: ctx.topic || "", body }));
      const assignments = assignImagesToSections(body, fresh, { heroUrl, threshold: tagged.length ? 3 : 2 })
        .slice(0, MAX_BODY_IMAGES - existing.length);
      if (assignments.length) {
        const blocks = body.split(/\n\s*\n/);
        const headingIdx = [];
        blocks.forEach((b, i) => { if (/^#{2,3}\s/.test(b.trim())) headingIdx.push(i); });
        const inserts = assignments.map((a) => {
          /* sectionIndex -1은 소제목 없는 본문이다. 첫 문단 뒤에
             넣어 본문 이미지 0장을 만들지 않는다. */
          if (a.sectionIndex < 0) {
            const firstProse = blocks.findIndex((b) => b.trim() && !b.trim().startsWith("#"));
            return { at: firstProse >= 0 ? firstProse : 0, block: imageBlock(a.image, title) };
          }
          const startBlock = headingIdx[a.sectionIndex] ?? 0;
          const endBlock = headingIdx[a.sectionIndex + 1] ?? blocks.length;
          let at = startBlock;
          for (let i = endBlock - 1; i > startBlock; i--) {
            const t = blocks[i].trim();
            if (t.length >= 40 && !t.startsWith("|") && !t.startsWith("![") && !t.startsWith("*") && !t.startsWith("```")) { at = i; break; }
          }
          return { at, block: imageBlock(a.image, title) };
        }).sort((a, b) => b.at - a.at);
        for (const ins of inserts) blocks.splice(ins.at + 1, 0, ins.block);
        body = blocks.join("\n\n");
      }
    }
    /* 최종 보장: 화면은 본문 첫 장을 대표로 올리고 본문
       복사본을 지우므로 본문 최소 2장이 필요하다. 배정과 의미
       판정을 다 거치고도 모자라면 공식 후보 중 쓸 수 있는
       최고 품질 후보로 2장까지 채운다. 후보가 대표 이미지와
       같으면 대표를 비워 중복을 만들지 않는다. 후보 자체가
       없으면 게이트가 실제 사유로 막는다. */
    {
      const usable = (ctx.imageCandidates || [])
        .filter((c) => c?.url && isUsableImageUrl(c.url) && c.scene_type !== "irrelevant" && !c.watermark)
        .sort((a, b) => ((b.quality_score || 0) + (b.suitability?.article || 0))
          - ((a.quality_score || 0) + (a.suitability?.article || 0)));
      for (let guard = 0; guard < 2; guard++) {
        const present = [...body.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)]
          .map((m) => normalizedCandidateKey(m[1]));
        if (new Set(present).size >= 2) break;
        const cand = usable.find((c) => !present.includes(normalizedCandidateKey(c.url))
          && normalizedCandidateKey(c.url) !== normalizedCandidateKey(heroUrl || ""))
          || usable.find((c) => !present.includes(normalizedCandidateKey(c.url)));
        if (!cand) break;
        if (normalizedCandidateKey(cand.url) === normalizedCandidateKey(heroUrl || "")) {
          if (normalizedCandidateKey(out.cover_image || "") === normalizedCandidateKey(cand.url)) delete out.cover_image;
          if (normalizedCandidateKey(out.coverImage || "") === normalizedCandidateKey(cand.url)) delete out.coverImage;
        }
        const blocks = body.split(/\n\s*\n/).filter((b) => b.trim());
        const sourceIdx = blocks.findIndex((b) => /^#{1,6}\s*(출처|원본 출처|참고 자료)\s*$/.test(b.trim()));
        const firstProse = blocks.findIndex((b) => !b.trim().startsWith("#"));
        let at = firstProse >= 0 ? firstProse + 1 : blocks.length;
        if (sourceIdx >= 0) at = Math.min(at, sourceIdx);
        blocks.splice(at, 0, imageBlock(cand, title));
        body = blocks.join("\n\n");
      }
    }
    body = insertTrailerEmbed(body, ctx.trailer || null, ctx.youtubeTrailerUrl || "");
  }
  /* 한 출처 75% 초과 보정: 다른 출처 이미지로 바꿔 채우지 않는다.
     그 교체가 무관한 게임 사진을 본문에 넣었다. 같은 출처가
     상한을 넘으면 뒤쪽 surplus 이미지를 걷어낸다. */
  {
    for (let guard = 0; guard < 8; guard++) {
      const imgs = [...body.matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)(\n\*[^\n]*\*)?/g)];
      if (imgs.length < 4) break;
      const counts = {};
      for (const m of imgs) counts[hostOf(m[2])] = (counts[hostOf(m[2])] || 0) + 1;
      const [topHost, topCount] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (topCount / imgs.length <= 0.75) break;
      const surplus = [...imgs].reverse().find((m) => hostOf(m[2]) === topHost);
      if (!surplus) break;
      body = body.replace(surplus[0], "").replace(/\n{3,}/g, "\n\n");
    }
  }
  /* 표·이미지만 있는 섹션에 상투 산문을 채워 넣지 않는다.
     게이트 empty_section이 막고 작성·편집 AI가 실제 해석 문장을 쓴다. */
  body = ensureChartBlock(repairPriceTables(body), ctx);
  /* 캡션·출처 없는 기존 이미지 보정 */
  body = body.replace(/(!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\))(?!\n(?:\s*\n)?\*[^\*\n]*이미지 출처:)(?!\n\*)/g, (m, _full, alt, url, evidence) => {
    const caption = koreanCaption(evidence || (alt && alt.length >= 8 ? alt : ""), { title, topic: ctx.topic });
    const credit = creditName("", url, Object.values(ctx.sourceNames || {}).find((v) => v) || "") || "공식 자료";
    return `${m}\n*${[caption, `이미지 출처: ${credit}`].filter(Boolean).join(". ")}*`;
  });
  /* 이미 적힌 도메인 출처(eurogamer.net 등)는 매체명으로 바꾼다. */
  body = body.replace(/이미지 출처:\s*([A-Za-z0-9.-]+\.(?:com|net|org|co\.kr|io))/g, (m, domain) => {
    const name = creditName(domain, "", Object.values(ctx.sourceNames || {}).find((v) => v) || "");
    return name ? `이미지 출처: ${name}` : "이미지 출처: 공식 자료";
  });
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
    let range = sectionRange(body, /^(출처|원본 출처|참고 자료)$/);
    /* 출처 목록에 링크는 있는데 라벨이 "원본 기사" 같은 generic
       표기면 매체명이 없어 source_mismatch가 남는다. 예전 수리는
       URL이 이미 있으면 항목을 추가하지 않아 이 경우가 영원히
       풀리지 않았다. 목록 안 라벨을 매체명으로 직접 바꾼다. */
    if (range) {
      const lines = [...range.lines];
      for (let i = range.start; i < range.end; i++) {
        for (const u of sourceUrls) {
          const label = sourceLabel(u, sourceNames[u]);
          const token = label.split(" ")[0];
          lines[i] = lines[i].replace(new RegExp("\\[([^\\]]*)\\]\\(" + u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\)", "g"),
            (m, text) => (String(text).includes(token) ? m : `[${label}](${u})`));
        }
      }
      body = lines.join("\n");
      range = sectionRange(body, /^(출처|원본 출처|참고 자료)$/);
    }
    const sectionText = range ? range.lines.slice(range.start, range.end).join("\n") : "";
    const missing = sourceUrls.slice(0, 4).filter((u) => !sectionText.includes(u));
    const additions = missing.map((u) => `- [${sourceLabel(u, sourceNames[u])}](${u})`);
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
  /* alt와 똑같은 캡션, 3회 이상 반복되는 같은 날짜는 새 게이트
     규칙(caption_alt_same·date_repeat)이 기존 초안을 잡는 항목이라
     수리에서 직접 풀어야 게이트 재실행으로 차단이 사라진다(id=27). */
  body = repairCaptionAltSame(body, { ...ctx, title });
  body = dedupeSourceList(body);
  body = fixCitedMediaSources(body, { ...ctx, sourceUrls, sourceNames });
  body = trimBloatedTables(body);
  body = relocateDataBlocks(body);
  body = redistributeClusteredImages(body);
  body = dedupeRepeatedDates(body);
  /* 본문 상한 없음(2026-12-25 지시): 길다고 자르지 않는다. */
  /* 독자 판단 질문은 마지막에 확정한다. 표·이미지 재배치나 분량
     절단이 질문 뒤에 산문을 붙이면 reader_question이 다시 남는다.
     본문·투표에 이미 있는 질문만 옮기고, 없으면 지어내지 않는다. */
  body = normalizeReaderQuestion(body, {
    ...ctx,
    pollQuestion: ctx.pollQuestion || out.data_features?.poll?.question || "",
  });
  /* 이미지 재배치·분량 절단·질문 이동이 캡션과 날짜를 다시
     어긋나게 만들 수 있어, 캡션·날짜 수리는 맨 마지막에 한 번
     더 돌린다. 수리 결과가 게이트를 다시 막으면 안 된다. */
  body = dedupeRepeatedDates(repairCaptionAltSame(body, { ...ctx, title }));
  /* 산문 없는 소제목과 상투 캡션은 채우지 않고 걷어낸다. 이 둘을
     AI 재작성에만 맡기면 수정 요청을 반복해도 차단이 남았다(id=33). */
  body = stripGenericCaptions(dropEmptySections(body), { ...ctx, title });
  out.body_markdown = normalizeArticleStructure(body);
  return out;
}
