/* 사실 검증 주장 저장 복구.
   AI가 claims를 빈 배열로 주거나 호출 자체가 실패해도, 이미 확보한
   후보·조사·출처 재료에서 검증 가능한 문장을 결정적으로 골라
   claims/claim_evidence에 남긴다. 없는 사실을 만들지는 않는다:
   출처 재료와 겹치는 주장만 supported로 두고, 나머지는 unverified다. */

import { ensureEditorialColumns, registryStatusFor } from "./agents/_editorial-contract.js";
import { normalizeSourceUrl } from "./_draft-repair.js";
import { ensureSourceId } from "./_article-sources.js";

const CLAIM_TYPES = ["fact", "statistic", "quote", "opinion", "prediction", "other"];
const STATUSES = ["unverified", "supported", "partially_true", "disputed", "false"];
const STANCES = ["supports", "contradicts", "neutral", "context"];
export const MIN_FACT_CHECK_CLAIMS = 3;

function clean(value, max = 2000) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function stripMarkdown(value) {
  return String(value || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*\|.*\|\s*$/gm, " ")
    .replace(/^\s*#{1,6}\s+.*$/gm, " ")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitClaimSentences(value) {
  const text = stripMarkdown(value);
  if (!text) return [];
  const parts = text.match(/[^.!?。]+(?:[.!?。]+|$)/g) || [text];
  return parts.map((part) => clean(part, 500)).filter(Boolean);
}

function normalized(value) {
  return clean(value).toLowerCase().replace(/[^0-9a-z가-힣]+/g, "");
}

function tokens(value) {
  const found = clean(value).toLowerCase().match(/[0-9]+(?:[.,][0-9]+)?|[a-z][a-z0-9_-]{1,}|[가-힣]{2,}/g) || [];
  const stop = new Set(["그리고", "하지만", "이번", "관련", "통해", "대한", "에서", "으로", "이다", "한다", "했다", "된다", "있다", "없다", "것으로", "the", "and", "for", "with", "that", "this"]);
  return [...new Set(found.filter((token) => !stop.has(token)))];
}

function overlapRatio(claim, evidenceText) {
  const claimTokens = tokens(claim);
  if (!claimTokens.length) return 0;
  const evidenceTokens = new Set(tokens(evidenceText));
  return claimTokens.filter((token) => evidenceTokens.has(token)).length / claimTokens.length;
}

function numericTokens(value) {
  return [...new Set(clean(value).match(/\d[\d,.]*/g) || [])];
}

function isClaimSentence(sentence) {
  const text = clean(sentence, 500);
  if (text.length < 18 || text.length > 260) return false;
  if (/[?？]\s*$/.test(text)) return false;
  if (/^(핵심 사실|왜 이슈인가|데이터로 본 차이|독자 판단|남은 확인 사항|원본 출처|이미지 출처)\b/.test(text)) return false;
  if (/확인되지 않았다|아직 공개되지 않았다|공개되지 않은 항목/.test(text) && !/\d/.test(text)) return false;
  if (/판단한다|중요하다|의미한다|기대된다|주목된다|필요하다|해야 한다/.test(text) && !/\d|발표|공개|출시|예정/.test(text)) return false;
  return /\d|발표|공개|출시|예정|밝혔|확인|기록|판매|가격|사양|지원|개발|업데이트|피드백|연기|said|announced|release|launch|sales|million/i.test(text)
    || /(다|이다|했다|된다|있다|없다|예정이다)\.?$/.test(text);
}

function claimType(text) {
  if (/["“”']/.test(text) && /밝혔|말했|전했|said/i.test(text)) return "quote";
  if (/\d/.test(text)) return "statistic";
  if (/예정|전망|계획|will|planned/i.test(text)) return "prediction";
  return "fact";
}

function sourceUrlsFrom(context) {
  const urls = [];
  const push = (value) => {
    const url = clean(value, 2000);
    if (/^https?:\/\//.test(url) && !urls.includes(url)) urls.push(url);
  };
  for (const url of context?.source_urls || context?.sourceUrls || []) push(url);
  for (const source of context?.sources || []) push(source?.source_url || source?.canonical_url || source?.url);
  for (const material of context?.source_material || context?.materials || []) push(material?.url);
  for (const source of context?.research?.sources || []) push(source?.url);
  push(context?.candidate?.url);
  return urls;
}

function evidenceTexts(context) {
  const texts = [];
  const push = (value, origin) => {
    const text = clean(stripMarkdown(value), 6000);
    if (text) texts.push({ text, origin });
  };
  for (const fact of context?.research?.key_facts || []) push(fact, "research");
  push(context?.candidate?.summary_ko, "candidate");
  push(context?.candidate?.summary, "candidate");
  push(context?.candidate?.title_ko, "candidate");
  push(context?.candidate?.title, "candidate");
  for (const material of context?.source_material || context?.materials || []) push(material?.excerpt, "source_material");
  return texts;
}

function bestEvidence(claim, texts) {
  let best = { ratio: 0, text: "", origin: "" };
  for (const item of texts) {
    const ratio = overlapRatio(claim, item.text);
    if (ratio > best.ratio) best = { ratio, ...item };
  }
  const sentences = splitClaimSentences(best.text);
  let excerpt = "";
  let excerptRatio = -1;
  for (const sentence of sentences) {
    const ratio = overlapRatio(claim, sentence);
    if (ratio > excerptRatio) { excerptRatio = ratio; excerpt = sentence; }
  }
  return { ...best, excerpt: clean(excerpt || best.text, 1000) };
}

export function extractFactCheckClaims(context = {}, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 5);
  const excluded = new Set((options.excludeTexts || []).map(normalized).filter(Boolean));
  const candidates = [];
  let order = 0;
  const add = (value, score, origin) => {
    for (const sentence of splitClaimSentences(value)) {
      if (!isClaimSentence(sentence)) continue;
      const key = normalized(sentence);
      if (!key || excluded.has(key)) continue;
      let adjusted = score;
      if (/\d/.test(sentence)) adjusted += 12;
      if (/발표|공개|출시|예정|밝혔|announced|release/i.test(sentence)) adjusted += 8;
      candidates.push({ text: sentence, score: adjusted, origin, order: order++ });
    }
  };

  for (const fact of context?.research?.key_facts || []) add(fact, 100, "research");
  add(context?.candidate?.summary_ko, 92, "candidate");
  add(context?.candidate?.summary, 90, "candidate");
  add(context?.draft?.summary || context?.article?.summary, 84, "draft_summary");
  add(context?.candidate?.title_ko, 76, "candidate_title");
  add(context?.candidate?.title, 74, "candidate_title");
  add(context?.draft?.body_markdown || context?.article?.body_markdown, 58, "draft_body");
  add(context?.draft?.title || context?.article?.title, 52, "draft_title");

  /* 핵심 주장 필터에 걸리는 문장이 부족하면 본문의 선언문이라도
     미확인 주장으로 남긴다. 주장 목록이 비어 검수자가 검증 자체를
     못 보는 상태가 더 나쁘다. supported로 부풀리지는 않는다. */
  if (candidates.length < limit) {
    for (const sentence of splitClaimSentences(context?.draft?.body_markdown || context?.article?.body_markdown)) {
      if (sentence.length < 18 || sentence.length > 260 || /[?？]\s*$/.test(sentence)) continue;
      const key = normalized(sentence);
      if (!key || excluded.has(key) || candidates.some((c) => normalized(c.text) === key)) continue;
      candidates.push({ text: sentence, score: 10, origin: "draft_body", order: order++ });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  const urls = sourceUrlsFrom(context);
  const texts = evidenceTexts(context);
  const selected = [];
  for (const candidate of candidates) {
    if (selected.length >= limit) break;
    const candidateTokens = new Set(tokens(candidate.text));
    const nearDuplicate = selected.some((item) => {
      const itemTokens = new Set(tokens(item.claim_text));
      const union = new Set([...candidateTokens, ...itemTokens]);
      const intersection = [...candidateTokens].filter((token) => itemTokens.has(token)).length;
      return union.size > 0 && intersection / union.size >= 0.82;
    });
    if (nearDuplicate) continue;

    const evidence = bestEvidence(candidate.text, texts);
    const numbers = numericTokens(candidate.text);
    const numbersInEvidence = numbers.length === 0 || numbers.every((number) => evidence.text.includes(number));
    const provenance = ["research", "candidate", "candidate_title"].includes(candidate.origin);
    const supported = urls.length > 0 && numbersInEvidence && (provenance || evidence.ratio >= 0.34);
    const url = urls[selected.length % Math.max(1, urls.length)] || "";
    selected.push({
      claim_text: candidate.text,
      claim_type: claimType(candidate.text),
      verification_status: supported ? "supported" : "unverified",
      registry_status: supported ? "VERIFIED" : "UNVERIFIED",
      notes: supported ? "출처 재료와 겹치는 주장" : "출처 재료로 확인되지 않음",
      confidence: supported ? Math.min(0.85, 0.55 + evidence.ratio * 0.3) : 0.35,
      evidence: url ? [{
        url,
        excerpt: evidence.excerpt || candidate.text,
        stance: supported ? "supports" : "context",
      }] : [],
      _origin: candidate.origin,
      _evidence_ratio: evidence.ratio,
    });
  }
  return selected;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function persistFactCheckClaims(db, articleId, claims, runId = null, allowedUrls = null) {
  /* AI가 지어 넣은 근거 URL을 그대로 저장하면 게이트 fabricated_source
     차단이 본문 수정으로도 사라지지 않는다. 허용 출처가 주어지면
     그 밖의 근거는 저장하지 않고, 변형은 등록 URL로 맞춘다. */
  const allowedByNormalized = allowedUrls && allowedUrls.size
    ? new Map([...allowedUrls].map((u) => [normalizeSourceUrl(u), u])) : null;
  await ensureEditorialColumns(db);
  let claimsInserted = 0;
  let evidenceInserted = 0;
  const sourceIdByUrl = new Map();
  const seen = new Set();
  for (const claim of claims || []) {
    const text = clean(claim?.claim_text, 2000);
    const key = normalized(text);
    if (!text || !key || seen.has(key)) continue;
    seen.add(key);
    const hash = await sha256Hex(text.trim().toLowerCase());
    let confidence = Number(claim.confidence);
    if (!Number.isFinite(confidence)) confidence = 0;
    if (confidence > 1) confidence /= 100;
    confidence = Math.min(1, Math.max(0, confidence));
    const type = CLAIM_TYPES.includes(claim.claim_type) ? claim.claim_type : "fact";
    const status = STATUSES.includes(claim.verification_status) ? claim.verification_status : "unverified";
    const registry = claim.registry_status || registryStatusFor(claim, null).registry_status;
    await db.prepare(
      "INSERT INTO claims (article_id, created_by_run_id, claim_text, normalized_claim_hash, claim_type, verification_status, confidence, registry_status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(article_id, normalized_claim_hash) DO UPDATE SET claim_type = excluded.claim_type, verification_status = excluded.verification_status, confidence = excluded.confidence, registry_status = excluded.registry_status, notes = excluded.notes, updated_at = CURRENT_TIMESTAMP",
    ).bind(articleId, runId, text, hash, type, status, confidence, registry, clean(claim.notes, 1000) || null).run();
    const row = await db.prepare("SELECT id FROM claims WHERE article_id = ? AND normalized_claim_hash = ?").bind(articleId, hash).first();
    claimsInserted += 1;
    for (const evidence of claim.evidence || []) {
      let url = clean(evidence?.url, 2000);
      if (!row?.id || !/^https?:\/\//.test(url)) continue;
      if (allowedByNormalized) {
        url = allowedByNormalized.get(normalizeSourceUrl(url)) || "";
        if (!url) continue;
      }
      const stance = STANCES.includes(evidence.stance) ? evidence.stance : "neutral";
      const excerpt = clean(evidence.excerpt, 2000) || null;
      if (!sourceIdByUrl.has(url)) {
        sourceIdByUrl.set(url, await ensureSourceId(db, { url, name: evidence.source_name || evidence.name }).catch(() => null));
      }
      const sourceId = sourceIdByUrl.get(url);
      let result;
      try {
        result = await db.prepare(
          "INSERT OR IGNORE INTO claim_evidence (claim_id, source_id, evidence_url, canonical_url, excerpt, excerpt_hash, stance) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(row.id, sourceId, url, url, excerpt, await sha256Hex(String(excerpt || url)), stance).run();
      } catch {
        /* source_id 열이 없는 옛 스키마면 열 없이 저장한다. */
        result = await db.prepare(
          "INSERT OR IGNORE INTO claim_evidence (claim_id, evidence_url, canonical_url, excerpt, excerpt_hash, stance) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(row.id, url, url, excerpt, await sha256Hex(String(excerpt || url)), stance).run();
      }
      if (sourceId) {
        await db.prepare("UPDATE claim_evidence SET source_id = ? WHERE claim_id = ? AND canonical_url = ? AND source_id IS NULL")
          .bind(sourceId, row.id, url).run().catch(() => null);
      }
      evidenceInserted += Number(result?.meta?.changes || 0);
    }
  }
  return { claimsInserted, evidenceInserted };
}

export async function countFactCheckClaims(db, articleId) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM claims WHERE article_id = ?").bind(articleId).first();
  return Number(row?.count || 0);
}

export async function ensureFactCheckClaims(db, articleId, context = {}, options = {}) {
  const minimum = Math.max(1, Number(options.minimum) || MIN_FACT_CHECK_CLAIMS);
  const before = await countFactCheckClaims(db, articleId);
  if (before >= minimum) return { before, after: before, claimsInserted: 0, evidenceInserted: 0, supplemented: 0 };
  const existing = await db.prepare("SELECT claim_text FROM claims WHERE article_id = ? ORDER BY id").bind(articleId).all();
  const claims = extractFactCheckClaims(context, {
    limit: Math.max(minimum, 5),
    excludeTexts: (existing.results || []).map((row) => row.claim_text),
  });
  const allowed = new Set(sourceUrlsFrom(context));
  const persisted = await persistFactCheckClaims(db, articleId, claims, options.runId || null, allowed.size ? allowed : null);
  const after = await countFactCheckClaims(db, articleId);
  return { before, after, ...persisted, supplemented: persisted.claimsInserted, claims };
}
