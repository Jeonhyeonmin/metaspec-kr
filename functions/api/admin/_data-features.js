/* 게시물 데이터 기능(frontmatter 위젯) 메타데이터.
   기사 상세 페이지는 metrics·appId·priceKrw·steamPositiveRate·poll 등
   frontmatter 필드가 있어야 데이터 위젯을 보여준다. 예전에는 AI 출력
   스키마에도, articles 테이블에도, 발행 frontmatter에도 이 필드가
   없어 초안으로 발행된 글은 데이터 기능이 전부 비어 있었다.
   이제 재료 단계의 결정적 수집(스팀·원문 수치)과 AI의 문맥 선택
   (data_features)을 articles.metadata_json에 모아 발행 때 그대로
   frontmatter로 내보낸다. 확인되지 않은 값은 만들지 않는다. */

const STR_FIELDS = ["game", "engine", "developer", "publisher", "koreanSupport", "drm", "steamDeck", "gamepad", "subscription", "releaseDate", "specScore", "steamDeckStatus", "steamDeckNote", "refundWindowStatus", "maintenanceEnd", "leaker_name", "rumorSource", "claim_summary"];
const NUM_FIELDS = { appId: [1, 1e9], steamAppId: [1, 1e9], priceKrw: [0, 1e8], avgPlaytimeHours: [0, 1e5], criticScore: [0, 100], steamPositiveRate: [0, 100], credibility_score: [0, 100], rumor_score: [0, 100] };
const ENUM_FIELDS = {
  evidence_level: ["evidence", "reviewing", "low"],
  verification_status: ["unconfirmed", "confirmed", "debunked"],
  aiDisclosure: ["none", "partial", "heavy", "undisclosed"],
};

const cleanStr = (v, max = 200) => {
  const s = String(v ?? "").trim();
  return s ? s.slice(0, max) : null;
};
const cleanNum = (v, [min, max]) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const cleanRate = (v) => cleanNum(v, [0, 100]);

function cleanMetrics(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const m of raw) {
    const label = cleanStr(m?.label, 40);
    const value = cleanStr(m?.value, 60);
    if (!label || !value) continue;
    if (out.some((x) => x.label === label || x.value === value)) continue;
    out.push({ label, value });
    if (out.length >= 4) break;
  }
  return out.length ? out : null;
}

function cleanArrayOf(raw, fields, max = 12) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = {};
    let ok = true;
    for (const [key, kind] of Object.entries(fields)) {
      const v = item[key];
      if (kind === "str") { const s = cleanStr(v, 300); if (!s) { ok = false; break; } row[key] = s; }
      else if (kind === "str?") { const s = cleanStr(v, 300); if (s) row[key] = s; }
      else if (kind === "rate") { const n = cleanRate(v); if (n === null) { ok = false; break; } row[key] = n; }
      else if (kind === "rate?") { const n = cleanRate(v); if (n !== null) row[key] = n; }
      else if (kind === "num") { const n = cleanNum(v, [-1e9, 1e9]); if (n === null) { ok = false; break; } row[key] = n; }
    }
    if (ok) out.push(row);
    if (out.length >= max) break;
  }
  return out.length ? out : null;
}

function cleanObject(raw, fields) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [key, kind] of Object.entries(fields)) {
    const v = raw[key];
    if (kind === "str") { const s = cleanStr(v, 300); if (!s) return null; out[key] = s; }
    else if (kind === "str?") { const s = cleanStr(v, 300); if (s) out[key] = s; }
    else if (kind === "num") { const n = cleanNum(v, [-1e9, 1e9]); if (n === null) return null; out[key] = n; }
    else if (kind === "num?") { const n = cleanNum(v, [-1e9, 1e9]); if (n !== null) out[key] = n; }
    else if (kind === "rate?") { const n = cleanRate(v); if (n !== null) out[key] = n; }
  }
  return Object.keys(out).length ? out : null;
}

/* AI·재료가 준 값을 content.config 스키마에 맞는 것만 남긴다.
   범위를 벗어나거나 형태가 틀린 값은 버려 빌드가 깨지지 않게 한다. */
