import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError } from "../../_lib";

const DECISIONS: Record<string, string> = { approved: "approved", changes_requested: "draft", rejected: "rejected" };

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "reviewer" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = Number(context.params?.id);
    if (!Number.isInteger(id) || id <= 0) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    const body = await readJson(context.request);
    const decision = cleanString(body?.decision, 40);
    if (!(decision in DECISIONS)) return fail(400, "invalid_decision", "검수 결정이 올바르지 않습니다.");
    const article = await db.prepare("SELECT id, candidate_id, author_name, status FROM articles WHERE id = ?").bind(id).first();
    if (!article) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    if (decision === "approved" && session.role !== "admin" && article.author_name === session.sub) {
      return fail(403, "self_approval_forbidden", "작성자 본인은 기사를 승인할 수 없습니다.");
    }
    const scoreRaw = Number(body?.score);
    const score = Number.isFinite(scoreRaw) ? Math.min(100, Math.max(0, Math.round(scoreRaw))) : null;
    const checklist = body?.checklist && typeof body.checklist === "object" ? body.checklist : {};
    const notes = JSON.stringify({ comment: cleanString(body?.comment, 5000), checklist });
    const inserted = await db.prepare("INSERT INTO editorial_reviews (article_id, candidate_id, reviewer_type, reviewer_name, decision, score, notes) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, article.candidate_id || null, "human", session.sub, decision, score, notes).run();
    await db.prepare("UPDATE articles SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(DECISIONS[decision], id).run();
    return json({ ok: true, reviewId: inserted.meta?.last_row_id, decision, articleStatus: DECISIONS[decision] }, 201);
  } catch (error) { return serverError(error); }
}
