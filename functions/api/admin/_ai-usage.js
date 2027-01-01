/* Gemini 호출 사용량 기록. 관리자 운영 화면의 AI 사용량 섹션이
   이 테이블만 읽는다. 기록 실패가 기사 작성·발행을 막으면 안 되므로
   모든 함수는 예외를 밖으로 던지지 않는다.

   남은 한도는 Google이 실제 값을 주지 않으므로 추정하지 않는다.
   화면에는 기록 시작 시점부터 쌓인 호출·토큰·429만 보여준다. */

let tableReady = false;

export async function ensureAiUsageTable(db) {
  if (!db || tableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS ai_usage_records (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
    "stage TEXT NOT NULL, model TEXT, ok INTEGER NOT NULL DEFAULT 0, " +
    "http_status INTEGER, is_quota INTEGER NOT NULL DEFAULT 0, " +
    "prompt_tokens INTEGER NOT NULL DEFAULT 0, " +
    "completion_tokens INTEGER NOT NULL DEFAULT 0, " +
    "total_tokens INTEGER NOT NULL DEFAULT 0, " +
    "error TEXT, created_at TEXT NOT NULL)",
  ).run();
  await db.prepare(
    "CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_records (created_at)",
  ).run().catch(() => null);
  tableReady = true;
}

function tokenCounts(usage) {
  const prompt = Number(usage?.promptTokenCount || usage?.prompt_tokens || 0) || 0;
  const completion = Number(usage?.candidatesTokenCount || usage?.completion_tokens || 0) || 0;
  const total = Number(usage?.totalTokenCount || usage?.total_tokens || 0) || prompt + completion;
  return { prompt, completion, total };
}

/* 호출 1건을 기록한다. ok는 HTTP 성공에 더해 호출자가 결과를
   쓸 수 있었는지까지 반영한 값이다. 429는 http_status나 오류
   문구로 판정한다. */
export async function recordAiUsage(db, entry) {
  if (!db || !entry?.stage) return;
  try {
    await ensureAiUsageTable(db);
    const httpStatus = Number(entry.httpStatus || 0) || null;
    const error = entry.error ? String(entry.error).slice(0, 500) : null;
    const isQuota = httpStatus === 429 || /quota|rate.?limit|resource.?exhausted/i.test(error || "") ? 1 : 0;
    const tokens = tokenCounts(entry.usage);
    await db.prepare(
      "INSERT INTO ai_usage_records (stage, model, ok, http_status, is_quota, prompt_tokens, completion_tokens, total_tokens, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      String(entry.stage).slice(0, 60),
      entry.model ? String(entry.model).slice(0, 80) : null,
      entry.ok ? 1 : 0,
      httpStatus,
      isQuota,
      tokens.prompt,
      tokens.completion,
      tokens.total,
      error,
      new Date().toISOString(),
    ).run();
  } catch { /* 사용량 기록 실패로 본 작업을 막지 않는다 */ }
}

/* 한국시간 오늘 0시의 UTC ISO 문자열. created_at은 UTC ISO로
   저장하므로 문자열 비교로 기간을 자를 수 있다. */
export function kstDayStartIso(now = new Date(), daysAgo = 0) {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000);
  const startUtcMs = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() - daysAgo) - 9 * 3600 * 1000;
  return new Date(startUtcMs).toISOString();
}

const AGGREGATE =
  "COUNT(*) AS calls, " +
  "SUM(ok) AS succeeded, " +
  "SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed, " +
  "SUM(is_quota) AS quota_errors, " +
  "SUM(prompt_tokens) AS prompt_tokens, " +
  "SUM(completion_tokens) AS completion_tokens, " +
  "SUM(total_tokens) AS total_tokens";

function normalizeAgg(row) {
  return {
    calls: Number(row?.calls || 0),
    succeeded: Number(row?.succeeded || 0),
    failed: Number(row?.failed || 0),
    quotaErrors: Number(row?.quota_errors || 0),
    promptTokens: Number(row?.prompt_tokens || 0),
    completionTokens: Number(row?.completion_tokens || 0),
    totalTokens: Number(row?.total_tokens || 0),
  };
}

let vlmTableReady = false;