export function sanitizeDataFeatures(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const key of STR_FIELDS) { const s = cleanStr(src[key]); if (s) out[key] = s; }
  for (const [key, range] of Object.entries(NUM_FIELDS)) { const n = cleanNum(src[key], range); if (n !== null) out[key] = key.includes("ppId") ? Math.round(n) : n; }
  for (const [key, allowed] of Object.entries(ENUM_FIELDS)) { if (allowed.includes(src[key])) out[key] = src[key]; }
  const metrics = cleanMetrics(src.metrics); if (metrics) out.metrics = metrics;
  const matchTags = Array.isArray(src.matchTags) ? src.matchTags.map((t) => cleanStr(t, 40)).filter(Boolean).slice(0, 8) : null;
  if (matchTags?.length) out.matchTags = matchTags;
  const patchHistory = cleanArrayOf(src.patchHistory, { version: "str", date: "str", summary: "str", positiveRate: "rate?" });
  if (patchHistory) out.patchHistory = patchHistory;
  const patchDelta = cleanArrayOf(src.patchDelta, { label: "str", date: "str", avgFps: "num", positiveRate: "rate", note: "str?" });
  if (patchDelta) out.patchDelta = patchDelta;
  const sentimentSplit = cleanArrayOf(src.sentimentSplit, { bucket: "str", positiveRate: "rate", focus: "str?" });
  if (sentimentSplit) out.sentimentSplit = sentimentSplit;
  const completionFunnel = cleanArrayOf(src.completionFunnel, { stage: "str", rate: "rate", note: "str?" });
  if (completionFunnel) out.completionFunnel = completionFunnel;
  const claimAudits = cleanArrayOf(src.claimAudits, { claim: "str", promisedAt: "str", verdict: "str", evidence: "str", verifiedAt: "str" });
  if (claimAudits) {
    const valid = claimAudits.filter((c) => ["이행", "부분 과장", "미달", "출시 후 변경"].includes(c.verdict));
    if (valid.length) out.claimAudits = valid;
  }
  const priceHistory = cleanObject(src.priceHistory, { regularPrice: "num", currentPrice: "num", lowestPrice: "num", currency: "str?" });
  if (priceHistory) out.priceHistory = priceHistory;
  const steamReviewRadar = cleanObject(src.steamReviewRadar, { overallPositive: "rate?", recentPositive: "rate?", negativeUnder2h: "rate?", negativeOver50h: "rate?", totalReviews: "num?" });
  if (steamReviewRadar) out.steamReviewRadar = steamReviewRadar;
  const pcPortScorecard = cleanObject(src.pcPortScorecard, { shaderStutter: "str", upscaling: "str", displaySupport: "str", stability: "str" });
  if (pcPortScorecard) out.pcPortScorecard = pcPortScorecard;
  const ownershipSpec = cleanObject(src.ownershipSpec, { drm: "str", alwaysOnline: "str", antiCheat: "str", familyShareAndLoc: "str" });
  if (ownershipSpec) {
    const warnings = Array.isArray(src.ownershipSpec.warnings) ? src.ownershipSpec.warnings.map((w) => cleanStr(w, 200)).filter(Boolean).slice(0, 6) : [];
    out.ownershipSpec = warnings.length ? { ...ownershipSpec, warnings } : ownershipSpec;
  }
  const specMetrics = cleanObject(src.specMetrics, { approvalRate: "str", optimizationTier: "str", playtimeValue: "str", targetPlayer: "str" });
  if (specMetrics) out.specMetrics = specMetrics;
  const reviewBombNote = cleanObject(src.reviewBombNote, { dateRange: "str", reason: "str", adjustedPositiveRate: "rate?" });
  if (reviewBombNote && reviewBombNote.adjustedPositiveRate !== undefined) out.reviewBombNote = reviewBombNote;
  if (src.fpsCheatSheet && typeof src.fpsCheatSheet === "object") {
    const preset = cleanStr(src.fpsCheatSheet.recommendedPreset, 120);
    const options = cleanArrayOf(src.fpsCheatSheet.options, { setting: "str", change: "str", gainPercent: "num" });
    if (preset && options) out.fpsCheatSheet = { recommendedPreset: preset, options };
  }
  if (src.subscriptionInfo && typeof src.subscriptionInfo === "object") {
    const services = Array.isArray(src.subscriptionInfo.services) ? src.subscriptionInfo.services.map((s) => cleanStr(s, 60)).filter(Boolean).slice(0, 6) : [];
    const monthly = cleanNum(src.subscriptionInfo.monthlyPriceKrw, [1, 1e7]);
    const buy = cleanNum(src.subscriptionInfo.buyPriceKrw, [1, 1e8]);
    if (services.length && monthly !== null) out.subscriptionInfo = { services, monthlyPriceKrw: monthly, ...(buy !== null ? { buyPriceKrw: buy } : {}) };
  }
  if (Array.isArray(src.reactions)) {
    const reactions = src.reactions.map((r) => cleanStr(r, 40)).filter(Boolean);
    if (reactions.length === 3) out.reactions = reactions;
  }
  if (src.poll && typeof src.poll === "object") {
    const question = cleanStr(src.poll.question, 160);
    const options = Array.isArray(src.poll.options) ? src.poll.options.map((o) => cleanStr(o, 60)).filter(Boolean) : [];
    if (question && options.length === 2) out.poll = { question, options };
  }
  if (out.appId && !out.steamAppId) out.steamAppId = out.appId;
  if (out.steamAppId && !out.appId) out.appId = out.steamAppId;
  return out;
}

