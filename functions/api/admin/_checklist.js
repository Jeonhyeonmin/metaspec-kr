/* 기사 체크리스트 단일 원천 (2026-12-30).
   짧은 공지를 장문으로 부풀리던 문제, 게임명·개발사 누락,
   원문에 없는 보상 암시, GMT/UTC 미변환, 이미지 중복·저해상도·
   템플릿 캡션, 사실 확인형 독자 질문을 프롬프트와 검증이 같은
   상수·함수로 강제한다. SNS 발행 상태는 여기서 건드리지 않는다. */

export const BRIEF_SOURCE_WORD_LIMIT = 150;
export const BRIEF_BODY_CHARS = [400, 700];
export const LONGFORM_BODY_MIN = 3000;
export const ARTICLE_FORMATS = ["brief", "longform"];

export const CHECKLIST_PROMPT = [
  "체크리스트: _subject 게임명을 제목·첫 문단·본문에 그대로 쓰고 개발사·이벤트명·연도 포함 KST 기간을 첫 문단에 밝혀라. brief면 400~700자, longform이면 3,000자 이상.",
  "원문에 없는 보상·반응·감상, 수치 없는 데이터 분석 주장, 메타 문장, 제목 끝 카테고리 접미사를 쓰지 마라. 독자 질문은 찬반·의견형만 쓴다.",
  "이미지 캡션은 실제 장면만 한국어로 쓰고 출처는 후보 source 그대로 써라. 템플릿 문구를 만들지 마라.",
].join("\n");

export const FACT_CHECK_CHECKLIST_PROMPT =
  "팩트체크: 원문에 없는 보상·반응·감상, KST 미변환, 필수 엔티티 누락만 지적하라. brief는 400~700자 기준이다";

/* 원문 단어 수. 공백 토큰 기준이며, 한국어처럼 공백이 적은
   원문은 한글 음절 수로도 상한을 잡아 긴 글을 단신으로 오판하지 않는다. */
export function sourceWordCount(text) {
  const clean = String(text || "")
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>]+>/g, " ")
    .trim();
  if (!clean) return 0;
  const tokens = clean.split(/\s+/).filter((t) => /[0-9A-Za-z가-힣]/.test(t)).length;
  const hangul = (clean.match(/[가-힣]/g) || []).length;
  // 한글 약 2.5음절을 한 단어로 본 보수적 환산.
  return Math.max(tokens, Math.ceil(hangul / 2.5));
}

export function decideArticleFormat({ format, sourceText = "", sourceWords, category = "" } = {}) {
  if (ARTICLE_FORMATS.includes(format)) return format;
  // 리뷰·트렌드는 자체 집계·분석이 재료라 짧은 공지 단신으로 줄이지 않는다.
  if (category === "게임 리뷰" || category === "트렌드") return "longform";
  const words = Number.isFinite(Number(sourceWords)) && sourceWords !== undefined && sourceWords !== null
    ? Number(sourceWords)
    : sourceWordCount(sourceText);
  return words > 0 && words < BRIEF_SOURCE_WORD_LIMIT ? "brief" : "longform";
}

export function bodyCharRange(format) {
  return format === "brief" ? [...BRIEF_BODY_CHARS] : [LONGFORM_BODY_MIN, null];
}

const normText = (v) => String(v || "").toLowerCase().replace(/[^0-9a-z가-힣]+/g, "");
export function textIncludes(haystack, needle) {
  const n = normText(needle);
  return Boolean(n) && normText(haystack).includes(n);
}

