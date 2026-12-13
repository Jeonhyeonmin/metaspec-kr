import { authorize, clampInt, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, slugify } from "./_lib";

const STATUSES = ["discovered", "reviewing", "approved", "rejected", "drafted", "published", "archived"];

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const url = new URL(context.request.url);
    const status = url.searchParams.get("status") || "";
    const q = cleanString(url.searchParams.get("q"), 100);
    const limit = clampInt(url.searchParams.get("limit"), 50, 1, 200);
    const offset = clampInt(url.searchParams.get("offset"), 0, 0, 100000);
    const where: string[] = [];
    const binds: unknown[] = [];
    if (STATUSES.includes(status)) { where.push("c.status = ?"); binds.push(status); }
    if (q) { where.push("(c.title LIKE ? OR c.summary LIKE ? OR c.topic LIKE ?)"); binds.push("%" + q + "%", "%" + q + "%", "%" + q + "%"); }
    const clause = where.length ? " WHERE " + where.join(" AND ") : "";
    const total = await db.prepare("SELECT COUNT(*) AS count FROM article_candidates c" + clause).bind(...binds).first();
    const rows = await db.prepare("SELECT c.*, s.name AS source_name, s.reliability_score, a.id AS article_id FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id LEFT JOIN articles a ON a.candidate_id = c.id" + clause + " ORDER BY c.priority DESC, c.discovered_at DESC LIMIT ? OFFSET ?").bind(...binds, limit, offset).all();
    return json({ ok: true, total: total?.count || 0, candidates: rows.results || [] });
  } catch (error) { return serverError(error); }
}

export async function onRequestPatch(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    const id = Number(body?.id);
    if (!Number.isInteger(id) || id <= 0) return fail(400, "invalid_id", "후보 id가 올바르지 않습니다.");
    const sets: string[] = [];
    const binds: unknown[] = [];
    if (body?.status !== undefined) {
      if (!STATUSES.includes(body.status)) return fail(400, "invalid_status", "허용되지 않은 후보 상태입니다.");
      sets.push("status = ?"); binds.push(body.status);
    }
    if (body?.priority !== undefined) {
      const priority = Number(body.priority);
      if (!Number.isFinite(priority)) return fail(400, "invalid_priority", "우선순위가 올바르지 않습니다.");
      sets.push("priority = ?"); binds.push(Math.min(100, Math.max(0, Math.round(priority))));
    }
    if (!sets.length) return fail(400, "nothing_to_update", "변경할 항목이 없습니다.");
    sets.push("updated_at = CURRENT_TIMESTAMP");
    const result = await db.prepare("UPDATE article_candidates SET " + sets.join(", ") + " WHERE id = ?").bind(...binds, id).run();
    if (!result.meta?.changes) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
    return json({ ok: true, id });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    if (body?.action === "create_draft") {
      const candidateId = Number(body.candidateId);
      if (!Number.isInteger(candidateId) || candidateId <= 0) return fail(400, "invalid_id", "후보 id가 올바르지 않습니다.");
      const candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(candidateId).first();
      if (!candidate) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
      const existing = await db.prepare("SELECT id FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidateId).first();
      if (existing) return json({ ok: true, articleId: existing.id, alreadyExisted: true });
      const slug = slugify(candidate.title) + "-" + candidateId;
      const inserted = await db.prepare("INSERT INTO articles (candidate_id, slug, title, summary, body_markdown, category, tags_json, author_name, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(candidateId, slug, candidate.title, candidate.summary || null, "", candidate.category || null, "[]", session.sub, "draft").run();
      const articleId = inserted.meta?.last_row_id;
      if (candidate.source_id || candidate.url) {
        await db.prepare("INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, ?, ?, ?, ?)").bind(articleId, candidate.source_id || null, "primary", candidate.url, candidate.canonical_url || candidate.url, candidate.title).run();
      }
      await db.prepare("UPDATE article_candidates SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind("drafted", candidateId).run();
      return json({ ok: true, articleId }, 201);
    }
    const title = cleanString(body?.title, 300);
    const url = cleanString(body?.url, 2000);
    if (!title || !/^https?:\/\//.test(url)) return fail(400, "invalid_candidate", "제목과 http(s) URL이 필요합니다.");
    const inserted = await db.prepare("INSERT INTO article_candidates (title, url, canonical_url, summary, topic, category, status, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(title, url, url, cleanString(body?.summary, 2000) || null, cleanString(body?.topic, 200) || null, cleanString(body?.category, 100) || null, "discovered", 50).run();
    return json({ ok: true, id: inserted.meta?.last_row_id }, 201);
  } catch (error) { return serverError(error); }
}