export function parseArticleMetadata(article) {
  try {
    const parsed = JSON.parse(article?.metadata_json || "{}");
    return sanitizeDataFeatures(parsed);
  } catch { return {}; }
}

/* 뒤 값이 앞 값을 덮되 metrics는 합쳐서 4개까지 채운다. */
export function mergeDataFeatures(base, extra) {
  const a = sanitizeDataFeatures(base);
  const b = sanitizeDataFeatures(extra);
  const merged = { ...a, ...b };
  const metrics = cleanMetrics([...(b.metrics || []), ...(a.metrics || [])]);
  if (metrics) merged.metrics = metrics; else delete merged.metrics;
  return merged;
}

const UNIT_LABELS = [
  [/(GB|TB)$/i, "용량"], [/%$/, "비율"], [/명$/, "인원"], [/(달러|원)$/, "가격"],
  [/fps$/i, "프레임"], [/시간$/, "플레이 시간"], [/일$/, "기간"], [/년$/, "연도"], [/개$/, "수량"],
];
export function metricLabelFor(value) {
  const v = String(value || "").trim();
  for (const [pattern, label] of UNIT_LABELS) if (pattern.test(v)) return label;
  return "확인된 수치";
}

/* 재료 단계에서 결정적으로 채우는 데이터 기능.
   스팀 실측(가격·긍정률·한국어 지원 등)과 원문 수치, 독자 판단
   질문 기반 투표만 넣고 확인 안 된 값은 비워 둔다. */
export function deriveDataFeatures({ material, draft } = {}) {
  const derived = {};
  const steam = material?.steamData;
  if (steam && typeof steam === "object") Object.assign(derived, steam);
  const metrics = [];
  /* 가격 표가 있으면 표 자체에서 의미 있는 지표를 계산한다.
     연도·기간 같은 원문 숫자 나열은 핵심 지표가 아니다. */
  const tableRows = [];
  for (const line of String(draft?.body_markdown || "").split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
    const money = cells.map((c) => Number(c.replace(/[^0-9.]/g, ""))).filter((n) => Number.isFinite(n) && n > 0);
    if (cells.length >= 3 && money.length >= 2 && !/게임명|정가/.test(cells[0])) {
      const [regular, sale] = money;
      if (sale <= regular) tableRows.push({ name: cells[0], regular, sale, rate: Math.round((1 - sale / regular) * 100), saving: regular - sale });
    }
  }
  if (tableRows.length >= 3) {
    const totalRegular = tableRows.reduce((a, r) => a + r.regular, 0);
    const totalSale = tableRows.reduce((a, r) => a + r.sale, 0);
    metrics.push({ label: "비교 대상", value: tableRows.length + "종" });
    metrics.push({ label: "최고 할인율", value: Math.max(...tableRows.map((r) => r.rate)) + "%" });
    metrics.push({ label: "합산 할인율", value: Math.round((1 - totalSale / totalRegular) * 100) + "%" });
    metrics.push({ label: "최대 절약액", value: "$" + Math.max(...tableRows.map((r) => r.saving)).toFixed(2) });
  }
  if (derived.steamPositiveRate !== undefined) metrics.push({ label: "스팀 긍정률", value: derived.steamPositiveRate + "%" });
  if (derived.priceKrw !== undefined && derived.priceKrw > 0) metrics.push({ label: "스팀 가격", value: derived.priceKrw.toLocaleString("ko-KR") + "원" });
  if (derived.releaseDate) metrics.push({ label: "출시일", value: String(derived.releaseDate).slice(0, 30) });
  for (const m of material?.metrics || []) {
    const value = cleanStr(m?.value, 60);
    if (!value) continue;
    const label = m.label && m.label !== "확인된 수치" ? m.label : metricLabelFor(value);
    if (!metrics.some((x) => x.value === value)) metrics.push({ label, value });
    if (metrics.length >= 4) break;
  }
  /* 재료가 없는 기존 초안(게이트 재실행·수정 흐름)은 본문에 이미
     쓰인 수치에서 지표를 뽑는다. 본문에 없는 수치는 만들지 않는다. */
  if (metrics.length < 3) {
    for (const m of String(draft?.body_markdown || "").matchAll(/(\d[\d,.]*\s*(?:GB|TB|%|명|개|달러|원|fps|FPS|시간|일|년))/g)) {
      const value = m[1].replace(/\s+/g, "");
      if (!metrics.some((x) => x.value === value)) metrics.push({ label: metricLabelFor(value), value });
      if (metrics.length >= 4) break;
    }
  }
  if (metrics.length) derived.metrics = metrics.slice(0, 4);
  const body = String(draft?.body_markdown || "");
  const question = body.split("\n").map((l) => l.trim()).filter((l) => l.endsWith("?") && l.length >= 10 && l.length <= 140).pop();
  if (question) derived.poll = { question, options: ["그렇다", "아니다"] };
  derived.reactions = ["유용함", "관망 중", "아쉽다"];
  return sanitizeDataFeatures(derived);
}

