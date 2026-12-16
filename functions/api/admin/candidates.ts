import { crossSourcesFor, effectivePriority, ensureCandidateColumns, translateCandidates } from "./_candidate-i18n";
import { authorize, clampInt, cleanString, editorialDb, fail, isResponse, json, readJson, serverError } from "./_lib";
import { createDraftFromCandidate } from "./_draft-system";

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
    await ensureCandidateColumns(db);
    const rows = await db.prepare("SELECT c.*, s.name AS source_name, s.reliability_score, a.id AS article_id FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id LEFT JOIN articles a ON a.candidate_id = c.id" + clause + " ORDER BY c.priority DESC, c.discovered_at DESC LIMIT ? OFFSET ?").bind(...binds, limit, offset).all();
    const candidates = rows.results || [];
    const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
    const pool = poolRows.results || [];
    for (const c of candidates) {
      c.cross_sources = crossSourcesFor(c, pool);
      c.cross_source_count = 1 + c.cross_sources.length;
      c.effective_priority = effectivePriority(c, c.cross_source_count);
      c.single_source = c.cross_source_count <= 1;
    }
    candidates.sort((a: any, b: any) => b.effective_priority - a.effective_priority || String(b.discovered_at).localeCompare(String(a.discovered_at)));
    /* 목록 응답을 막지 않는다. 맨 위 미번역 1건만 백그라운드로 번역해
       다음 새로고침에 반영한다(동기 번역은 524 타임아웃 원인). */
    const pending = candidates.filter((c: any) => !c.title_ko).length;
    if (pending && context.waitUntil) context.waitUntil(translateCandidates(db, context.env, candidates, 1).catch(() => null));
    return json({ ok: true, total: total?.count || 0, candidates, translation: { attempted: 0, translated: 0, pending, error: null } });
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
    if (body?.action === "translate") {
      await ensureCandidateColumns(db);
      const targetId = Number(body.id);
      const rows = Number.isInteger(targetId) && targetId > 0
        ? await db.prepare("SELECT c.*, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id WHERE c.id = ?").bind(targetId).all()
        : await db.prepare("SELECT c.*, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.priority DESC, c.discovered_at DESC LIMIT 50").all();
      const candidates = rows.results || [];
      const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
      const pool = poolRows.results || [];
      for (const c of candidates) {
        c.cross_sources = crossSourcesFor(c, pool);
        c.cross_source_count = 1 + c.cross_sources.length;
        c.effective_priority = effectivePriority(c, c.cross_source_count);
      }
      candidates.sort((a: any, b: any) => b.effective_priority - a.effective_priority || String(b.discovered_at).localeCompare(String(a.discovered_at)));
      const translation = await translateCandidates(db, context.env, candidates, 1);
      const top = candidates[0] ? await db.prepare("SELECT id, title, title_ko, summary_ko, analysis_angle FROM article_candidates WHERE id = ?").bind(candidates[0].id).first() : null;
      return json({ ok: true, translation, top });
    }
    if (body?.action === "create_draft") {
      const candidateId = Number(body.candidateId);
      if (!Number.isInteger(candidateId) || candidateId <= 0) return fail(400, "invalid_id", "후보 id가 올바르지 않습니다.");
      const candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(candidateId).first();
      if (!candidate) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
      const existing = await db.prepare("SELECT id, body_markdown, category, tags_json FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidateId).first();
      const broken = existing && (!existing.category || String(existing.body_markdown || "").includes("편집 브리프") || String(existing.body_markdown || "").length < 500);
      if (existing && !broken) return json({ ok: true, articleId: existing.id, alreadyExisted: true });
      try {
        const result = await createDraftFromCandidate(context.env, db, candidate, session.sub, broken ? existing.id : undefined);
        return json({ ok: true, articleId: result.articleId, regenerated: Boolean(broken), gate: result.gate ? { outcome: result.gate.outcome, total_score: result.gate.total_score, blockers: result.gate.blockers } : null, factCheck: result.factCheck || null }, 201);
      } catch (error: any) {
        return fail(error?.status || 502, error?.code || "draft_failed", error?.message || "초안 생성에 실패했습니다.");
      }
    }
    const title = cleanString(body?.title, 300);
    const url = cleanString(body?.url, 2000);
    if (!title || !/^https?:\/\//.test(url)) return fail(400, "invalid_candidate", "제목과 http(s) URL이 필요합니다.");
    const inserted = await db.prepare("INSERT INTO article_candidates (title, url, canonical_url, summary, topic, category, status, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(title, url, url, cleanString(body?.summary, 2000) || null, cleanString(body?.topic, 200) || null, cleanString(body?.category, 100) || null, "discovered", 35).run();
    return json({ ok: true, id: inserted.meta?.last_row_id }, 201);
  } catch (error) { return serverError(error); }
}
