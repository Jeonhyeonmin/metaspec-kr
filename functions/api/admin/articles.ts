import { authorize, clampInt, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, slugify } from "./_lib";
import { ensurePublishTable } from "./publishing/_publish";

export const ARTICLE_STATUSES = ["draft", "in_review", "approved", "scheduled", "published", "archived"];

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
    if (ARTICLE_STATUSES.includes(status)) { where.push("status = ?"); binds.push(status); }
    if (q) { where.push("(title LIKE ? OR summary LIKE ? OR category LIKE ?)"); binds.push("%" + q + "%", "%" + q + "%", "%" + q + "%"); }
    const clause = where.length ? " WHERE " + where.join(" AND ") : "";
    await ensurePublishTable(db);
    const total = await db.prepare("SELECT COUNT(*) AS count FROM articles" + clause).bind(...binds).first();
    // status는 관리자 상태, site_published는 실제 사이트 발행 기록 유무로 구분한다.
    const rows = await db.prepare("SELECT id, candidate_id, slug, title, subtitle, summary, category, tags_json, author_name, status, scheduled_at, published_at, created_at, updated_at, EXISTS (SELECT 1 FROM publish_records WHERE publish_records.article_id = articles.id) AS site_published FROM articles" + clause + " ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(...binds, limit, offset).all();
    return json({ ok: true, total: total?.count || 0, articles: rows.results || [] });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    const title = cleanString(body?.title, 300);
    if (!title) return fail(400, "invalid_title", "기사 제목이 필요합니다.");
    const slug = cleanString(body?.slug, 160) ? slugify(cleanString(body.slug, 160)) : slugify(title) + "-" + Date.now();
    const inserted = await db.prepare("INSERT INTO articles (slug, title, subtitle, summary, body_markdown, category, tags_json, author_name, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(slug, title, cleanString(body?.subtitle, 300) || null, cleanString(body?.summary, 2000) || null, cleanString(body?.body_markdown, 100000), cleanString(body?.category, 100) || null, "[]", session.sub, "draft").run();
    return json({ ok: true, id: inserted.meta?.last_row_id }, 201);
  } catch (error) { return serverError(error); }
}
