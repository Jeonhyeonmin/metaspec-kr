/* 게시물 데이터 기능(frontmatter 위젯) 메타데이터.
   기사 상세 페이지는 metrics·appId·priceKrw·steamPositiveRate·poll 등
   frontmatter 필드가 있어야 데이터 위젯을 보여준다. 예전에는 AI 출력
   스키마에도, articles 테이블에도, 발행 frontmatter에도 이 필드가
   없어 초안으로 발행된 글은 데이터 기능이 전부 비어 있었다.
   이제 재료 단계의 결정적 수집(스팀·원문 수치)과 AI의 문맥 선택
   (data_features)을 articles.metadata_json에 모아 발행 때 그대로
   frontmatter로 내보낸다. 확인되지 않은 값은 만들지 않는다. */
import { cleanReaderQuestion, numericChartRows, OPEN_QUESTION_RE, priceTableRows, readerQuestionOf, toYesNoQuestion } from "./_draft-repair.js";
import { BROKEN_QUESTION_RE } from "./_article-contract.js";

const STR_FIELDS = ["game", "engine", "developer", "publisher", "koreanSupport", "drm", "steamDeck", "gamepad", "releaseDate", "specScore", "steamDeckStatus", "steamDeckNote", "refundWindowStatus", "maintenanceEnd", "leaker_name", "rumorSource", "claim_summary"];
const NUM_FIELDS = { appId: [1, 1e9], steamAppId: [1, 1e9], priceKrw: [0, 1e8], avgPlaytimeHours: [0, 1e5], criticScore: [0, 100], steamPositiveRate: [0, 100], credibility_score: [0, 100], rumor_score: [0, 100] };
const ENUM_FIELDS = {
  evidence_level: ["evidence", "reviewing", "low"],
  verification_status: ["unconfirmed", "confirmed", "debunked"],
  aiDisclosure: ["none", "partial", "heavy", "undisclosed"],
};

/* AI가 빈 값을 "None"·"null" 같은 문자열로 채우면 그대로 저장돼
   "[None 등록작]"처럼 독자에게 노출된다(id=26). 빈 값 표기는
   저장 입구에서 없는 값으로 버린다. */
const NULLISH_RE = /^(none|null|undefined|nan|n\/a|\[object object\])$/i;
/* "확인되지 않았다"·"미공개" 같은 미확인 표기도 빈 값이다. 구독
   필드에 그대로 저장되면 "[확인되지 않았다 등록작]"처럼 독자에게
   노출된다(젤다 영화 기사). 사실 필드는 없는 값으로 버린다. */
const UNKNOWN_VALUE_RE = /^(확인되지 않았다|확인되지 않음|미확인|미공개|미정|알 수 없다|해당 없음|없음|없다|정보 없음|-)$/;
const UNKNOWN_VALUE_FIELDS = new Set(["releaseDate", "koreanSupport", "drm", "steamDeck", "steamDeckStatus", "gamepad", "engine", "developer", "publisher"]);
const cleanStr = (v, max = 200) => {
  const s = String(v ?? "").trim();
  return s && !NULLISH_RE.test(s) ? s.slice(0, max) : null;
};
const cleanNum = (v, [min, max]) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const cleanRate = (v) => cleanNum(v, [0, 100]);

/* 지표와 본문의 표기가 달라도 같은 값이면 같은 값으로 본다.
   AI가 본문에 "2026년 12월 18일"로 쓴 날짜를 지표의
   "2026-12-18"와 문자열로만 대조하면, 실제로 수정했는데도
   metric_not_in_body 차단이 영원히 남는다. 날짜·통화·한국식
   큰 단위(억/만)는 의미 단위로 정규화해 대조한다. */
function parseDateParts(value) {
  const text = String(value || "").trim();
  let m = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/)
    || text.match(/^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일$/);
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  m = text.match(/^(\d{4})[-./](\d{1,2})$/) || text.match(/^(\d{4})년\s*(\d{1,2})월$/);
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: null };
  return null;
}
function dateKey(parts) {
  return parts ? `date:${parts.year}-${parts.month}-${parts.day ?? ""}` : null;
}
function koreanDate(parts) {
  return parts.day ? `${parts.year}년 ${parts.month}월 ${parts.day}일` : `${parts.year}년 ${parts.month}월`;
}
const METRIC_UNITS = ["개 부문", "퍼센트", "%", "달러", "원", "명", "대", "장", "부", "부문", "개", "건", "종", "곳", "분", "편", "회", "위", "점", "시간", "개월", "년", "일", "주", "GB", "TB", "fps"];
function parseMetricNumber(value) {
  let text = String(value || "").trim().replace(/,/g, "").replace(/\s+/g, " ");
  text = text.replace(/\s*(돌파|이상|이하|초과|미만)$/, "").trim();
  let currency = "";
  if (/^[$]/.test(text)) { currency = "달러"; text = text.slice(1).trim(); }
  if (/^[₩]/.test(text)) { currency = "원"; text = text.slice(1).trim(); }
  const compact = text.replace(/\s+/g, "");
  const m = compact.match(/^((?:\d+(?:\.\d+)?(?:억|만|천)?)+)(개부문|퍼센트|%|달러|원|명|대|장|부|부문|개|건|종|곳|분|편|회|위|점|시간|개월|년|일|주|GB|TB|fps)?$/i);
  if (!m) return null;
  let amount = 0;
  for (const segment of m[1].matchAll(/(\d+(?:\.\d+)?)(억|만|천)?/g)) {
    amount += Number(segment[1]) * (segment[2] === "억" ? 1e8 : segment[2] === "만" ? 1e4 : segment[2] === "천" ? 1e3 : 1);
  }
  let unit = currency || (m[2] || "").toLowerCase();
  if (unit === "퍼센트") unit = "%";
  if (unit === "개부문") unit = "부문";
  return { amount, unit };
}
export function metricValueKey(value) {
  const date = parseDateParts(value);
  if (date) return dateKey(date);
  const numeric = parseMetricNumber(value);
  if (numeric) return `num:${numeric.amount}:${numeric.unit}`;
  return "text:" + String(value || "").replace(/\s+/g, "").toLowerCase();
}
function bodyMetricKeys(body) {
  const text = String(body || "");
  const keys = new Set();
  for (const m of text.matchAll(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})|(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일|(\d{4})[-./](\d{1,2})(?![-./]\d)|(\d{4})년\s*(\d{1,2})월(?!\s*\d)/g)) {
    const parts = m[1] ? { year: +m[1], month: +m[2], day: +m[3] }
      : m[4] ? { year: +m[4], month: +m[5], day: +m[6] }
      : m[7] ? { year: +m[7], month: +m[8], day: null }
      : { year: +m[9], month: +m[10], day: null };
    keys.add(dateKey(parts));
  }
  const unitPattern = METRIC_UNITS.join("|").replace(/%/g, "%");
  const numericPattern = new RegExp(`[$₩]?\\s*(?:\\d[\\d,.]*\\s*(?:억|만|천)?\\s*)+(?:${unitPattern})`, "gi");
  for (const m of text.matchAll(numericPattern)) {
    const parsed = parseMetricNumber(m[0]);
    if (parsed) keys.add(`num:${parsed.amount}:${parsed.unit}`);
  }
  return keys;
}
export function metricInBody(metric, body) {
  const value = String(metric?.value || "").trim();
  if (!value || !body) return false;
  if (bodyMetricKeys(body).has(metricValueKey(value))) return true;
  const compactBody = String(body).replace(/,/g, "").replace(/\s+/g, "").toLowerCase();
  const compactValue = value.replace(/,/g, "").replace(/\s*(돌파|이상|이하|초과|미만)$/, "").replace(/\s+/g, "").toLowerCase();
  return compactValue.length >= 2 && compactBody.includes(compactValue);
}

