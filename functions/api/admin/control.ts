import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "./_lib";

/* 전지전능 컨트롤: 후보·기사 일괄/개별 삭제와 상태·우선순위 제어.
   삭제는 admin 전용 + confirm:true 필수. 기사 삭제는 편집 DB 기사와 연관
   기록(출처·주장·근거·검수·품질·발행 기록)을 함께 지운다.
   독자 사이트에 이미 발행된 GitHub 게시물 파일은 건드리지 않는다. */

const CANDIDATE_STATUSES = ["discovered", "reviewing", "approved", "rejected", "drafted", "published", "archived"];
const ARTICLE_STATUSES = ["draft", "in_review", "approved", "scheduled", "published", "rejected", "archived"];

function parseIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const ids = value.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0);
  return [...new Set(ids)].slice(0, 1000);
}
const placeholders = (ids: number[]) => ids.map(() => "?").join(",");
// D1은 쿼리당 바인딩 파라미터 상한(100)이 있어 전체 삭제처럼 id가 많으면
// 한 번에 IN (...)에 넣을 때 서버 오류가 난다. 50개씩 나눠 실행한다.
function chunks(ids: number[], size = 50): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

async function resolveIds(db: any, table: string, body: any): Promise<number[] | Response> {
  if (body?.all === true) {
    const rows = await db.prepare("SELECT id FROM " + table + " ORDER BY id").all();
    return (rows.results || []).map((r: any) => Number(r.id));
  }
  const ids = parseIds(body?.ids);
  if (!ids.length) return fail(400, "no_ids", "선택된 항목이 없습니다.");
  return ids;
}

async function deleteCandidates(db: any, ids: number[]) {
  if (!ids.length) return 0;
  for (const part of chunks(ids)) {
    const ph = placeholders(part);
    await db.batch([
      db.prepare("UPDATE articles SET candidate_id = NULL WHERE candidate_id IN (" + ph + ")").bind(...part),
      db.prepare("DELETE FROM editorial_reviews WHERE candidate_id IN (" + ph + ")").bind(...part),
      db.prepare("DELETE FROM article_candidates WHERE id IN (" + ph + ")").bind(...part),
    ]);
  }
  return ids.length;
}

async function deleteArticles(db: any, ids: number[]) {
  if (!ids.length) return 0;
  for (const part of chunks(ids)) await deleteArticleChunk(db, part);
  return ids.length;
}

async function deleteArticleChunk(db: any, ids: number[]) {
  const ph = placeholders(ids);
  const stmts = [
    "DELETE FROM claim_evidence WHERE claim_id IN (SELECT id FROM claims WHERE article_id IN (" + ph + "))",
    "DELETE FROM claims WHERE article_id IN (" + ph + ")",
    "DELETE FROM article_sources WHERE article_id IN (" + ph + ")",
    "DELETE FROM editorial_reviews WHERE article_id IN (" + ph + ")",
    "DELETE FROM quality_gate_results WHERE article_id IN (" + ph + ")",
    "DELETE FROM publish_records WHERE article_id IN (" + ph + ")",
    "DELETE FROM articles WHERE id IN (" + ph + ")",
  ];
  // 선택 테이블이 아직 없을 수 있어 개별 실행하고 없는 테이블 오류는 무시한다.
  for (const sql of stmts) {
    try { await db.prepare(sql).bind(...ids).run(); }
    catch (e: any) { if (!/no such table/i.test(String(e?.message || e))) throw e; }
  }
  return ids.length;
}

export async function onRequestPost(context: any) {
  try {
    const body = await readJson(context.request);
    const action = String(body?.action || "");
    const isDelete = action.endsWith("_delete") || action === "cleanup";
    const session = await authorize(context, { minRole: isDelete ? "admin" : "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    if (isDelete && body?.confirm !== true) return fail(400, "confirm_required", "삭제 확인이 필요합니다.");

    if (action === "candidates_delete" || action === "candidates_update") {
      const ids = await resolveIds(db, "article_candidates", body);
      if (isResponse(ids)) return ids;
      if (action === "candidates_delete") {
        const deleted = await deleteCandidates(db, ids);
        return json({ ok: true, deleted });
      }
      const sets: string[] = []; const binds: unknown[] = [];
      if (body?.status !== undefined) {
        if (!CANDIDATE_STATUSES.includes(body.status)) return fail(400, "invalid_status", "허용되지 않은 후보 상태입니다.");
        sets.push("status = ?"); binds.push(body.status);
      }
      if (body?.priority !== undefined) {
        const p = Number(body.priority);
        if (!Number.isFinite(p)) return fail(400, "invalid_priority", "우선순위가 올바르지 않습니다.");
        sets.push("priority = ?"); binds.push(Math.min(100, Math.max(0, Math.round(p))));
      }
      if (body?.priorityDelta !== undefined) {
        const d = Number(body.priorityDelta);
        if (!Number.isFinite(d)) return fail(400, "invalid_priority", "우선순위가 올바르지 않습니다.");
        sets.push("priority = MIN(100, MAX(0, priority + ?))"); binds.push(Math.round(d));
      }
      if (!sets.length) return fail(400, "nothing_to_update", "변경할 항목이 없습니다.");
      sets.push("updated_at = CURRENT_TIMESTAMP");
      let updated = 0;
      for (const part of chunks(ids)) {
        const r = await db.prepare("UPDATE article_candidates SET " + sets.join(", ") + " WHERE id IN (" + placeholders(part) + ")").bind(...binds, ...part).run();
        updated += r.meta?.changes ?? part.length;
      }
      return json({ ok: true, updated });
    }

    if (action === "articles_delete" || action === "articles_update") {
      const ids = await resolveIds(db, "articles", body);
      if (isResponse(ids)) return ids;
      if (action === "articles_delete") {
        const deleted = await deleteArticles(db, ids);
        return json({ ok: true, deleted });
      }
      if (!ARTICLE_STATUSES.includes(body?.status)) return fail(400, "invalid_status", "허용되지 않은 기사 상태입니다.");
      // 발행됨은 상태 변경으로 만들 수 없다. 승인 상태에서 발행 버튼으로만 실제 발행된다.
      // 반대로 발행됨에서 승인됨 등 다른 상태로 되돌리는 것은 자유롭다(사이트 게시물은 남음).
      if (body.status === "published") return fail(409, "use_publish_button", "발행됨 상태는 상태 변경으로 만들 수 없습니다. 승인 상태에서 발행 버튼을 누르세요.");
      let updated = 0;
      for (const part of chunks(ids)) {
        const r = await db.prepare("UPDATE articles SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id IN (" + placeholders(part) + ")").bind(body.status, ...part).run();
        updated += r.meta?.changes ?? part.length;
      }
      return json({ ok: true, updated });
    }

    if (action === "cleanup") {
      // 대시보드 정리: 후보 전체 삭제 + 보관/반려 기사 삭제(선택)
      const cand = await resolveIds(db, "article_candidates", { all: true });
      if (isResponse(cand)) return cand;
      const deletedCandidates = await deleteCandidates(db, cand);
      let deletedArticles = 0;
      if (body?.includeArchivedArticles === true) {
        const rows = await db.prepare("SELECT id FROM articles WHERE status IN ('archived','rejected')").all();
        deletedArticles = await deleteArticles(db, (rows.results || []).map((r: any) => Number(r.id)));
      }
      return json({ ok: true, deletedCandidates, deletedArticles });
    }

    return fail(400, "invalid_action", "알 수 없는 제어 작업입니다.");
  } catch (error) { return serverError(error); }
}
