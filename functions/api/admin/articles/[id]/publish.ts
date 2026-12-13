import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../../_lib";
import { ensurePublishTable, publishArticle } from "../../publishing/_publish";

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await ensurePublishTable(db);
    const id = Number(context.params?.id);
    const rows = await db.prepare("SELECT * FROM publish_records WHERE article_id = ? ORDER BY id DESC").bind(id).all();
    return json({ ok: true, records: rows.results || [], githubConfigured: Boolean(context.env.GITHUB_TOKEN) });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "admin" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = Number(context.params?.id);
    if (!Number.isInteger(id) || id <= 0) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    const body = await readJson(context.request);
    const result = await publishArticle(context.env, db, id, session.sub, Boolean(body?.dryRun));
    return json({ ok: true, result });
  } catch (error: any) {
    if (error?.status) return fail(error.status, error.code || "publish_failed", error.message);
    return serverError(error);
  }
}