/* 지표 품질 불변식은 저장 입구에서 강제한다. 수리·AI·기존 저장값이
   어떤 경로로 들어와도 맨 연도·기간 같은 일반 지표가 게이트까지
   살아남아 다시 차단되는 일이 없게 한다. 구체 라벨을 일반 라벨보다
   먼저 둬 같은 값이면 구체 라벨이 남는다. */
function cleanMetrics(raw) {
  if (!Array.isArray(raw)) return null;
  const rows = [];
  for (const m of raw) {
    const label = cleanStr(m?.label, 40);
    const value = cleanStr(m?.value, 60);
    if (!label || !value || isGenericMetric({ label, value })) continue;
    /* 긍정률 0% 지표는 리뷰 표본 없는 빈 값이다. 지표 바에 올리지 않는다. */
    if (/(긍정률|평점|점수)$/.test(label) && /^0(\.0+)?\s*(%|점)?$/.test(value)) continue;
    const source = cleanStr(m?.source, 60);
    const asOf = cleanStr(m?.asOf, 40);
    rows.push({ label, value, ...(source && !UNKNOWN_VALUE_RE.test(source) ? { source } : {}), ...(asOf && !UNKNOWN_VALUE_RE.test(asOf) ? { asOf } : {}) });
  }
  rows.sort((a, b) => Number(/^(가격|비율|인원|수량|용량|프레임)$/.test(a.label)) - Number(/^(가격|비율|인원|수량|용량|프레임)$/.test(b.label)));
  const out = [];
  for (const row of rows) {
    const date = parseDateParts(row.value);
    const normalized = date && /(일|발표|공개|개봉|출시|예정)/.test(row.label)
      ? { ...row, value: koreanDate(date) }
      : row;
    if (out.some((x) => x.label === normalized.label || metricValueKey(x.value) === metricValueKey(normalized.value))) continue;
    out.push(normalized);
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
  for (const key of STR_FIELDS) {
    const s = cleanStr(src[key]);
    if (s && !(UNKNOWN_VALUE_FIELDS.has(key) && UNKNOWN_VALUE_RE.test(s))) out[key] = s;
  }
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
    const rawQuestion = cleanStr(src.poll.question, 160);
    const options = Array.isArray(src.poll.options) ? src.poll.options.map((o) => cleanStr(o, 60)).filter(Boolean) : [];
    /* 그렇다/아니다 투표에 개방형 질문이 붙은 값은 저장 입구에서
       예/아니오 형태로 맞춘다. AI 출력·옛 저장값이 어떤 경로로
       들어와도 poll_option_mismatch가 게이트까지 살아남지 않는다
       (id=27). 본문 질문도 같은 변환을 거치므로 서로 어긋나지 않는다. */
    const question = rawQuestion && options.length === 2
      && options.every((o) => /^(그렇다|아니다|예|아니오|맞다)$/.test(o.trim()))
      ? (toYesNoQuestion(rawQuestion) || rawQuestion)
      : rawQuestion;
    if (question && options.length === 2) out.poll = { question, options };
  }
  /* 구독 서비스명만 있는 값은 가격 정보가 아니다. subscription
     필드는 저장하지 않고, subscriptionInfo도 월 구독료와 구매가,
     평균 플레이타임이 모두 있어 손익 비교를 실제로 계산할 수
     있을 때만 남긴다. 그렇지 않으면 "가격 정보" 아코디언에
     구독 카탈로그 확인 같은 일반 안내만 채우기로 노출된다
     (Xbox Game Pass DLC 기사). */
  const subscriptionBuyPrice = out.subscriptionInfo?.buyPriceKrw ?? out.priceKrw ?? out.priceHistory?.currentPrice;
  if (out.subscriptionInfo && !(subscriptionBuyPrice > 0 && out.avgPlaytimeHours > 0)) delete out.subscriptionInfo;
  if (out.priceHistory && !(out.priceHistory.regularPrice > 0 && out.priceHistory.currentPrice > 0 && out.priceHistory.lowestPrice > 0)) delete out.priceHistory;
  /* 리뷰 0건 레이더와 근거 없는 긍정률 0%는 실측이 아니라 AI가
     채운 빈 값이다. 그대로 두면 0% 위젯이 데이터처럼 렌더링된다.
     스팀 앱이 확인되지 않은 글(GTA 6 등 콘솔 전용)에서는 버린다. */
  if (out.steamReviewRadar && !(out.steamReviewRadar.totalReviews > 0)) delete out.steamReviewRadar;
  /* 긍정률 0%는 리뷰 표본이 확인될 때만 실측이다. 미출시작처럼
     리뷰가 없는 게임의 0%는 빈 값이므로 appId가 있어도 버린다
     (STRANGER THAN HEAVEN 지표 바에 "스팀 긍정률 0%" 노출). */
  if (out.steamPositiveRate === 0 && !(out.steamReviewRadar?.totalReviews > 0)) delete out.steamPositiveRate;
  if (out.priceKrw === 0 && !out.appId && !out.steamAppId) delete out.priceKrw;
  /* 이미 지난 해의 "예정" 출시일은 낡은 AI 값이다. */
  const staleRelease = String(out.releaseDate || "").match(/(\d{4})년\s*예정/);
  if (staleRelease && Number(staleRelease[1]) < new Date().getFullYear()) delete out.releaseDate;
  /* 할인·행사 종료일을 출시일 필드에 넣으면 지표 바에
     "출시일 2027년 1월 4일 종료"로 그대로 노출된다(Rusty Lake
     겨울 할인 기사). 종료·마감 의미가 붙은 날짜는 출시일이
     아니므로 필드에서 버리고, 본문 추출이 할인 종료일 지표로
     다시 만든다. */
  if (out.releaseDate && /(종료|마감|까지|할인|세일|행사|이벤트|점검|무료\s*배포)/.test(String(out.releaseDate))) delete out.releaseDate;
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

/* 연도·기간·확인된 수치 같은 일반 라벨 지표는 판단 근거가 아니므로
   병합 때 버린다. 이미 저장된 초안(id=22)에 이런 지표가 들어 있어도
   게이트 수리에서 본문 기반 지표로 교체돼야 차단이 풀린다. */
/* 라벨과 값의 의미가 어긋난 지표는 판단 근거가 아니라 오보다.
   "출시일 2027년 1월 4일 종료"(할인 종료일), "할인율 2만 원"처럼
   AI가 날짜·수치를 엉뚱한 라벨에 붙인 값을 저장 입구와 게이트가
   같은 기준으로 버린다. 수리가 만든 값을 게이트가 다시 막거나,
   반대로 게이트만 통과해 독자에게 노출되는 일이 없게 한다. */
export function metricLabelMismatch(metric) {
  const label = String(metric?.label || "").trim();
  const value = String(metric?.value || "").trim();
  if (!label || !value) return false;
  const dateLabel = /(출시|개봉|발매|론칭|종료|마감|시작|개막)(일|일정|예정)?$/.test(label);
  const dateValue = /(\d{4}년|\d{4}[-./]\d{1,2}|분기|반기)/.test(value);
  /* 출시·개봉 라벨에 종료·마감·할인 의미의 값이 붙으면 오분류다. */
  if (/(출시|개봉|발매|론칭)/.test(label) && /(종료|마감|까지|할인|세일|행사|이벤트|점검)/.test(value)) return true;
  if (/(종료|마감)/.test(label) && /(출시|개봉|발매|론칭)/.test(value)) return true;
  /* 날짜 라벨인데 값이 날짜가 아니거나, 비율 라벨인데 %가 아니면
     라벨이 값을 설명하지 못한다. */
  if (dateLabel && !dateValue) return true;
  if (/(할인율|긍정률|점유율|증가율|감소율|응답률|성장률)$/.test(label) && !/%|퍼센트/.test(value)) return true;
  if (/(판매량|동접|이용자|구독자|리뷰 수)$/.test(label) && /%$/.test(value)) return true;
  if (/(가격|할인가|정가|절약액|매출액)$/.test(label) && dateValue) return true;
  return false;
}

export function isGenericMetric(metric) {
  const label = String(metric?.label || "").trim();
  const value = String(metric?.value || "").trim();
  if (metricLabelMismatch(metric)) return true;
  /* 증가율·가격 수준·비율처럼 대상이 없는 라벨도 일반 지표다.
     "증가율 31%"만으로는 무엇이 늘었는지 알 수 없고, 현지화 예시
     문구("2만 원 이하")가 가격 수준 지표로 새어 들어간 사례가 있다. */
  if (/^(연도|기간|날짜|확인된 수치|증가율|감소율|가격 수준|가격|비율|인원|수량|건수|용량|프레임|순위|평점|개발사|제작사|퍼블리셔|배급사)$/.test(label)) return true;
  /* 발표일·공개일은 사건 시점일 뿐 독자 판단 지표가 아니다.
     지표로 올리면 AI가 그 날짜를 섹션마다 반복해 본문을 채운다
     (id=26). 출시일·개봉일처럼 독자 일정과 닿은 날짜만 남긴다. */
  if (/^(발표일|공개일|보도일)$/.test(label)) return true;
  /* 출처·기준 시점·교차 출처 수는 기사 작성 메타데이터이지 독자
     판단 지표가 아니다. 지표 개수를 채우려고 표의 출처·기준
     열을 지표로 올린 사례가 있다(젤다 영화 기사: "방송 일정
     출처 유로게이머 외 3개사", "방송 일정 기준 시점"). 인터뷰·
     발표·공개 날짜 라벨도 사건 시점이라 같은 이유로 버린다. */
  if (/(출처|기준\s*시점|보도\s*기준)$/.test(label)) return true;
  if (/^(교차 출처|출처 수|보도 매체 수)$/.test(label)) return true;
  if (/(인터뷰|발표|공개|보도)(일|\s*날짜)$/.test(label)) return true;
  /* "2026" 맨 연도도 "2026년"과 같은 일반 수치다. 예전에는 년이
     붙은 형태만 걸러 맨 연도가 출시일 지표로 살아남았다(id=26). */
  if (/^\d{4}년?$/.test(value)) return true;
  /* "번지 경력 13년", "할인 기간 18일"처럼 대상이 있는 기간은
     판단 지표다. 대상 없는 기간 나열만 일반 지표로 본다. */
  return /^\d+(일|개월|주|년)$/.test(value) && !/(경력|근무|개발 기간|촬영 기간|제작 기간|할인 기간|행사 기간|지원 기간|플레이 시간)/.test(label);
}

/* 뒤 값이 앞 값을 덮되 metrics는 합쳐서 4개까지 채운다. */
export function mergeDataFeatures(base, extra) {
  const a = sanitizeDataFeatures(base);
  const b = sanitizeDataFeatures(extra);
  const merged = { ...a, ...b };
  const metrics = cleanMetrics([...(b.metrics || []), ...(a.metrics || [])].filter((m) => !isGenericMetric(m)));
  if (metrics) merged.metrics = metrics; else delete merged.metrics;
  return merged;
}

const UNIT_LABELS = [
  [/(GB|TB)$/i, "용량"], [/%$/, "비율"], [/명$/, "인원"], [/(달러|원)$/, "가격"],
  [/fps$/i, "프레임"], [/개$/, "수량"],
];
export function metricLabelFor(value) {
  const v = String(value || "").trim();
  for (const [pattern, label] of UNIT_LABELS) if (pattern.test(v)) return label;
  return "확인된 수치";
}

/* 본문·원문에서 판단에 쓰는 수치만 문맥 라벨과 함께 뽑는다.
   맨 연도(2026년)·날짜·기간(26일)은 단위 자체를 제외해 핵심
   지표에 들어가지 않는다. 판매량·활성 이용자·동접·긍정률·
   할인율·예상 가격처럼 문맥이 확인되는 수치를 우선한다. */
export function extractContextMetrics(text, limit = 4) {
  const body = String(text || "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  const candidates = [];
  /* 발표·공개·출시 날짜는 ISO가 아니라 본문과 같은 한국어 표기로
     지표화한다. 날짜 자체보다 사건 시점을 확인하는 값이다. */
  for (const match of body.matchAll(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일|(\d{4})-(\d{1,2})-(\d{1,2})/g)) {
    let start = match.index;
    while (start > 0 && match.index - start < 100 && !/[.\n]/.test(body[start - 1])) start--;
    let end = match.index + match[0].length;
    while (end < body.length && end - match.index < 100 && !/[.\n]/.test(body[end])) end++;
    const context = body.slice(start, end);
    /* 한 문장에 발표와 출시가 함께 있으면 날짜에 가장 가까운
       키워드로 라벨을 정한다. 예전에는 발표를 먼저 봐서
       "발표와 함께 스위치 2 버전은 2027년 3월 18일 출시"의
       출시일이 발표일로 중복 제거돼 지표가 2개로 줄었다(id=26). */
    const at = match.index - start;
    const keywords = [
      [/개봉/g, "개봉일"], [/출시|발매|론칭/g, "출시일"],
      [/발표|밝혔|공식화/g, "발표일"], [/공개/g, "공개일"],
      /* 할인·행사 종료일은 출시일이 아니다. 종료 키워드가 없으면
         AI가 releaseDate에 넣은 종료일이 출시일 지표로 살아남는다
         (Rusty Lake 겨울 할인 기사). "1월 4일까지 진행"처럼
         종료라는 단어 없이 기한만 있는 문장도 종료일로 본다. */
      [/종료|마감|까지\s*(?:진행|열린|이어|계속|운영)/g, "종료일"],
    ];
    let label = null;
    let best = Infinity;
    for (const [pattern, name] of keywords) {
      for (const hit of context.matchAll(pattern)) {
        const distance = hit.index >= at + match[0].length
          ? hit.index - (at + match[0].length)
          : at - (hit.index + hit[0].length);
        if (distance < best) { best = distance; label = name; }
      }
    }
    if (!label) continue;
    /* 발표일·공개일은 지표로 만들지 않는다. 날짜를 지표로 올리면
       본문에 같은 날짜를 반복하게 되고, 독자 판단에는 쓰이지
       않는다(id=26). 출시일·개봉일만 지표로 남긴다. */
    if (label === "발표일" || label === "공개일") continue;
    /* 전작 출시일과 스위치 2 출시일처럼 같은 라벨이 겹치면
       날짜 앞 플랫폼을 붙여 둘 다 지표로 남긴다. */
    if (label === "출시일") {
      const platforms = [...context.slice(0, at).matchAll(/(스위치 2|PS5|PS6|PlayStation 5|PlayStation 6|엑스박스|스팀)/g)];
      if (platforms.length) label = platforms[platforms.length - 1][1] + " 출시일";
    }
    /* 종료일이 속한 문단에 할인·세일 문맥이 있으면 할인 종료일로
       구체화한다. 날짜 문장 자체에는 "행사는 …까지 진행된다"처럼
       할인이라는 단어가 없을 수 있다. */
    if (label === "종료일") {
      const paraStart = body.lastIndexOf("\n\n", match.index) + 2;
      const paraEndRaw = body.indexOf("\n\n", match.index);
      const paragraph = body.slice(paraStart, paraEndRaw === -1 ? body.length : paraEndRaw);
      if (/할인|세일|무료\s*배포/.test(paragraph)) label = "할인 종료일";
    }
    const year = match[1] || match[4];
    const month = Number(match[2] || match[5]);
    const day = Number(match[3] || match[6]);
    candidates.push({ label, value: `${year}년 ${month}월 ${day}일`, score: 2, order: candidates.length });
  }
  /* 일 단위까지 정해지지 않은 개봉·출시 일정(2027년 4월 개봉)도
     독자 일정 지표다. 예전에는 일 단위 날짜만 뽑아 영화 기사
     (id=27)처럼 개봉 월만 있는 글은 지표가 2개에서 멈췄다.
     발표·공개 월은 사건 시점이라 지표로 만들지 않는다. */
  for (const match of body.matchAll(/(\d{4})년\s*(\d{1,2})월(?!\s*\d)/g)) {
    let start = match.index;
    while (start > 0 && match.index - start < 100 && !/[.\n]/.test(body[start - 1])) start--;
    let end = match.index + match[0].length;
    while (end < body.length && end - match.index < 100 && !/[.\n]/.test(body[end])) end++;
    const context = body.slice(start, end);
    const label = /종료|마감|까지\s*(?:진행|열린|이어|계속|운영)/.test(context)
      ? (/할인|세일|무료\s*배포/.test(context) ? "할인 종료일" : "종료일")
      : /개봉/.test(context) ? "개봉일"
      : /출시|발매|론칭/.test(context) ? "출시일"
      : /공개/.test(context) && /예정|공개한다|공개된다/.test(context) ? "공개 예정"
      : null;
    if (!label) continue;
    candidates.push({ label, value: `${match[1]}년 ${Number(match[2])}월`, score: 2, order: candidates.length });
  }
  /* 수치 표의 행 자체가 확인된 지표다. 표에 이미 적힌 항목·수치를
     지표로 올리면 본문과 어긋날 수 없고, 문맥 라벨 규칙이 못 잡는
     항목(교차 출처 4곳, 개봉 예정 2027년 4월)도 채워진다.
     미확인 값과 발표·공개 시점 행은 지표로 만들지 않는다. */
  {
    const lines = body.split("\n");
    const splitCells = (line) => line.split("|").map((c) => c.trim())
      .filter((c, idx, arr) => !(idx === 0 && c === "") && !(idx === arr.length - 1 && c === ""));
    for (let i = 0; i + 1 < lines.length; i++) {
      if (!lines[i].trim().startsWith("|") || !/^\|?[\s:|-]+\|/.test(lines[i + 1].trim())) continue;
      const headers = splitCells(lines[i]).map((c) => c.replace(/\*+/g, "").trim());
      for (let j = i + 2; j < lines.length && lines[j].trim().startsWith("|"); j++) {
        const cells = splitCells(lines[j]);
        if (cells.length < 2) continue;
        const rowLabel = cells[0].replace(/\*+/g, "").trim().slice(0, 40);
        if (!rowLabel || /(발표|공개|보도)(일| 시점)?$/.test(rowLabel)) continue;
        /* 수치가 두 번째 열이 아니라 비고 열에 있는 표도 있다.
           행의 모든 셀에서 수치를 찾고, 라벨은 행 항목에 열
           제목을 붙여 어느 수치인지 알 수 있게 한다(id=27 재발). */
        for (let col = 1; col < cells.length; col++) {
          /* 출처·기준 시점 열은 지표가 아니다. 이 열까지 지표로
             올리면 "방송 일정 출처" 같은 메타 지표가 생긴다. */
          if (/^(출처|기준\s*시점|보도\s*기준|매체)$/.test((headers[col] || "").trim())) continue;
          const cell = cells[col].replace(/\*+/g, "").trim();
          if (!/\d/.test(cell)) continue;
          if (/^(확인되지 않았다|미공개|미정|알 수 없다|해당 없음|없다|-)$/.test(cell)) continue;
          const token = cell.length <= 30 ? cell
            : cell.match(/\d[\d,.]*\s*(?:억|만|천)?\s*(?:개\s*부문|대|장|부|명|개|건|종|곳|%|달러|원|위|점|시간|분|편|회|개월|년)/)?.[0]?.trim();
          if (!token) continue;
          const header = (headers[col] || "").slice(0, 20);
          const label = (col === 1 || !header || /^(수치|값|내용|비고|기준)$/.test(header)
            ? rowLabel : `${rowLabel} ${header}`).slice(0, 40);
          if (isGenericMetric({ label, value: token })) continue;
          candidates.push({ label, value: token, score: 2, order: candidates.length });
        }
      }
    }
  }
  const pattern = /(\d[\d,.]*\s*(?:억|만|천)?(?:\s*\d[\d,.]*\s*(?:만|천))?\s*(?:개\s*부문|개\s*카테고리|대|장|부|명|개|건|종|곳|%|퍼센트|달러|원|GB|TB|fps|FPS|위|점|시간|분|편|회|개월|주|년))/g;
  for (const match of body.matchAll(pattern)) {
    const raw = match[1].replace(/\s+/g, " ").trim();
    const tail = body.slice(match.index + match[0].length, match.index + match[0].length + 5);
    const qualifier = tail.match(/^\s*(이상|이하|돌파|초과|미만)/)?.[1];
    const value = raw + (qualifier ? " " + qualifier : "");
    /* 수치가 속한 문장(또는 줄)만 문맥으로 본다. */
    let start = match.index;
    while (start > 0 && match.index - start < 140 && !/[.\n]/.test(body[start - 1])) start--;
    let end = match.index + match[0].length;
    while (end < body.length && end - match.index < 140 && !/[.\n]/.test(body[end])) end++;
    const context = body.slice(start, end);
    const unit = raw.match(/(개\s*부문|개\s*카테고리|대|장|부|명|개|건|종|곳|%|퍼센트|달러|원|GB|TB|fps|FPS|위|점|시간|분|편|회|개월|주|년)$/i)[1].replace(/\s+/g, "").replace("퍼센트", "%");
    let label = null;
    let score = 1;
    /* "500만 장을 넘겼다"처럼 판매라는 단어가 없어도 장·부는
       게임 판매 부수 단위다. 단위만으로 판매량으로 본다. */
    if ((/판매|팔렸|출하|다운로드/.test(context) && /^(대|개|장|부)$/.test(unit)) || /^(장|부)$/.test(unit)) { label = /누적/.test(context) ? "누적 판매량" : "판매량"; score = 3; }
    else if (/활성 이용자|월간 활성|MAU/i.test(context) && unit === "명") { label = "활성 이용자"; score = 3; }
    else if (/동시 접속|동접/.test(context) && unit === "명") { label = /최고|최대/.test(context) ? "최고 동접" : "동접"; score = 3; }
    else if (/구독자/.test(context) && unit === "명") { label = "구독자 수"; score = 3; }
    else if (/응답자/.test(context) && unit === "명") { label = /GDC/.test(context) ? "GDC 조사 응답자" : "조사 응답자"; score = 3; }
    else if (/이용자|플레이어|유저/.test(context) && unit === "명") { label = "이용자 수"; score = 2; }
    /* 롱리스트는 최종 후보 확정 전 단계다. "후보 부문"으로 뭉개면
       수상 단계가 부풀려진다(id=26 BAFTA 10개 부문). */
    else if ((unit === "개부문" || unit === "개카테고리" || unit === "곳") && /후보|부문|카테고리|롱리스트/.test(context)) { label = /BAFTA/i.test(context) ? (/롱리스트/.test(context) ? "BAFTA 롱리스트" : "BAFTA 후보 부문") : (/롱리스트/.test(context) ? "롱리스트" : "후보 부문"); score = 3; }
    else if (unit === "년" && /경력|근무/.test(context)) { label = "경력"; score = 2; }
    else if (unit === "년" && /개발 기간|개발에|제작 기간/.test(context)) { label = "개발 기간"; score = 2; }
    else if (/^(%|퍼센트)$/.test(unit) && /부정|우려/.test(context)) { label = "AI 부정적 영향 우려"; score = 3; }
    else if (/^(%|퍼센트)$/.test(unit) && /업무.*AI|AI.*활용|생성형 AI.*사용/.test(context)) { label = "GDC 업무 내 AI 활용"; score = 3; }
    else if (/^(%|퍼센트)$/.test(unit) && /긍정/.test(context)) { label = /응답/.test(context) ? "긍정 응답률" : "긍정률"; score = 3; }
    else if (unit === "%" && /할인/.test(context)) { label = "할인율"; score = 3; }
    else if (unit === "%" && /점유/.test(context)) { label = "점유율"; score = 3; }
    else if (unit === "%" && /증가|상승|성장/.test(context)) { label = /지출/.test(context) ? "게임 지출 증가율" : /매출/.test(context) ? "매출 증가율" : /판매/.test(context) ? "판매 증가율" : null; score = 2; }
    else if (unit === "%" && /감소|하락/.test(context)) { label = /지출/.test(context) ? "게임 지출 감소율" : /매출/.test(context) ? "매출 감소율" : null; score = 2; }
    else if (/^(달러|원)$/.test(unit) && /예상|전망/.test(context)) { label = "예상 가격"; score = 3; }
    else if (/^(달러|원)$/.test(unit) && /할인가|세일 가격/.test(context)) { label = "할인가"; score = 2; }
    else if (/^(달러|원)$/.test(unit) && /정가|판매 가격|게임 가격/.test(context)) { label = "게임 가격"; score = 2; }
    else if (/^(달러|원)$/.test(unit) && /매출/.test(context)) { label = "매출액"; score = 2; }
    /* 가격 수준 같은 대상 없는 라벨은 만들지 않는다. 현지화 예시
       문구의 원화 문턱이 지표로 새어 들어가는 경로였다. */
    else if (unit === "건" && /리뷰/.test(context)) { label = "리뷰 수"; score = 3; }
    else if (unit === "곳" && /상영|극장|영화관/.test(context)) { label = "상영관 수"; score = 2; }
    else if (unit === "편" && /영화|작품|시리즈|후속작|속편/.test(context)) { label = "영화 편수"; score = 2; }
    else if ((unit === "개월" || unit === "주") && /촬영|제작|개발/.test(context)) { label = /촬영/.test(context) ? "촬영 기간" : "제작 기간"; score = 2; }
    else if (unit === "위" && /순위|랭킹|차트|매출/.test(context)) { label = "차트 순위"; score = 2; }
    else if (unit === "점" && /평점|점수|메타스코어/.test(context)) { label = "리뷰 평점"; score = 2; }
    else if (unit === "시간" && /플레이|평균|소요/.test(context)) { label = "플레이 시간"; score = 2; }
    else if (unit === "분" && /예고편/.test(context)) { label = "예고편 길이"; score = 2; }
    else if (unit === "분" && /상영|러닝타임/.test(context)) { label = "상영 시간"; score = 2; }
    else if (/^(GB|TB)$/i.test(unit) && /용량|설치|저장/.test(context)) { label = "설치 용량"; score = 2; }
    else if (/^fps$/i.test(unit)) { label = "평균 프레임"; score = 2; }
    /* 문맥이 확인되지 않은 맨 수치는 지표로 만들지 않는다. */
    if (!label) continue;
    /* PS5 누적 판매량처럼 대상이 문맥에 있으면 라벨에 붙인다.
       수치와 가장 가까운 플랫폼 표기를 고른다. */
    if (/^(누적 판매량|판매량|활성 이용자|예상 가격)$/.test(label)) {
      const at = match.index - start;
      /* 수치 뒤에 나오는 다음 항목의 플랫폼(예: PS5 판매량 뒤 PS Plus
         이용자)을 붙이지 않는다. 수치 앞에 있는 표기만 대상으로 본다. */
      const platforms = [...context.matchAll(/(PS Plus|PS5|PS6|PlayStation 5|PlayStation 6|스위치 2|스팀)/g)]
        .filter((m) => m.index < at);
      if (platforms.length) label = platforms[platforms.length - 1][1] + " " + label;
    }
    candidates.push({ label, value, score, order: candidates.length });
  }
  const out = [];
  for (const c of candidates.sort((a, b) => b.score - a.score || a.order - b.order)) {
    if (out.some((x) => x.label === c.label || metricValueKey(x.value) === metricValueKey(c.value))) continue;
    out.push({ label: c.label, value: c.value });
    if (out.length >= limit) break;
  }
  return out;
}

/* 이미 확인돼 전용 필드에 있는 실측값은 핵심 지표로도 쓸 수 있다.
   개발사·퍼블리셔를 지표에서 빼면 2개로 줄어드는 초안(id=26)이
   있어, 스팀 긍정률·가격·출시일·평점·리뷰 수 같은 전용 필드로
   채운다. 없는 값은 만들지 않는다. */
export function fieldMetrics(metadata) {
  const meta = sanitizeDataFeatures(metadata);
  const out = [];
  if (meta.steamPositiveRate > 0) out.push({ label: "스팀 긍정률", value: meta.steamPositiveRate + "%" });
  const radar = meta.steamReviewRadar;
  if (radar?.totalReviews > 0) out.push({ label: "스팀 리뷰 수", value: radar.totalReviews.toLocaleString("ko-KR") + "건" });
  if (radar?.totalReviews > 0 && radar?.recentPositive !== undefined) out.push({ label: "최근 긍정률", value: radar.recentPositive + "%" });
  if (radar?.overallPositive !== undefined && meta.steamPositiveRate === undefined) out.push({ label: "스팀 긍정률", value: radar.overallPositive + "%" });
  if (meta.priceKrw !== undefined && meta.priceKrw > 0) out.push({ label: "스팀 가격", value: meta.priceKrw.toLocaleString("ko-KR") + "원" });
  if (meta.criticScore !== undefined) out.push({ label: "리뷰 평점", value: meta.criticScore + "점" });
  if (meta.avgPlaytimeHours !== undefined && meta.avgPlaytimeHours > 0) out.push({ label: "평균 플레이 시간", value: meta.avgPlaytimeHours + "시간" });
  /* "2026" 같은 맨 연도는 출시일 지표로 쓰지 않는다. id=26에서
     리뷰 수 대신 맨 연도가 네 번째 지표를 차지했다. 월·일이
     있는 날짜만 지표로 채운다. */
  if (meta.releaseDate && /(월|분기|반기)/.test(String(meta.releaseDate))
    && !/(종료|마감|까지|할인|세일|행사|이벤트|점검)/.test(String(meta.releaseDate))) {
    out.push({ label: "출시일", value: String(meta.releaseDate).slice(0, 30) });
  }
  return out;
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
  metrics.push(...fieldMetrics(derived));
  for (const m of material?.metrics || []) {
    const value = cleanStr(m?.value, 60);
    if (!value || isGenericMetric(m)) continue;
    const label = m.label && m.label !== "확인된 수치" ? m.label : metricLabelFor(value);
    if (isGenericMetric({ label, value })) continue;
    if (!metrics.some((x) => x.value === value || x.label === label)) metrics.push({ label, value });
    if (metrics.length >= 4) break;
  }
  /* 재료가 없는 기존 초안(게이트 재실행·수정 흐름)은 본문에 이미
     쓰인 수치에서 문맥 라벨과 함께 지표를 뽑는다. 본문에 없는
     수치는 만들지 않고, 연도·기간 수치는 지표로 쓰지 않는다. */
  if (metrics.length < 4) {
    for (const m of extractContextMetrics(draft?.body_markdown, 4)) {
      if (!metrics.some((x) => x.value === m.value || x.label === m.label)) metrics.push(m);
      if (metrics.length >= 4) break;
    }
  }
  if (metrics.length) derived.metrics = metrics.slice(0, 4);
  const body = String(draft?.body_markdown || "");
  /* 투표 질문은 독자 판단 마지막 질문과 같아야 한다. 본문 끝의
     다른 질문을 집으면 투표와 본문이 서로 다른 쟁점을 묻는다. */
  /* 굵은 글씨·따옴표·전각 물음표 질문도 투표로 뽑는다. 예전에는
     줄이 정확히 ?로 끝나고 10~140자일 때만 뽑아, 본문에 질문이
     있어도 옛 투표가 남았다. */
  /* 개방형 질문에 그렇다/아니다를 붙이면 poll_option_mismatch로
     막힌다. 본문 수리와 같은 변환을 거쳐 질문을 예/아니오 형태로
     맞춘다. 바꿀 수 없는 질문은 그대로 둬 게이트가 막게 한다. */
  const question = toYesNoQuestion(readerQuestionOf(body)
    || body.split("\n").map((l) => cleanReaderQuestion(l)).filter(Boolean).pop());
  if (question && question.length <= 160) derived.poll = { question, options: ["그렇다", "아니다"] };
  derived.reactions = ["유용함", "관망 중", "아쉽다"];
  return sanitizeDataFeatures(derived);
}

function metricSupportedByBody(metric, body, metadata, derivedMetrics = []) {
  if (metricInBody(metric, body)) return true;
  /* 표에서 계산한 합산 할인율·비교 대상처럼 본문 원수치로
     결정적으로 도출되는 지표는 산문에 같은 문자열이 없어도
     근거가 있다. 라벨과 의미 값이 모두 같을 때만 인정한다. */
  if (derivedMetrics.some((m) => m.label === metric.label && metricValueKey(m.value) === metricValueKey(metric.value))) return true;
  /* 전용 필드 실측(스팀 긍정률·가격·출시일·평점·리뷰 수 등)에서
     온 지표는 산문에 같은 수치가 없어도 근거가 있다. 라벨과
     의미 값이 모두 같을 때만 인정한다. */
  if (fieldMetrics(metadata).some((m) => m.label === metric.label && metricValueKey(m.value) === metricValueKey(metric.value))) return true;
  return false;
}

/* 기존 메타데이터를 현재 본문과 대조해 다시 맞춘다.
   예전에는 saveArticleMetadata가 옛 지표를 계속 병합해, AI가
   본문을 고쳐도 본문에 없는 옛 지표가 살아남아 같은 차단이
   반복됐다. 개발사·퍼블리셔는 지표가 아니라 전용 필드로 옮기고,
   본문·표·스팀 실측으로 뒷받침되지 않는 지표는 버린 뒤 본문에서
   도출한 지표로 채운다. 없는 수치를 만들지는 않는다. */
export function reconcileDataFeatures(metadata, body) {
  const raw = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
  const existing = sanitizeDataFeatures(raw);
  for (const metric of Array.isArray(raw.metrics) ? raw.metrics : []) {
    const label = String(metric?.label || "").trim();
    const value = cleanStr(metric?.value, 200);
    if (!value) continue;
    if (/^(개발사|제작사)$/.test(label) && !existing.developer) existing.developer = value;
    if (/^(퍼블리셔|배급사)$/.test(label) && !existing.publisher) existing.publisher = value;
  }
  const derived = deriveDataFeatures({ draft: { body_markdown: body } });
  const merged = mergeDataFeatures(existing, derived);
  const supportedExisting = (existing.metrics || [])
    .filter((metric) => metricSupportedByBody(metric, body, merged, derived.metrics || []));
  /* 개발사·퍼블리셔를 전용 필드로 옮기면 지표가 2개로 줄어
     data_metrics 차단이 새로 생길 수 있다(id=26: 발표일·BAFTA만
     남음). 이미 확인돼 전용 필드에 있는 스팀 실측·출시일은
     지표로 다시 채운다. 없는 값은 만들지 않는다. */
  const metrics = cleanMetrics([...(derived.metrics || []), ...supportedExisting, ...fieldMetrics(merged)]);
  if (metrics) merged.metrics = metrics; else delete merged.metrics;
  /* 본문에 질문이 없어 파생 투표가 비면 옛 개방형 투표가 그대로
     살아남아 같은 차단이 반복된다. 그렇다/아니다 선택지일 때만
     질문을 예/아니오 형태로 맞춘다. */
  if (merged.poll?.question
    && (merged.poll.options || []).every((o) => /^(그렇다|아니다|예|아니오|맞다)$/.test(String(o).trim()))) {
    merged.poll = { ...merged.poll, question: toYesNoQuestion(merged.poll.question) };
  }
  return sanitizeDataFeatures(merged);
}

/* 데이터 기능 누락을 품질 게이트 차단 사유로 잡는다.
   데이터가 정말 없는 글까지 억지 수치를 만들게 하지는 않으므로
   severity는 revise로 두고 보강 단계가 채우게 한다. */
export function dataFeatureBlockers(metadata, article = null) {
  const meta = sanitizeDataFeatures(metadata);
  const blockers = [];
  /* 지표 개수는 강제하지 않는다. 3~4개를 채우라고 막으면 출처·
     기준 시점·연도 같은 메타 수치가 지표로 올라간다(젤다 영화
     기사). 판단에 쓰는 수치가 1~2개뿐이면 그만큼만 보여주고,
     없으면 지표 바 자체를 비운다. 대신 올라간 지표의 품질은
     아래에서 계속 검사한다. */
  if ((meta.appId || meta.steamAppId) && meta.steamPositiveRate === undefined && meta.priceKrw === undefined) {
    blockers.push({ code: "data_steam", severity: "revise", message: "스팀 앱이 확인됐는데 긍정률·가격 데이터가 비어 있습니다." });
  }
  /* poll·reactions는 강제하지 않는다. 모든 기사에 투표를 채우라고
     막으면 억지 질문이 생긴다. 있으면 품질만 아래에서 검사한다. */
  const labels = (meta.metrics || []).map((m) => m.label);
  if (new Set(labels).size !== labels.length || (meta.metrics || []).some((m) => isGenericMetric(m))) {
    blockers.push({ code: "data_metrics_quality", severity: "revise", message: "판단 지표 라벨이 중복되거나, 연도·기간·발표일 같은 일반 수치 나열이거나, 라벨과 값의 의미가 어긋납니다(예: 할인 종료일을 출시일로 표기). 판매량·할인율·긍정률·할인 종료일처럼 값의 실제 의미에 맞는 라벨로 바꾸세요." });
  }
  const body = String(article?.body_markdown || "");
  /* 투표 전제 검사: 본문이 미확정이라고 쓴 사안을 투표가 확정된
     발표처럼 전제하면 독자를 오도한다(예: 연기 발표가 없는데
     "출시 연기 발표 이후"로 묻는 투표). */
  if (meta.poll?.question && /(연기|취소|확정|출시|발표)\s*(발표|이후|확정)/.test(meta.poll.question)
    && /(공식 발표 없음|확인되지 않았다|미확정|아직[^.\n]*(없|미정)|공식화되지 않았다)/.test(body)) {
    blockers.push({ code: "poll_premise", severity: "revise", message: "투표 질문이 본문에서 미확정이라고 쓴 사안을 확정된 발표처럼 전제합니다. 확인된 사실만 전제로 질문을 다시 쓰세요." });
  }
  if (meta.poll?.question && body) {
    const readerQuestion = readerQuestionOf(body);
    if (readerQuestion && readerQuestion !== cleanReaderQuestion(meta.poll.question)) {
      blockers.push({ code: "poll_question_mismatch", severity: "revise", message: "투표 질문이 독자 판단 마지막 질문과 다릅니다. 같은 쟁점 하나로 맞추세요." });
    }
  }
  /* 개방형 질문(어떠한 변화를 가져올 것인가?)에 그렇다/아니다
     선택지를 붙이면 투표가 성립하지 않는다. 질문을 예/아니오로
     답할 수 있는 형태로 다시 쓰게 한다. */
  /* 주어·보어가 빠진 투표 질문("이유가 라고 생각하십니까?")은
     본문 질문과 같아도 발행하면 안 된다(id=43). */
  if (meta.poll?.question && BROKEN_QUESTION_RE.test(meta.poll.question)) {
    blockers.push({ code: "question_incomplete", severity: "revise", message: "투표 질문 문장이 완성되지 않았습니다. 주어와 보어를 채워 예/아니오로 답할 수 있는 질문으로 다시 쓰세요." });
  }
  if (meta.poll?.question && OPEN_QUESTION_RE.test(meta.poll.question)
    && (meta.poll.options || []).every((o) => /^(그렇다|아니다|예|아니오|맞다|아니다)$/.test(String(o).trim()))) {
    blockers.push({ code: "poll_option_mismatch", severity: "revise", message: "투표 질문은 개방형인데 선택지가 그렇다/아니다입니다. 질문을 예/아니오로 답할 수 있게 다시 쓰거나 선택지를 질문에 맞게 바꾸세요." });
  }
  /* 핵심 지표 수치는 본문(표 포함)에 실제로 있어야 한다. 지표만
     따로 놀면 위젯과 본문이 서로 다른 수치를 보여준다. 다만
     날짜·통화·억/만 단위의 표기 차이와 표에서 계산한 지표까지
     불일치로 보면, AI가 본문을 고쳐도 차단이 반복된다. 의미
     값이 같은 경우와 결정적으로 도출되는 경우만 인정한다. */
  if (body && meta.metrics?.length) {
    const derivedMetrics = deriveDataFeatures({ draft: { body_markdown: body } }).metrics || [];
    for (const metric of meta.metrics) {
      if (/\d/.test(String(metric.value)) && !metricSupportedByBody(metric, body, meta, derivedMetrics)) {
        /* 차단 문구를 그대로 베껴 본문에 넣는 사고가 있었다
           ("핵심 지표 발표일인 …" 5회 반복, id=26). 문장 틀을
           주지 말고, 내부 표기를 옮기지 말라고 명시한다. */
        blockers.push({ code: "metric_not_in_body", severity: "revise", message: `지표로 올린 값(${metric.value})의 근거 문장이 본문에 없습니다. 그 수치를 사건을 설명하는 문장 안에 한 번만 자연스럽게 쓰거나, 지표를 본문 수치로 교체·삭제하세요. 차단 사유의 내부 표기를 본문에 옮겨 적지 마세요.` });
        break;
      }
    }
  }
  /* 차트도 강제하지 않는다. 표가 있으면 표로 충분하고, 차트는
     같은 단위 수치가 3개 이상 비교될 때만 수리가 만든다.
     강제하면 연도 2026 대 2027 같은 무의미한 차트가 생긴다. */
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
  /* 조회 실패를 빈 메타데이터로 취급하면 기존 데이터 기능을
     덮어쓴다. 실패는 호출자에게 그대로 알린다. */
  const row = await db.prepare("SELECT metadata_json FROM articles WHERE id = ?").bind(articleId).first();
  const merged = mergeDataFeatures(parseArticleMetadata(row || {}), features);
  await db.prepare("UPDATE articles SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(JSON.stringify(merged), articleId).run();
  return merged;
}

export async function replaceArticleMetadata(db, articleId, features) {
  if (!db || !articleId) return null;
  await ensureArticleMetadataColumn(db);
  const clean = sanitizeDataFeatures(features);
  await db.prepare("UPDATE articles SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(JSON.stringify(clean), articleId).run();
  return clean;
}

/* AI 출력·결정적 수리 결과를 저장할 때 옛 지표를 무조건 병합하지
   않고 현재 본문과 대조한 결과로 교체한다. 그래야 수정 요청 뒤
   본문에 없는 옛 지표가 다시 살아나지 않는다. */
export async function saveReconciledArticleMetadata(db, articleId, features, body) {
  if (!db || !articleId) return null;
  await ensureArticleMetadataColumn(db);
  const row = await db.prepare("SELECT metadata_json FROM articles WHERE id = ?").bind(articleId).first();
  const merged = mergeDataFeatures(parseArticleMetadata(row || {}), features);
  /* mergeDataFeatures는 일반 라벨을 버리므로 개발사·퍼블리셔
     지표의 원본도 함께 넘겨 전용 필드로 옮길 수 있게 한다. */
  const rawMetrics = [
    ...(Array.isArray(features?.metrics) ? features.metrics : []),
    ...(() => { try { return JSON.parse(row?.metadata_json || "{}").metrics || []; } catch { return []; } })(),
  ];
  const reconciled = reconcileDataFeatures({ ...merged, metrics: [...(merged.metrics || []), ...rawMetrics] }, body);
  return replaceArticleMetadata(db, articleId, reconciled);
}

/* 발행 frontmatter 줄. JSON 값은 YAML 부분집합이라 그대로 쓴다. */
export function frontmatterDataLines(metadata) {
  const meta = sanitizeDataFeatures(metadata);
  return Object.entries(meta).map(([key, value]) => key + ": " + JSON.stringify(value));
}