export function firstParagraph(body) {
  for (const block of String(body || "").split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t || t.startsWith("#") || t.startsWith("![") || t.startsWith("|") || t.startsWith("```")) continue;
    return t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`>]/g, "").trim();
  }
  return "";
}

/* 엔티티는 확인된 값만 받는다. 빈 값은 검증 대상에서 빼되,
   호출자가 재료에서 값을 채우지 못한 사실은 진단으로 남긴다. */
export function normalizeEntities(raw = {}) {
  const pick = (...keys) => {
    for (const k of keys) {
      const v = String(raw?.[k] || "").trim();
      if (v && !/^(none|null|undefined|미확인|확인되지 않았다)$/i.test(v)) return v.slice(0, 120);
    }
    return "";
  };
  const PLATFORM_ONLY = new Set(["steam","스팀","valve","밸브","epic games","에픽게임즈","gog","nintendo","닌텐도","playstation","플레이스테이션","xbox","엑스박스"]);
  const gameEnRaw = pick("gameEn", "game_en", "game", "gameTitle", "titleEn");
  return {
    gameKo: pick("gameKo", "game_ko", "gameTitleKo"),
    gameEn: PLATFORM_ONLY.has(gameEnRaw.toLowerCase()) ? "" : gameEnRaw,
    developer: pick("developer", "developerName"),
    eventName: pick("eventName", "event_name", "event"),
    periodKst: pick("periodKst", "eventPeriodKst", "period_kst"),
    year: pick("year") || (pick("periodKst", "eventPeriodKst").match(/(20\d{2})/)?.[1] || ""),
  };
}

function slugTokensOf(value) {
  return String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
}

/* 제목·첫 문단·태그·슬러그를 나눠 본다. 슬러그에 한글을 요구하지
   않고 영문 게임명 토큰과 연도로, 태그에는 네 엔티티를 요구한다. */
export function validateRequiredEntities(article, entitiesRaw) {
  const e = normalizeEntities(entitiesRaw);
  const blockers = [];
  if (!e.gameKo && !e.gameEn && !e.developer && !e.eventName && !e.periodKst) return blockers;
  const title = String(article?.title || "");
  const first = firstParagraph(article?.body_markdown || article?.body || "");
  const tags = Array.isArray(article?.tags)
    ? article.tags
    : (() => { try { return JSON.parse(article?.tags_json || "[]"); } catch { return []; } })();
  const tagText = (tags || []).join(" ");
  const slug = String(article?.slug || article?.slug_en || "");
  const need = (value, label, where, haystack) => {
    if (value && !textIncludes(haystack, value)) {
      blockers.push(`필수 엔티티: ${where}에 ${label}(${value})가 없습니다.`);
    }
  };
  // 제목에는 게임명(한글 또는 영문 중 확인된 표기)과 이벤트명을 요구한다.
  if ((e.gameKo || e.gameEn) && !textIncludes(title, e.gameKo) && !textIncludes(title, e.gameEn)) {
    blockers.push(`필수 엔티티: 제목에 게임명(${[e.gameKo, e.gameEn].filter(Boolean).join(" / ")})이 없습니다.`);
  }
  need(e.eventName, "이벤트명", "제목", title);
  need(e.gameKo, "게임명 한글", "첫 문단", first);
  need(e.gameEn, "게임명 영문", "첫 문단", first);
  need(e.developer, "개발사", "첫 문단", first);
  need(e.eventName, "이벤트명", "첫 문단", first);
  if (e.periodKst) {
    need(e.periodKst, "KST 기간", "첫 문단", first);
    if (!/KST|한국\s*시간/.test(first)) blockers.push("필수 엔티티: 첫 문단 기간에 KST(한국 시간) 표기가 없습니다.");
    if (e.year && !first.includes(e.year)) blockers.push(`필수 엔티티: 첫 문단 기간에 연도(${e.year})가 없습니다.`);
  }
  need(e.gameKo, "게임명 한글", "태그", tagText);
  need(e.gameEn, "게임명 영문", "태그", tagText);
  need(e.developer, "개발사", "태그", tagText);
  need(e.eventName, "이벤트명", "태그", tagText);
  if (e.gameEn) {
    const gameTokens = slugTokensOf(e.gameEn);
    const slugSet = new Set(slugTokensOf(slug));
    if (gameTokens.length && !gameTokens.some((t) => slugSet.has(t))) {
      blockers.push(`필수 엔티티: 슬러그에 게임 영문명(${e.gameEn}) 토큰이 없습니다.`);
    }
  }
  if (e.year && !slug.includes(e.year)) {
    blockers.push(`필수 엔티티: 슬러그에 연도(${e.year})가 없습니다.`);
  }
  return blockers;
}

/* 자동 수리: 태그와 슬러그는 결정적으로 채우고, 첫 문단에는
   확인된 엔티티만으로 만든 한 문장을 앞에 붙인다. 제목은
   게임명·이벤트명이 없을 때만 앞에 붙여 기존 제목을 보존한다. */
export function repairRequiredEntities(article, entitiesRaw) {
  const e = normalizeEntities(entitiesRaw);
  const out = { ...article };
  const repairs = [];
  /* 게이트 규칙은 프롬프트가 아니라 코드가 강제한다.
     제목 접미사 제거, 메타 문장과 수치 없는 데이터 주장 삭제. */
  const cleanTitle = String(out.title || "").replace(/[:：\-–—]\s*(게임\s*소식|게임소식|게임\s*리뷰|게임리뷰|트렌드|유출\s*검증|뉴스|기사)\s*$/, "").trim();
  if (cleanTitle && cleanTitle !== out.title) { out.title = cleanTitle; repairs.push("제목 카테고리 접미사 제거"); }
  const META_RE = /((첫|두|세|네|다섯|여섯)\s*번째\s*)?소제목(으로|은|에서는|에서)?\s*(살펴볼|다룰|소개할|살펴보|다루)|이번 기사에서는[^.]{0,80}(살펴봅니다|살펴보겠습니다|분석합니다|다룹니다|소개합니다)|본 기사에서는[^.]{0,80}(살펴봅니다|분석합니다|다룹니다)/;
  const DATA_RE = /(메타스펙[^.]{0,30}(데이터\s*분석|집계|분석\s*결과)|데이터\s*분석\s*결과|집계\s*결과|잔존율|리텐션|유저\s*이탈률)/;
  const rawBody = String(out.body_markdown || out.body || "");
  if (rawBody) {
    const cleaned = rawBody.split("\n").map((line) => {
      if (/^\s*(#|!|\||-|\*)/.test(line)) return line;
      return line.split(/(?<=[.!?。])\s+/).filter((x) => x.trim() && !META_RE.test(x) && !(DATA_RE.test(x) && !/\d/.test(x))).join(" ");
    }).join("\n");
    if (cleaned !== rawBody) { out.body_markdown = cleaned; repairs.push("메타·근거 없는 데이터 문장 제거"); }
  }
  if (!e.gameKo && !e.gameEn && !e.developer && !e.eventName && !e.periodKst) {
    return { article: out, repairs };
  }
  let tags = Array.isArray(out.tags) ? [...out.tags] : (() => {
    try { return JSON.parse(out.tags_json || "[]"); } catch { return []; }
  })();
  for (const value of [e.gameKo, e.gameEn, e.developer, e.eventName]) {
    if (value && !tags.some((t) => textIncludes(t, value) || textIncludes(value, t))) {
      tags.push(value);
      repairs.push(`태그 추가: ${value}`);
    }
  }
  const entityTags = [e.gameKo, e.gameEn, e.developer, e.eventName].filter(Boolean);
  out.tags = [...new Set([...entityTags, ...tags].map((t) => String(t).trim()).filter(Boolean))].slice(0, 10);
  out.tags_json = JSON.stringify(out.tags);

  const slugBase = String(out.slug || out.slug_en || "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const slugParts = slugBase ? slugBase.split("-") : [];
  const addSlugTokens = (value) => {
    for (const token of slugTokensOf(value)) {
      if (!slugParts.includes(token)) { slugParts.push(token); repairs.push(`슬러그 토큰 추가: ${token}`); }
    }
  };
  if (e.gameEn && !slugTokensOf(e.gameEn).some((t) => slugParts.includes(t))) addSlugTokens(e.gameEn);
  if (e.year && !slugParts.includes(e.year)) { slugParts.push(e.year); repairs.push(`슬러그 연도 추가: ${e.year}`); }
  if (slugParts.length) {
    out.slug = slugParts.slice(0, 10).join("-");
    out.slug_en = out.slug;
  }

  const title = String(out.title || "").trim();
  const titlePrefix = [];
  if ((e.gameKo || e.gameEn) && !textIncludes(title, e.gameKo) && !textIncludes(title, e.gameEn)) {
    titlePrefix.push(e.gameKo || e.gameEn);
  }
  if (e.eventName && !textIncludes(title, e.eventName)) titlePrefix.push(e.eventName);
  if (title && titlePrefix.length) {
    out.title = `${titlePrefix.join(" ")}: ${title}`;
    repairs.push("제목에 게임명·이벤트명 추가");
  }

  const body = String(out.body_markdown || out.body || "");
  const first = firstParagraph(body);
  const missingFirst = [e.gameKo, e.gameEn, e.developer, e.eventName, e.periodKst]
    .filter((v) => v && !textIncludes(first, v));
  if (body && missingFirst.length) {
    const gameLabel = [e.gameKo, e.gameEn && e.gameEn !== e.gameKo ? `(${e.gameEn})` : ""]
      .filter(Boolean).join(" ");
    const bits = [];
    if (gameLabel) bits.push(gameLabel);
    if (e.developer) bits.push(`개발사 ${e.developer}`);
    if (e.eventName) bits.push(`'${e.eventName}'`);
    let sentence = bits.length ? `${bits.join(", ")} 공지가 공개됐다.` : "";
    if (e.periodKst) {
      sentence += `${sentence ? " " : ""}기간은 ${e.periodKst}${/KST|한국\s*시간/.test(e.periodKst) ? "" : "(KST)"}이다.`;
    }
    if (sentence && !textIncludes(body, sentence)) {
      out.body_markdown = `${sentence}\n\n${body.trim()}`;
      repairs.push("첫 문단에 필수 엔티티 문장 추가");
    }
  }
  return { article: out, repairs };
}

/* 원문에 없는 확장 탐지. 단어 하나가 아니라 실제 주장으로 본다.
   "대표적인 메커니즘은 팀업 스킬이다" 같은 일반 설명이나
   "유저들은 앞으로 경험할 수 있다" 같은 일반 언급은 반응·해석
   주장이 아니므로 막지 않는다. 보상 지급, 시스템 변경, 반응
   단정처럼 원문에 없는 사실을 새로 만드는 문장만 잡는다. */
const EXPANSION_GROUPS = [
  {
    label: "보상",
    body: /((보상|칭호|아이템|스킨|재화|로딩 화면).{0,24}(지급|획득|받을 수|얻을 수|제공받|제공된다|주어진다)|지급된다|획득할 수 있다)/,
    source: /(reward|rewards|receive|claim|earn|obtain|title reward|보상|지급|획득|받을 수|얻을 수)/i,
  },
  {
    label: "메커니즘 해석",
    body: /((메커니즘|시스템|밸런스|플레이 방식|전략).{0,28}(바뀌|변경|달라|영향을|개편|조정된다|새로 도입)|격납고.{0,16}(꾸미|커스터마이징|완성)|커스터마이징 요소)/,
    source: /(mechanic|system|balance|gameplay|customi[sz]|메커니즘|시스템|밸런스|플레이 방식|커스터마이징)/i,
  },
  {
    label: "커뮤니티 반응",
    body: /((커뮤니티|유저|팬|플레이어).{0,28}(반응|호평|비판|환영|불만|우려|기대감)|반응이 뜨겁|호평이 이어|비판이 이어|환영하는 분위기)/,
    source: /(community|players|fans|reaction|커뮤니티|유저|팬|반응|호평|비판)/i,
  },
  {
    label: "감상문",
    body: /(기대감을 자아|설렘을|감동을 선사|눈길을 사로잡|분위기가 물씬)/,
    source: /(기대감|설렘|감동|눈길|분위기)/,
  },
];
const NEGATIVE_SENTENCE_RE = /(밝히지 않았|언급하지 않았|없다|아니다|아니며|포함되지 않|적혀 있지 않)/;
function bodySentences(body) {
  return String(body || "").split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter(Boolean);
}
export function unsupportedExpansionFindings(body, sourceText) {
  const source = String(sourceText || "");
  if (!source.trim()) return [];
  const findings = [];
  for (const sentence of bodySentences(body)) {
    if (NEGATIVE_SENTENCE_RE.test(sentence)) continue;
    if (sentence.startsWith("#") || sentence.startsWith("![") || sentence.startsWith("- [")) continue;
    for (const group of EXPANSION_GROUPS) {
      const match = sentence.match(group.body);
      if (match && !group.source.test(source)) {
        findings.push({ label: group.label, sentence, match: match[0] });
        break;
      }
    }
  }
  return findings;
}
export function detectUnsupportedExpansion(body, sourceText) {
  return unsupportedExpansionFindings(body, sourceText).map((f) =>
    `근거 없는 확장: 원문에 없는 ${f.label} 주장입니다: "${f.sentence.slice(0, 120)}"`);
}
/* 결정적 수리: 걸린 문장만 제거한다. 사용자가 직접 고칠 필요가
   없게 발행 경로가 수리 후 다시 검사한다. 최대 2회만 돈다. */
export function repairUnsupportedExpansion(body, sourceText) {
  let current = String(body || "");
  const repairs = [];
  for (let round = 0; round < 2; round += 1) {
    const findings = unsupportedExpansionFindings(current, sourceText);
    if (!findings.length) break;
    for (const finding of findings) {
      if (current.includes(finding.sentence)) {
        current = current.replace(finding.sentence, "").replace(/[ \t]{2,}/g, " ");
        repairs.push(`${finding.label} 문장 제거: ${finding.sentence.slice(0, 80)}`);
      }
    }
    current = current.replace(/\n{3,}/g, "\n\n").trim();
  }
  return { body: current, repairs };
}

/* GMT/UTC 표기가 KST 변환 없이 남으면 차단한다. */
export function detectUnconvertedTime(body) {
  const text = String(body || "");
  const blockers = [];
  if (/\b(GMT|UTC)\b/.test(text) && !/(KST|한국\s*시간)/.test(text)) {
    blockers.push("시각 변환: GMT/UTC 시각이 KST(한국 시간)와 연도로 변환되지 않았습니다.");
  }
  return blockers;
}

export function convertUtcToKst(year, month, day, hour, minute = 0) {
  const utc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  const kst = new Date(utc + 9 * 60 * 60 * 1000);
  const h = kst.getUTCHours();
  const ampm = h < 12 ? "오전" : "오후";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const min = kst.getUTCMinutes() ? ` ${kst.getUTCMinutes()}분` : "";
  return `${kst.getUTCFullYear()}년 ${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일 ${ampm} ${hour12}시${min}(KST)`;
}

/* 독자 질문: 찬반·의견형만 허용한다. */
const OPINION_QUESTION_RE = /(보는가|보나요|보십니까|보시는지|생각|판단|기대|참여하겠|참여할|구매하겠|구매할|결정하겠|살 만|가치가 있|도움이 되|긍정적|찬성|반대|선호|선택하겠|바꿀 수 있을까|바꿀 것으로|영향을 미칠 것으로|성공할 것으로|돌아올 것으로|필요하다고|적절하다고|적당하다고|만족|어땠을까|어땠을까요|어떨까|마음에 드|나은가|나을까|유리할까|유리할까요|바람직|괜찮|좋을까|좋겠|될 수 있을 것인가|대안이 될 수)/;
const FACT_QUESTION_RE = /(언제|어디서|어디에|누가|무엇인가|무엇을|얼마|몇\s|받을 수 있는가|얻을 수 있는가|가능한가|진행되는가|시작되는가|종료되는가|끝나는가|공개됐는가|발표됐는가|포함되는가|적용되는가)/;
export function isOpinionQuestion(question) {
  const q = String(question || "").trim();
  if (!q.endsWith("?")) return false;
  if (OPINION_QUESTION_RE.test(q)) return true;
  if (FACT_QUESTION_RE.test(q)) return false;
  // 의견 표지가 없는 평서 의문은 사실 확인으로 본다.
  return false;
}
export function readerQuestionBlockers(body) {
  const blockers = [];
  const section = String(body || "").match(/^#{1,6}\s*독자\s*판단\s*$([\s\S]*?)(?=^#{1,6}\s|\s*$)/m)?.[1] || "";
  const lines = section.split("\n").map((l) => l.trim()).filter(Boolean);
  const question = [...lines].reverse().find((l) => l.length <= 200 && (l.endsWith("?") || l.endsWith("？")));
  if (question && !isOpinionQuestion(question.replace(/？$/, "?"))) {
    blockers.push(`독자 질문: 사실 확인형 질문입니다. 찬반·의견형으로 바꾸거나 지우세요: ${question}`);
  }
  return blockers;
}

/* 캡션 템플릿 문자열. 장면을 말하지 않는 채우기 캡션은
   조립·수리·게이트가 모두 같은 정규식으로 버리거나 막는다. */
export const TEMPLATE_CAPTION_RE = /(관련\s*(자료|보도)\s*사진|자료 사진|보도 사진|함께 공개된 자료|관련해 공개된 자료|맥락의 자료|공식 자료 사진|장면을 담은 공식 자료|업데이트와 관련해 공개된|출시와 관련해 공개된|관련 수치를 보여주는 자료|초기 반응을 다룬 보도|팬들의 반응을 전한 보도|우려와 반응을 다룬 보도|차이점을 비교한 자료|출연진과 등장인물을 보여주는 사진)/;
export function isTemplateCaption(caption) {
  return TEMPLATE_CAPTION_RE.test(String(caption || ""));
}
export function stripTemplateCaption(caption) {
  const c = String(caption || "").trim();
  return isTemplateCaption(c) ? "" : c;
}
