import { assertPublishable } from "../../quality-gate/_gate";
import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError } from "../../_lib";

const TRANSITIONS: Record<string, string[]> = {
  draft: ["in_review", "archived"],
  in_review: ["draft", "approved", "rejected", "archived"],
  approved: ["scheduled", "published", "in_review", "archived"],
  scheduled: ["published", "approved", "archived"],
  published: ["archived"],
  rejected: ["draft", "archived"],
  archived: ["draft"],
};
const ADMIN_ONLY = ["published", "scheduled"];

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = Number(context.params?.id);
    if (!Number.isInteger(id) || id <= 0) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    const body = await readJson(context.request);
    const to = cleanString(body?.to, 40);
    const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first();
    if (!article) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    if (!(TRANSITIONS[article.status] || []).includes(to)) {
      return fail(409, "invalid_transition", article.status + " 상태에서는 " + to + "(으)로 이동할 수 없습니다.");
    }
    if (ADMIN_ONLY.includes(to) && session.role !== "admin") {
      return fail(403, "forbidden", "예약과 발행은 admin 권한이 필요합니다.");
    }
    if (to === "published" || to === "scheduled") { const gate = await assertPublishable(db, article); if (!gate.ok) return fail(409, "quality_gate_blocked", gate.reason); }
    const scheduledAt = to === "scheduled" ? cleanString(body?.scheduled_at, 40) || null : null;
    if (to === "scheduled" && !scheduledAt) return fail(400, "scheduled_at_required", "예약 시각이 필요합니다.");
    await db.prepare("UPDATE articles SET status = ?, scheduled_at = COALESCE(?, scheduled_at), published_at = CASE WHEN ? = \"published\" THEN CURRENT_TIMESTAMP ELSE published_at END, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(to, scheduledAt, to, id).run();
    return json({ ok: true, id, from: article.status, to });
  } catch (error) { return serverError(error); }
}
