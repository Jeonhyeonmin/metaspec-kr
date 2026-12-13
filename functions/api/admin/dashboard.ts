import { authorize, editorialDb, isResponse, json, serverError } from "./_lib";

async function counts(db: any, table: string) {
  const result = await db.prepare("SELECT status, COUNT(*) AS count FROM " + table + " GROUP BY status").all();
  const map: Record<string, number> = {};
  for (const row of result.results || []) map[row.status] = row.count;
  return map;
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const candidateCounts = await counts(db, "article_candidates");
    const articleCounts = await counts(db, "articles");
    const recentCandidates = await db.prepare("SELECT c.id, c.title, c.url, c.status, c.priority, c.category, c.discovered_at, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.discovered_at DESC LIMIT 8").all();
    const reviewQueue = await db.prepare("SELECT id, title, category, status, updated_at FROM articles WHERE status = ? ORDER BY updated_at ASC LIMIT 8").bind("in_review").all();
    const recentArticles = await db.prepare("SELECT id, title, category, status, updated_at FROM articles ORDER BY updated_at DESC LIMIT 8").all();
    const recentRuns = await db.prepare("SELECT id, agent_name, run_type, status, model, prompt_version, started_at, finished_at, error_message FROM agent_runs ORDER BY id DESC LIMIT 8").all();
    const totals = await db.prepare("SELECT (SELECT COUNT(*) FROM sources WHERE is_active = 1) AS active_sources, (SELECT COUNT(*) FROM claims) AS claims, (SELECT COUNT(*) FROM editorial_reviews) AS reviews").first();
    return json({
      ok: true,
      user: { email: session.sub, role: session.role },
      candidateCounts,
      articleCounts,
      totals,
      recentCandidates: recentCandidates.results || [],
      reviewQueue: reviewQueue.results || [],
      recentArticles: recentArticles.results || [],
      recentRuns: recentRuns.results || [],
    });
  } catch (error) { return serverError(error); }
}
