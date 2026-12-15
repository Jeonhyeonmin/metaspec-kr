import { ensureCandidateColumns } from "./_candidate-i18n";
import { authorize, editorialDb, isResponse, json, serverError } from "./_lib";

/* 에이전트 내부 오류 원문(스택·API 응답 등)은 화면에 내보내지 않는다.
   원인 유형만 한 줄 한국어 사유로 바꿔 전달한다. */
function runErrorReason(status: unknown, message: unknown): string | null {
  const text = String(message || "");
  if (status !== "failed" && !text) return null;
  if (/timeout|timed out|deadline|524|504/i.test(text)) return "응답 시간이 초과되어 실패했습니다.";
  if (/429|rate.?limit|quota|too many requests/i.test(text)) return "요청 한도에 걸려 실패했습니다. 잠시 후 다시 실행하세요.";
  if (/401|403|unauthorized|forbidden|api.?key|auth/i.test(text)) return "인증 또는 권한 문제로 실패했습니다.";
  if (/json|parse|unexpected token|invalid response/i.test(text)) return "응답 형식을 해석하지 못해 실패했습니다.";
  if (/fetch|network|econn|socket|dns/i.test(text)) return "외부 서비스 연결에 실패했습니다.";
  if (/sql|database|d1|no such table|no such column/i.test(text)) return "데이터 저장 과정에서 실패했습니다.";
  if (/model|gemini|openai|anthropic/i.test(text)) return "AI 모델 호출에 실패했습니다.";
  return "실행 중 오류가 발생했습니다. 잠시 후 다시 실행하세요.";
}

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
    await ensureCandidateColumns(db);
    const recentCandidates = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.status, c.priority, c.category, c.discovered_at, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.discovered_at DESC LIMIT 8").all();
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
      recentRuns: (recentRuns.results || []).map((run: any) => {
        const { error_message, ...rest } = run;
        return { ...rest, error_reason: runErrorReason(run.status, error_message) };
      }),
    });
  } catch (error) { return serverError(error); }
}