/* 데이터 기능 누락을 품질 게이트 차단 사유로 잡는다.
   데이터가 정말 없는 글까지 억지 수치를 만들게 하지는 않으므로
   severity는 revise로 두고 보강 단계가 채우게 한다. */
export function dataFeatureBlockers(metadata, article = null) {
  const meta = sanitizeDataFeatures(metadata);
  const blockers = [];
  if (!meta.metrics || meta.metrics.length < 3) {
    blockers.push({ code: "data_metrics", severity: "revise", message: "핵심 지표(metrics)가 " + (meta.metrics?.length || 0) + "개뿐입니다. 확인된 수치로 3~4개를 채우세요." });
  }
  if ((meta.appId || meta.steamAppId) && meta.steamPositiveRate === undefined && meta.priceKrw === undefined) {
    blockers.push({ code: "data_steam", severity: "revise", message: "스팀 앱이 확인됐는데 긍정률·가격 데이터가 비어 있습니다." });
  }
  if (!meta.poll || !meta.reactions) {
    blockers.push({ code: "data_poll", severity: "revise", message: "독자 투표(poll)와 반응(reactions) 데이터 기능을 모두 채우세요." });
  }
  const labels = (meta.metrics || []).map((m) => m.label);
  if (new Set(labels).size !== labels.length || labels.filter((l) => /^(연도|기간|가격|확인된 수치)$/.test(l)).length >= 2) {
    blockers.push({ code: "data_metrics_quality", severity: "revise", message: "핵심 지표 라벨이 중복되거나 연도·기간 같은 일반 수치 나열입니다. 비교 대상·할인율·긍정률처럼 판단에 쓰는 지표로 바꾸세요." });
  }
  const body = String(article?.body_markdown || "");
  if (body && /^\|.*\d/m.test(body) && !/```chart/.test(body)) {
    blockers.push({ code: "data_chart", severity: "revise", message: "수치 표가 있는데 차트 데이터 기능이 없습니다. 표 수치로 chart 블록을 넣으세요." });
  }
  return blockers;
}

export async function ensureArticleMetadataColumn(db) {
  const info = await db.prepare("PRAGMA table_info(articles)").all().catch(() => null);
  const have = new Set((info?.results || []).map((r) => r.name));
  if (have.size && !have.has("metadata_json")) {
    await db.prepare("ALTER TABLE articles ADD COLUMN metadata_json TEXT").run();
  }
}

export async function saveArticleMetadata(db, articleId, features) {
  if (!db || !articleId) return null;
  await ensureArticleMetadataColumn(db);
  const row = await db.prepare("SELECT metadata_json FROM articles WHERE id = ?").bind(articleId).first().catch(() => null);
  const merged = mergeDataFeatures(parseArticleMetadata(row || {}), features);
  await db.prepare("UPDATE articles SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(JSON.stringify(merged), articleId).run();
  return merged;
}

/* 발행 frontmatter 줄. JSON 값은 YAML 부분집합이라 그대로 쓴다. */
export function frontmatterDataLines(metadata) {
  const meta = sanitizeDataFeatures(metadata);
  return Object.entries(meta).map(([key, value]) => key + ": " + JSON.stringify(value));
}