export async function ensureVlmTable(db) {
  if (!db || vlmTableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS vlm_tagging_records (" +
    "id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT, slug TEXT, title TEXT, " +
    "status TEXT NOT NULL, model TEXT, selected INTEGER NOT NULL DEFAULT 0, " +
    "downloaded INTEGER NOT NULL DEFAULT 0, passed INTEGER NOT NULL DEFAULT 0, " +
    "dropped INTEGER NOT NULL DEFAULT 0, scenes_json TEXT, " +
    "fallback_used INTEGER NOT NULL DEFAULT 0, is_quota INTEGER NOT NULL DEFAULT 0, " +
    "error TEXT, created_at TEXT NOT NULL)",
  ).run();
  vlmTableReady = true;
}

/* 최근 3시간 안에 429를 받은 모델 목록. 다음 슬롯까지 쉬게 해
   한도에 걸린 모델을 매 호출마다 다시 찌르는 낭비를 막는다. */
export async function quotaCooldownModels(db, hours = 3) {
  if (!db) return new Set();
  try {
    await ensureAiUsageTable(db);
    const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    const rows = await db.prepare(
      "SELECT DISTINCT model FROM ai_usage_records WHERE is_quota = 1 AND created_at >= ? AND model IS NOT NULL",
    ).bind(since).all();
    return new Set((rows.results || []).map((r) => r.model).filter(Boolean));
  } catch { return new Set(); }
}

export async function recordVlmResult(db, entry) {
  if (!db || !entry?.status) return;
  try {
    await ensureVlmTable(db);
    await db.prepare(
      "INSERT INTO vlm_tagging_records (topic, slug, title, status, model, selected, downloaded, passed, dropped, scenes_json, fallback_used, is_quota, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      String(entry.topic || "").slice(0, 120), String(entry.slug || "").slice(0, 160),
      String(entry.title || "").slice(0, 200), String(entry.status).slice(0, 40),
      entry.model ? String(entry.model).slice(0, 80) : null,
      Number(entry.selected || 0), Number(entry.downloaded || 0),
      Number(entry.passed || 0), Number(entry.dropped || 0),
      JSON.stringify(entry.scenes || {}),
      entry.fallbackUsed ? 1 : 0, entry.quota ? 1 : 0,
      entry.error ? String(entry.error).slice(0, 300) : null,
      new Date().toISOString(),
    ).run();
  } catch { /* 기록 실패로 본 작업을 막지 않는다 */ }
}

export async function aiUsageSummary(db) {
  const empty = {
    today: normalizeAgg(null),
    last7Days: normalizeAgg(null),
    byModel: [],
    byStage: [],
    lastQuotaError: null,
    firstRecordedAt: null,
    pythonCollectorRecorded: false,
    vlmRecent: [],
  };
  if (!db) return empty;
  try {
    await ensureAiUsageTable(db);
    const todayStart = kstDayStartIso(new Date(), 0);
    const weekStart = kstDayStartIso(new Date(), 6);
    await ensureVlmTable(db).catch(() => null);
    const [today, week, byModel, byStage, lastQuota, first, python, vlmRecent] = await Promise.all([
      db.prepare(`SELECT ${AGGREGATE} FROM ai_usage_records WHERE created_at >= ?`).bind(todayStart).first(),
      db.prepare(`SELECT ${AGGREGATE} FROM ai_usage_records WHERE created_at >= ?`).bind(weekStart).first(),
      db.prepare(`SELECT model, ${AGGREGATE} FROM ai_usage_records WHERE created_at >= ? GROUP BY model ORDER BY calls DESC`).bind(weekStart).all(),
      db.prepare(`SELECT stage, ${AGGREGATE} FROM ai_usage_records WHERE created_at >= ? GROUP BY stage ORDER BY calls DESC`).bind(weekStart).all(),
      db.prepare("SELECT stage, model, http_status, error, created_at FROM ai_usage_records WHERE is_quota = 1 ORDER BY id DESC LIMIT 1").first(),
      db.prepare("SELECT MIN(created_at) AS first_at FROM ai_usage_records").first(),
      db.prepare("SELECT COUNT(*) AS n FROM ai_usage_records WHERE stage LIKE 'python_%'").first(),
      db.prepare("SELECT topic, slug, title, status, model, selected, downloaded, passed, dropped, scenes_json, fallback_used, is_quota, error, created_at FROM vlm_tagging_records ORDER BY id DESC LIMIT 10").all().catch(() => ({ results: [] })),
    ]);
    return {
      today: normalizeAgg(today),
      last7Days: normalizeAgg(week),
      byModel: (byModel.results || []).map((r) => ({ model: r.model || "알 수 없음", ...normalizeAgg(r) })),
      byStage: (byStage.results || []).map((r) => ({ stage: r.stage, ...normalizeAgg(r) })),
      lastQuotaError: lastQuota
        ? { stage: lastQuota.stage, model: lastQuota.model, httpStatus: lastQuota.http_status, error: lastQuota.error, at: lastQuota.created_at }
        : null,
      firstRecordedAt: first?.first_at || null,
      pythonCollectorRecorded: Number(python?.n || 0) > 0,
      vlmRecent: (vlmRecent.results || []).map((r) => ({
        topic: r.topic, slug: r.slug, title: r.title, status: r.status, model: r.model,
        selected: r.selected, downloaded: r.downloaded, passed: r.passed, dropped: r.dropped,
        scenes: (() => { try { return JSON.parse(r.scenes_json || "{}"); } catch { return {}; } })(),
        fallbackUsed: Boolean(r.fallback_used), quota: Boolean(r.is_quota),
        error: r.error, at: r.created_at,
      })),
    };
  } catch {
    return empty;
  }
}
