import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, slugify } from "../_lib";
import { ensurePublishTable } from "../publishing/_publish";

function articleId(context: any): number {
  const id = Number(context.params?.id);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = articleId(context);
    if (!id) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    await ensurePublishTable(db);
    const article = await db.prepare("SELECT *, EXISTS (SELECT 1 FROM publish_records WHERE publish_records.article_id = articles.id) AS site_published FROM articles WHERE id = ?").bind(id).first();
    if (!article) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    const candidate = article.candidate_id ? await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(article.candidate_id).first() : null;
    const sources = await db.prepare("SELECT a.*, s.name AS source_name, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ? ORDER BY a.created_at").bind(id).all();
    const claims = await db.prepare("SELECT * FROM claims WHERE article_id = ? ORDER BY id").bind(id).all();
    const evidence = await db.prepare("SELECT e.* FROM claim_evidence e JOIN claims c ON c.id = e.claim_id WHERE c.article_id = ? ORDER BY e.id").bind(id).all();
    const reviews = await db.prepare("SELECT * FROM editorial_reviews WHERE article_id = ? ORDER BY id DESC").bind(id).all();
    const runs = await db.prepare("SELECT id, agent_name, run_type, status, model, prompt_version, metadata_json, error_message, started_at, finished_at FROM agent_runs WHERE id IN (SELECT created_by_run_id FROM articles WHERE id = ?) OR id IN (SELECT agent_run_id FROM editorial_reviews WHERE article_id = ?) ORDER BY id DESC").bind(id, id).all();
    return json({ ok: true, article, candidate, sources: sources.results || [], claims: claims.results || [], evidence: evidence.results || [], reviews: reviews.results || [], runs: runs.results || [] });
  } catch (error) { return serverError(error); }
}

const EDITABLE: Record<string, number> = { title: 300, subtitle: 300, summary: 2000, body_markdown: 100000, category: 100, author_name: 100 };

export async function onRequestPatch(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = articleId(context);
    if (!id) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    const current = await db.prepare("SELECT status FROM articles WHERE id = ?").bind(id).first();
    if (!current) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    if (current.status === "published" && session.role !== "admin") return fail(403, "forbidden", "발행된 기사는 admin만 수정할 수 있습니다.");
    const body = await readJson(context.request);
    const sets: string[] = [];
    const binds: unknown[] = [];
    for (const field of Object.keys(EDITABLE)) {
      if (body?.[field] !== undefined) { sets.push(field + " = ?"); binds.push(cleanString(body[field], EDITABLE[field]) || (field === "body_markdown" || field === "title" ? "" : null)); }
    }
    if (body?.slug !== undefined) { sets.push("slug = ?"); binds.push(slugify(cleanString(body.slug, 160))); }
    if (body?.tags !== undefined) {
      const tags = Array.isArray(body.tags) ? body.tags.map((t: unknown) => cleanString(t, 50)).filter(Boolean).slice(0, 20) : [];
      sets.push("tags_json = ?"); binds.push(JSON.stringify(tags));
    }
    if (body?.scheduled_at !== undefined) { sets.push("scheduled_at = ?"); binds.push(cleanString(body.scheduled_at, 40) || null); }
    if (!sets.length) return fail(400, "nothing_to_update", "변경할 항목이 없습니다.");
    sets.push("updated_at = CURRENT_TIMESTAMP");
    await db.prepare("UPDATE articles SET " + sets.join(", ") + " WHERE id = ?").bind(...binds, id).run();
    return json({ ok: true, id });
  } catch (error) { return serverError(error); }
}

export async function onRequestDelete(context: any) {
  try {
    const session = await authorize(context, { minRole: "admin" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const id = articleId(context);
    if (!id) return fail(400, "invalid_id", "기사 id가 올바르지 않습니다.");
    const result = await db.prepare("UPDATE articles SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind("archived", id).run();
    if (!result.meta?.changes) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, id, status: "archived" });
  } catch (error) { return serverError(error); }
}
