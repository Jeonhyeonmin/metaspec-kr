import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../_lib";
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

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    const articleId = Number(body?.articleId);
    if (!Number.isInteger(articleId) || articleId <= 0) return fail(400, "invalid_id", "articleId가 올바르지 않습니다.");
    const result = await runQualityGate(db, articleId, session.sub);
    if (!result) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, result }, 201);
  } catch (error) { return serverError(error); }
}
