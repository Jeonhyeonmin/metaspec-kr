/* Editorial Quality Gate (stage 5): deterministic 35-point scoring. Fact 15 + Logic 10 + Editing 10. */
export type GateOutcome = "publish_candidate" | "needs_revision" | "hold" | "rejected";
export interface Blocker { code: string; severity: "block" | "hold" | "revise"; message: string; }
export interface GateResult {
  fact_score: number; logic_score: number; editing_score: number; total_score: number;
  outcome: GateOutcome; blockers: Blocker[]; breakdown: Record<string, number>;
}

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, Math.round(value)));

export function evaluateQualityGate(article: any, sources: any[], claims: any[], evidence: any[] = []): GateResult {
  const blockers: Blocker[] = [];
  const breakdown: Record<string, number> = {};
  const body = String(article?.body_markdown || "");
  const title = String(article?.title || "");
  const summary = String(article?.summary || "");
  let tags: any[] = [];
  try { tags = JSON.parse(article?.tags_json || "[]"); } catch (e) { tags = []; }

  /* Fact verification: 15 */
  let fact = 0;
  breakdown.sources = sources.length >= 2 ? 5 : sources.length === 1 ? 3 : 0;
  if (!sources.length) blockers.push({ code: "no_sources", severity: "hold", message: "출처가 없어 사실 검증이 불가능합니다." });
  const reliabilities = sources.map((s) => Number(s.reliability_score)).filter((v) => Number.isFinite(v) && v > 0);
  const avgReliability = reliabilities.length ? reliabilities.reduce((a, b) => a + b, 0) / reliabilities.length : 0;
  const normalizedReliability = avgReliability > 1 ? avgReliability / 100 : avgReliability;
  breakdown.source_reliability = !sources.length ? 0 : normalizedReliability >= 0.8 ? 4 : normalizedReliability >= 0.6 ? 3 : normalizedReliability >= 0.4 ? 2 : 1;
  const supported = claims.filter((c) => c.verification_status === "supported").length;
  const partially = claims.filter((c) => c.verification_status === "partially_true").length;
  const disputed = claims.filter((c) => c.verification_status === "disputed").length;
  const falseClaims = claims.filter((c) => c.verification_status === "false").length;
  const unverified = claims.filter((c) => c.verification_status === "unverified" || c.verification_status === "pending").length;
  if (!claims.length) {
    breakdown.claims = 0;
    blockers.push({ code: "no_claims", severity: "hold", message: "Fact-check 주장 검증이 실행되지 않았습니다." });
  } else {
    const ratio = (supported + partially * 0.5) / claims.length;
    breakdown.claims = ratio >= 0.8 ? 6 : ratio >= 0.5 ? 4 : ratio > 0 ? 2 : 0;
    if (evidence.length) breakdown.claims = Math.min(6, breakdown.claims + 0);
  }
  fact = breakdown.sources + breakdown.source_reliability + breakdown.claims;
  if (falseClaims) { fact -= 6; blockers.push({ code: "false_claim", severity: "block", message: "거짓으로 판정된 주장이 " + falseClaims + "건 있습니다." }); }
  if (disputed) { fact -= 3; blockers.push({ code: "disputed_claim", severity: "hold", message: "논쟁 중인 주장이 " + disputed + "건 있습니다." }); }
  if (unverified > 0 && unverified / claims.length <= 0.5) blockers.push({ code: "unverified_claims", severity: "revise", message: "미확인 주장이 남아 있습니다." });
  if (claims.length && unverified / claims.length > 0.5) blockers.push({ code: "unverified_majority", severity: "hold", message: "미확인 주장이 절반을 넘습니다." });
  fact = clamp(fact, 15);

  /* Logic verification: 10 */
  breakdown.summary = summary.length >= 30 ? 2 : summary.length > 0 ? 1 : 0;
  if (!summary) blockers.push({ code: "no_summary", severity: "revise", message: "요약이 없습니다." });
  breakdown.subtitle = article?.subtitle ? 1 : 0;
  breakdown.body_length = body.length >= 800 ? 3 : body.length >= 400 ? 2 : body.length >= 200 ? 1 : 0;
  if (body.length < 200) blockers.push({ code: "body_too_short", severity: "revise", message: "본문이 200자 미만입니다." });
  const headings = (body.match(/^#{1,3}\s/gm) || []).length;
  breakdown.structure = headings >= 2 ? 2 : headings === 1 ? 1 : 0;
  const paragraphs = body.split(/\n\s*\n/).filter((p) => p.trim().length > 20).length;
  breakdown.paragraphs = paragraphs >= 4 ? 2 : paragraphs >= 2 ? 1 : 0;
  const logic = clamp(breakdown.summary + breakdown.subtitle + breakdown.body_length + breakdown.structure + breakdown.paragraphs, 10);

  /* Editing verification: 10 */
  breakdown.category = article?.category ? 2 : 0;
  if (!article?.category) blockers.push({ code: "no_category", severity: "revise", message: "분류가 없습니다." });
  breakdown.tags = Array.isArray(tags) && tags.length >= 2 ? 2 : Array.isArray(tags) && tags.length === 1 ? 1 : 0;
  breakdown.slug = /^[a-z0-9\uAC00-\uD7A3]+(?:-[a-z0-9\uAC00-\uD7A3]+)*$/.test(String(article?.slug || "")) ? 1 : 0;
  const placeholder = /(TODO|FIXME|lorem ipsum|미작성|작성 예정|placeholder)/i.test(title + " " + summary + " " + body);
  breakdown.no_placeholder = placeholder ? 0 : 2;
  if (placeholder) blockers.push({ code: "placeholder", severity: "block", message: "미완성 표시(TODO 등)가 남아 있습니다." });
  const clickbait = /(충격|경악|소름|대박|미쳤다|레전드)/.test(title) || (title.match(/!/g) || []).length >= 2;
  breakdown.title_tone = title.length >= 10 && title.length <= 80 && !clickbait ? 2 : title.length > 0 && !clickbait ? 1 : 0;
  if (clickbait) blockers.push({ code: "clickbait_title", severity: "revise", message: "제목이 과장·자극적 표현을 포함합니다." });
  breakdown.author = article?.author_name ? 1 : 0;
  const editing = clamp(breakdown.category + breakdown.tags + breakdown.slug + breakdown.no_placeholder + breakdown.title_tone + breakdown.author, 10);

  const total = fact + logic + editing;
  let outcome: GateOutcome;
  if (total < 15 || falseClaims > 0 || placeholder) outcome = "rejected";
  else if (blockers.some((b) => b.severity === "hold") || total < 20) outcome = "hold";
  else if (total < 28 || blockers.some((b) => b.severity === "revise")) outcome = "needs_revision";
  else outcome = "publish_candidate";
  return { fact_score: fact, logic_score: logic, editing_score: editing, total_score: total, outcome, blockers, breakdown };
}

export async function articleContentHash(article: any): Promise<string> {
  const value = [article?.title, article?.subtitle, article?.summary, article?.body_markdown, article?.category, article?.tags_json, article?.slug].join("\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ensureQualityGateTable(db: any) {
  await db.prepare("CREATE TABLE IF NOT EXISTS quality_gate_results (id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL, fact_score INTEGER NOT NULL, logic_score INTEGER NOT NULL, editing_score INTEGER NOT NULL, total_score INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN (\"publish_candidate\", \"needs_revision\", \"hold\", \"rejected\")), blockers_json TEXT NOT NULL DEFAULT \"[]\", breakdown_json TEXT NOT NULL DEFAULT \"{}\", content_hash TEXT NOT NULL, evaluated_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_quality_gate_article ON quality_gate_results(article_id, id DESC)").run();
}

export async function runQualityGate(db: any, articleId: number, evaluatedBy: string) {
  await ensureQualityGateTable(db);
  const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) return null;
  const sources = await db.prepare("SELECT a.*, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ?").bind(articleId).all();
  const claims = await db.prepare("SELECT * FROM claims WHERE article_id = ?").bind(articleId).all();
  const evidence = await db.prepare("SELECT e.* FROM claim_evidence e JOIN claims c ON c.id = e.claim_id WHERE c.article_id = ?").bind(articleId).all();
  const result = evaluateQualityGate(article, sources.results || [], claims.results || [], evidence.results || []);
  const contentHash = await articleContentHash(article);
  const inserted = await db.prepare("INSERT INTO quality_gate_results (article_id, fact_score, logic_score, editing_score, total_score, outcome, blockers_json, breakdown_json, content_hash, evaluated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(articleId, result.fact_score, result.logic_score, result.editing_score, result.total_score, result.outcome, JSON.stringify(result.blockers), JSON.stringify(result.breakdown), contentHash, evaluatedBy).run();
  const decision = result.outcome === "publish_candidate" ? "approved" : result.outcome === "rejected" ? "rejected" : "changes_requested";
  await db.prepare("INSERT INTO editorial_reviews (article_id, candidate_id, reviewer_type, reviewer_name, decision, score, notes) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(articleId, article.candidate_id || null, "agent", "quality-gate", decision, Math.round((result.total_score / 35) * 100), JSON.stringify({ qualityGate: result })).run();
  return { id: inserted.meta?.last_row_id, article_id: articleId, ...result, blockers_json: JSON.stringify(result.blockers), breakdown_json: JSON.stringify(result.breakdown), content_hash: contentHash, evaluated_by: evaluatedBy, created_at: new Date().toISOString() };
}

/** Publish-time re-verification used by transition and publishing pipeline. */
export async function assertPublishable(db: any, article: any): Promise<{ ok: boolean; reason?: string; latest?: any }> {
  await ensureQualityGateTable(db);
  const latest = await db.prepare("SELECT * FROM quality_gate_results WHERE article_id = ? ORDER BY id DESC LIMIT 1").bind(article.id).first();
  if (!latest) return { ok: false, reason: "품질 게이트가 실행되지 않았습니다. Review 화면에서 먼저 실행하세요." };
  if (latest.outcome !== "publish_candidate") return { ok: false, reason: "품질 게이트 결과 " + latest.outcome + " (" + latest.total_score + "/35)로는 발행할 수 없습니다.", latest };
  const currentHash = await articleContentHash(article);
  if (currentHash !== latest.content_hash) return { ok: false, reason: "품질 게이트 이후 기사가 수정되었습니다. 게이트를 다시 실행하세요.", latest };
  return { ok: true, latest };
}
