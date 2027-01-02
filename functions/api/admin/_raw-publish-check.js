import { validateImageGate } from "./_image-pipeline.js";
import {
  bodyCharRange, decideArticleFormat, detectUnconvertedTime,
  detectUnsupportedExpansion, readerQuestionBlockers, validateRequiredEntities,
} from "./_checklist.js";
/* 생 발행 조건 (2026-12-27 사용자 지시, 2026-12-30 체크리스트).
   SEO 기본, 포맷별 본문 분량(단신 400~700자, 장문 3,000자 이상),
   이미지와 캡션·출처, 팩트체크, 필수 엔티티, 근거 없는 확장
   금지, KST 변환, 의견형 독자 질문을 본다. 품질 점수·사람
   승인은 발행 경로에 없다. */

export function proseCharsRaw(body) {
  let inSources = false;
  const lines = [];
  for (const raw of String(body || "").replace(/```[\s\S]*?```/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) { inSources = /^(출처|원본 출처|참고 자료)$/.test(line.replace(/^#+\s*/, "").trim()); continue; }
    if (inSources || line.startsWith("|") || line.startsWith(">") || line.startsWith("---")) continue;
    if (/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/.test(line)) continue;
    if (line.includes("이미지 출처") || line.startsWith("출처:") || line.startsWith("*출처")) continue;
    lines.push(line.replace(/(?<!!)\[([^\]]*)\]\(https?:\/\/[^)\s]+\)/g, "$1").replace(/https?:\/\/[^\s)"'<>]+/g, "").replace(/[*_`]/g, ""));
  }
  return lines.join(" ").replace(/\s+/g, " ").trim().length;
}

export function bodyImages(body) {
  const images = [];
  const lines = String(body || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/);
    if (!m) continue;
    const next = (lines[i + 1] || "") + " " + (lines[i + 2] || "");
    images.push({ alt: m[1], url: m[2], caption: next });
  }
  return images;
}

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "news", "game", "games", "series", "official", "update", "release"]);
export function slugTokens(value) {
  return String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));
}

/* 슬러그가 주제와 하나도 겹치지 않으면 주제에서 다시 만든다.
   id=55 해리 포터 기사에 javascript-replace-all-characters가
   붙은 사고 재발 방지. */
