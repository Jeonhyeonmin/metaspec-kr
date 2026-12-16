import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../_lib";
import { countFactCheckClaims, ensureFactCheckClaims, MIN_FACT_CHECK_CLAIMS } from "../_fact-check-repair.js";
import { runAgent } from "../agents/_runner";
import { ensureQualityGateTable, runQualityGate } from "./_gate";

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await ensureQualityGateTable(db);
    const url = new URL(context.request.url);
    const ids = (url.searchParams.get("ids") || "").split(",").map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0).slice(0, 100);
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      const rows = await db.prepare("SELECT q.* FROM quality_gate_results q JOIN (SELECT article_id, MAX(id) AS max_id FROM quality_gate_results WHERE article_id IN (" + placeholders + ") GROUP BY article_id) latest ON latest.max_id = q.id").bind(...ids).all();
      return json({ ok: true, results: rows.results || [] });
    }
    const articleId = Number(url.searchParams.get("articleId"));
    if (!Number.isInteger(articleId) || articleId <= 0) return fail(400, "invalid_id", "articleId가 필요합니다.");
    const rows = await db.prepare("SELECT * FROM quality_gate_results WHERE article_id = ? ORDER BY id DESC LIMIT 20").bind(articleId).all();
    const history = rows.results || [];
    return json({ ok: true, latest: history[0] || null, history });
  } catch (error) { return serverError(error); }
}

async function repairMissingFactCheck(context: any, db: any, articleId: number, actor: string) {
  const before = await countFactCheckClaims(db, articleId);
  if (before >= MIN_FACT_CHECK_CLAIMS) return { before, after: before, repaired: false };
  const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) return null;
  const candidate = article.candidate_id
    ? await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(article.candidate_id).first()
    : null;
  const sourceRows = await db.prepare("SELECT a.*, s.name AS source_name, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ? ORDER BY a.created_at").bind(articleId).all();
  const sources = sourceRows.results || [];
  const sourceUrls = [...new Set(sources.map((source: any) => source.source_url || source.canonical_url).filter((url: any) => /^https?:\/\//.test(url || "")))];
  const factContext = { article, draft: article, candidate, sources, source_urls: sourceUrls };
  let agentError = "";
  try {
    const factCheck = await runAgent(context.env, "fact_check", {
      candidateId: article.candidate_id || undefined,
      articleId,
      input: factContext,
      actor,
    });
    const afterAgent = await countFactCheckClaims(db, articleId);
    if (afterAgent >= MIN_FACT_CHECK_CLAIMS) {
      return { before, after: afterAgent, repaired: true, ...(factCheck.effects as any) };
    }
  } catch (error: any) {
    agentError = String(error?.message || error);
  }
  const repaired = await ensureFactCheckClaims(db, articleId, factContext);
  return { before, after: repaired.after, repaired: repaired.after > before, claimsInserted: repaired.claimsInserted, evidenceInserted: repaired.evidenceInserted, supplemented: repaired.supplemented, ...(agentError ? { agentError } : {}) };
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    const articleId = Number(body?.articleId);
    if (!Number.isInteger(articleId) || articleId <= 0) return fail(400, "invalid_id", "articleId가 올바르지 않습니다.");
    // 기존 초안(id=11처럼 주장 0건으로 남은 기사)도 게이트를 다시 누르면
    // 사실 검증 주장·근거를 먼저 복구하고 그 상태로 점수를 다시 매긴다.
    const factCheckRepair = await repairMissingFactCheck(context, db, articleId, session.sub);
    if (!factCheckRepair) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    const result = await runQualityGate(db, articleId, session.sub);
    if (!result) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, result, factCheckRepair }, 201);
  } catch (error) { return serverError(error); }
}
