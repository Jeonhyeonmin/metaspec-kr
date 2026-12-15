import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError } from "../../_lib";

/* 관리자 상태는 언제든 되돌릴 수 있다. 단 "published"는 상태 변경으로
   만들 수 없고, 승인 상태에서 발행 버튼(실제 GitHub 반영)으로만 도달한다.
   발행됨에서 승인됨 등으로 되돌리는 것은 관리자 상태만 바꾸며,
   이미 사이트에 올라간 게시물은 그대로 남는다. */
const STATUSES = ["draft", "in_review", "approved", "scheduled", "published", "rejected", "archived"];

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
    if (!STATUSES.includes(to)) return fail(400, "invalid_status", "허용되지 않은 기사 상태입니다.");
    const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(id).first();
    if (!article) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    if (to === "published") {
      return fail(409, "use_publish_button", "발행됨 상태는 상태 변경으로 만들 수 없습니다. 승인 상태에서 발행 버튼을 누르면 실제로 사이트에 발행됩니다.");
    }
    if (to === "scheduled" && session.role !== "admin") {
      return fail(403, "forbidden", "예약은 admin 권한이 필요합니다.");
    }
    const scheduledAt = to === "scheduled" ? cleanString(body?.scheduled_at, 40) || null : null;
    if (to === "scheduled" && !scheduledAt) return fail(400, "scheduled_at_required", "예약 시각이 필요합니다.");
    await db.prepare("UPDATE articles SET status = ?, scheduled_at = COALESCE(?, scheduled_at), updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(to, scheduledAt, id).run();
    let sitePublished = false;
    try {
      const rec = await db.prepare("SELECT id FROM publish_records WHERE article_id = ? LIMIT 1").bind(id).first();
      sitePublished = Boolean(rec);
    } catch (e) { /* publish_records가 아직 없으면 미발행 */ }
    return json({ ok: true, id, from: article.status, to, sitePublished });
  } catch (error) { return serverError(error); }
}