const KO_ALIAS = [["해리 포터", "harry potter"], ["해리포터", "harry potter"], ["파이널 판타지", "final fantasy"], ["아크 레이더스", "arc raiders"], ["레고", "lego"]];
export function contextTokens(value) {
  let text = String(value || "");
  for (const [ko, en] of KO_ALIAS) text = text.split(ko).join(" " + en + " ");
  return [...new Set(slugTokens(text))];
}
export function resolveSlug(slug, topic, title, context = "") {
  const clean = String(slug || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  // 후보 주제가 비어 있어도 제목·요약·태그·게임명 맥락으로 교정한다.
  // id=55는 주제 토큰이 비어 옛 슬러그 파일이 그대로 복원됐다.
  const topicTokens = contextTokens(topic);
  const allTokens = [...new Set([...topicTokens, ...contextTokens(title), ...contextTokens(context)])];
  if (clean && slugTokens(clean).some((t) => allTokens.includes(t))) return clean;
  const basis = topicTokens.length ? topicTokens : allTokens;
  if (basis.length) return basis.slice(0, 8).join("-");
  return clean || "metaspec-article";
}

export function checkRawPublish(article, claims = [], topic = "", context = "", checklist = {}) {
  const blockers = [];
  const title = String(article?.title || "").trim();
  const description = String(article?.summary || article?.subtitle || "").trim();
  const body = String(article?.body_markdown || "");
  const slug = resolveSlug(article?.slug, topic, title, [description, context, article?.tags_json || ""].join(" "));
  if (title.length < 10) blockers.push("SEO: 제목이 없거나 너무 짧습니다.");
  if (description.length < 30) blockers.push("SEO: 설명(description)이 없거나 너무 짧습니다.");
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) blockers.push("SEO: 슬러그 형식이 올바르지 않습니다: " + slug);
  let metadataEarly = {};
  try { metadataEarly = JSON.parse(article?.metadata_json || "{}"); } catch { metadataEarly = {}; }
  const format = decideArticleFormat({
    format: checklist.format || article?.format || metadataEarly.format,
    sourceText: checklist.sourceText || metadataEarly.sourceText || "",
    sourceWords: checklist.sourceWords ?? metadataEarly.sourceWordCount,
    category: article?.category || "",
  });
  const [bodyMin, bodyMax] = bodyCharRange(format);
  const prose = proseCharsRaw(body);
  if (prose < bodyMin) {
    blockers.push(format === "brief"
      ? `글자수: 단신 본문 산문 ${prose}자로 400자에 못 미칩니다.`
      : `글자수: 본문 산문 ${prose}자로 3,000자에 못 미칩니다.`);
  }
  if (bodyMax !== null && prose > bodyMax) {
    blockers.push(`글자수: 단신 본문 산문 ${prose}자로 700자를 넘습니다. 짧은 공지를 장문으로 부풀리지 마세요.`);
  }
  const images = bodyImages(body);
  /* 화면은 본문 첫 장을 대표로 올리고 본문 복사본을 지우므로
     본문 1장이면 화면에서 본문 이미지가 0장이 된다. */
  if (images.length < 2) blockers.push(`이미지: 본문 이미지가 ${images.length}장입니다. 2장 이상 필요합니다.`);
  let metadata = {};
  try { metadata = JSON.parse(article?.metadata_json || "{}"); } catch { metadata = {}; }
  blockers.push(...validateImageGate({
    body,
    coverImage: article?.cover_image || article?.coverImage || metadata.coverImage || metadata.cover_image || "",
    appId: metadata.appId || metadata.steamAppId || article?.appId || 0,
  }));
  for (const img of images) {
    if (!/[가-힣]/.test(img.caption) || !img.caption.includes("이미지 출처")) {
      blockers.push("이미지: 한국어 캡션·출처 표기가 없는 이미지가 있습니다: " + img.url);
      break;
    }
  }
  const entities = checklist.entities || metadata.entities || metadataEarly.entities || {
    gameKo: metadata.gameKo || metadataEarly.gameKo,
    gameEn: metadata.gameEn || metadata.game || metadataEarly.gameEn || metadataEarly.game,
    developer: metadata.developer || metadataEarly.developer,
    eventName: metadata.eventName || metadataEarly.eventName,
    periodKst: metadata.eventPeriodKst || metadata.periodKst || metadataEarly.eventPeriodKst,
    year: metadata.year || metadataEarly.year,
  };
  blockers.push(...validateRequiredEntities(
    { ...article, slug, tags: (() => { try { return JSON.parse(article?.tags_json || "[]"); } catch { return article?.tags || []; } })() },
    entities,
  ));
  blockers.push(...detectUnsupportedExpansion(body, checklist.sourceText || metadata.sourceText || metadataEarly.sourceText || ""));
  blockers.push(...detectUnconvertedTime(body));
  blockers.push(...readerQuestionBlockers(body));
  if (!claims.length) blockers.push("팩트체크: 핵심 주장 검증 결과가 없습니다.");
  const falseClaims = claims.filter((c) => c.verification_status === "false").length;
  const disputed = claims.filter((c) => c.verification_status === "disputed").length;
  if (falseClaims) blockers.push(`팩트체크: 거짓으로 판정된 핵심 주장이 ${falseClaims}건 있습니다.`);
  if (disputed) blockers.push(`팩트체크: 논쟁 중인 핵심 주장이 ${disputed}건 있습니다.`);
  return { ok: blockers.length === 0, blockers, slug, prose, format, imageCount: images.length };
}
