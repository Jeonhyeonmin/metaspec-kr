/* Editorial Quality Gate (stage 5): deterministic 35-point scoring. Fact 15 + Logic 10 + Editing 10.
   발행 기준은 EDITORIAL_GUIDELINES 35점 평가와 맞춘다: 30~35 발행,
   25~29 보완 후 재평가, 24 이하 재작성. 여기에 post-rules-v2 기계 검증
   (분량·이미지·금지 표현·1인칭·표·출처 링크 등) 위반을 차단 사유로 더한다. */
import { normalizeSourceUrl, proseChars, validatePost } from "../_post-rules";
import { criticalReviewChecks, qualityScore100 } from "../agents/_editorial-contract.js";
import { dataFeatureBlockers, parseArticleMetadata } from "../_data-features.js";
import EDITORIAL_POLICY from "../_editorial-policy.js"; /* 원본: src/data/editorial-policy.json (생성 모듈, check_prompt_sync 검사) */
export type GateOutcome = "publish_candidate" | "needs_revision" | "hold" | "rejected";
export interface Blocker { code: string; severity: "block" | "hold" | "revise"; message: string; }
export interface GateResult {
  fact_score: number; logic_score: number; editing_score: number; total_score: number;
  outcome: GateOutcome; blockers: Blocker[]; breakdown: Record<string, number>;
  /* 100점 평가(2026-12-19 개편): 사실 25·분석 25·사례/근거 20·
     논리 15·문체 15. 80점 미만은 자동 게시하지 않는다. */
  overall_score: number; score_breakdown_100: Record<string, number>;
  publication_recommendation: string; critical_issues: Record<string, string[]>;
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
  /* 미확인 주장이 소수면 사실 점수(claims 비율)로 이미 감점된다.
     이를 revise 차단으로 또 걸면 30점 이상이어도 영원히
     needs_revision이 되고, 본문을 고쳐도 주장 행은 그대로라
     수정 버튼으로도 풀리지 않는다(id=22). 문서 기준대로
     대부분일 때만 hold로 막고, 소수는 breakdown에 남긴다. */
  breakdown.unverified_claims = unverified;
  if (claims.length && unverified / claims.length > 0.75) blockers.push({ code: "unverified_majority", severity: "hold", message: "미확인 핵심 주장이 대부분입니다." });
  fact = clamp(fact, 15);

  /* Logic verification: 10 */
  breakdown.summary = summary.length >= 30 ? 2 : summary.length > 0 ? 1 : 0;
  if (!summary) blockers.push({ code: "no_summary", severity: "revise", message: "요약이 없습니다." });
  breakdown.subtitle = article?.subtitle ? 1 : 0;
  const prose = proseChars(body);
  breakdown.prose_chars = prose;
  breakdown.body_length = prose >= EDITORIAL_POLICY.body_chars.min && prose <= EDITORIAL_POLICY.body_chars.max ? 3 : prose >= 2000 && prose <= 6000 ? 2 : prose >= 1000 ? 1 : 0; /* 분량 차단 사유는 validatePost가 실제 글자수와 함께 낸다 */
  const headings = (body.match(/^#{1,3}\s/gm) || []).length;
  breakdown.structure = headings >= 2 ? 2 : headings === 1 ? 1 : 0;
  // 이미지·캡션·표·소제목 블록은 문단으로 세지 않는다. 빈 섹션을 이미지로 채워도 논리 점수가 오르지 않게 한다.
  const paragraphs = body.split(/\n\s*\n/).filter((p) => { const t = p.trim(); return t.length > 20 && !t.startsWith("#") && !t.startsWith("|") && !t.startsWith("![") && !t.startsWith("*"); }).length;
  breakdown.paragraphs = paragraphs >= 4 ? 2 : paragraphs >= 2 ? 1 : 0;
  const logic = clamp(breakdown.summary + breakdown.subtitle + breakdown.body_length + breakdown.structure + breakdown.paragraphs, 10);

  /* Editing verification: 10 */
  breakdown.category = article?.category ? 2 : 0;
  if (!article?.category) blockers.push({ code: "no_category", severity: "revise", message: "분류가 없습니다." });
  breakdown.tags = Array.isArray(tags) && tags.length >= 3 && tags.length <= 6 ? 2 : Array.isArray(tags) && tags.length >= 1 ? 1 : 0;
  // 슬러그는 영단어 하이픈 형태만 허용한다(숫자·해시·타임스탬프 슬러그 금지).
  breakdown.slug = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(String(article?.slug || "")) ? 1 : 0;
  if (!breakdown.slug) blockers.push({ code: "slug", severity: "revise", message: "슬러그가 영단어 하이픈 형태가 아닙니다." });
  const placeholder = /(TODO|FIXME|lorem ipsum|미작성|작성 예정|placeholder)/i.test(title + " " + summary + " " + body);
  breakdown.no_placeholder = placeholder ? 0 : 2;
  if (placeholder) blockers.push({ code: "placeholder", severity: "block", message: "미완성 표시(TODO 등)가 남아 있습니다." });
  const clickbait = /(충격|경악|소름|대박|미쳤다|레전드)/.test(title) || (title.match(/!/g) || []).length >= 2;
  breakdown.title_tone = title.length >= 10 && title.length <= 80 && !clickbait ? 2 : title.length > 0 && !clickbait ? 1 : 0;
  if (clickbait) blockers.push({ code: "clickbait_title", severity: "revise", message: "제목이 과장·자극적 표현을 포함합니다." });
  breakdown.author = article?.author_name ? 1 : 0;
  const editing = clamp(breakdown.category + breakdown.tags + breakdown.slug + breakdown.no_placeholder + breakdown.title_tone + breakdown.author, 10);

  /* post-rules-v2 기계 검증: 위반은 점수와 무관하게 발행을 막는다. */
  const sourceUrls = sources
    .map((s: any) => s?.url || s?.source_url || s?.canonical_url)
    .filter((url: any) => typeof url === "string" && /^https?:\/\//.test(url));
  const postGate = validatePost({
    category: article?.category,
    title,
    body,
    description: summary,
    tags: Array.isArray(tags) ? tags : [],
    // 플레이 메모 기록이 없는 AI 기사는 1인칭 체험을 차단한다.
    // 사람 작성 기사는 메모 보유로 간주해 이 검사만 건너뛴다.
    playMemo: Boolean(article?.play_memo) || (article?.author_name && article.author_name !== "ai-writing"),
    allowedSourceUrls: sourceUrls.length ? new Set(sourceUrls) : null,
    rumor: article?.category === "유출 검증" ? article : null,
  });
  breakdown.post_rules_violations = postGate.violations.length;
  for (const violation of postGate.violations) {
    if (!blockers.some((b) => b.code === violation.code)) blockers.push(violation);
  }

  const emptySections = postGate.violations.filter((v) => v.code === "empty_section").length;
  const avatarImages = postGate.violations.filter((v) => v.code === "image_avatar").length;
  breakdown.empty_sections = emptySections;
  breakdown.avatar_images = avatarImages;
  const logicAdjusted = clamp(logic - Math.min(6, emptySections * 2), 10);
  const editingAdjusted = clamp(editing - Math.min(4, avatarImages * 2 + emptySections), 10);
  /* 치명 오류 차단 (TASK 04): 근거 URL이 등록 출처에 없으면 출처
     조작 가능성으로 보고 점수와 무관하게 막는다. */
  const registeredUrls = new Set(sourceUrls.map(normalizeSourceUrl));
  const fabricatedEvidence = evidence.filter((e: any) => {
    const url = e?.evidence_url || e?.canonical_url || e?.url;
    return url && registeredUrls.size && !registeredUrls.has(normalizeSourceUrl(url));
  });
  if (fabricatedEvidence.length) {
    blockers.push({ code: "fabricated_source", severity: "block", message: "등록된 출처에 없는 근거 URL이 " + fabricatedEvidence.length + "건 있습니다. 출처 조작 여부를 확인하세요." });
  }
  /* 데이터 기능 검사: metrics·투표·스팀 실측이 비면 발행 글의
     위젯이 전부 빈 상태가 되므로 차단 사유로 잡아 보강하게 한다. */
  const metadata = parseArticleMetadata(article);
  breakdown.data_metrics = metadata.metrics?.length || 0;
  breakdown.data_features = Object.keys(metadata).length;
  for (const blocker of dataFeatureBlockers(metadata, article)) {
    if (!blockers.some((b) => b.code === blocker.code)) blockers.push(blocker);
  }
  const critical = criticalReviewChecks({ title, summary, body_markdown: body });
  for (const issue of critical.source_issues) {
    if (!blockers.some((b) => b.message === issue)) blockers.push({ code: "source_mismatch", severity: "revise", message: issue });
  }
  const total = fact + logicAdjusted + editingAdjusted;
  const score100 = qualityScore100({ factScore: fact, logicScore: logicAdjusted, editingScore: editingAdjusted, sources, claims, violations: postGate.violations, critical, body, category: article?.category || "", title, summary, tags });
  breakdown.overall_score_100 = score100.overall_score;
  breakdown.score_breakdown_100 = score100.breakdown;
  if (score100.overall_score < EDITORIAL_POLICY.quality.pass_score && !blockers.some((b) => b.code === "quality_below_80")) {
    const weak = Object.entries(score100.breakdown).sort((a: any, b: any) => a[1] - b[1]).slice(0, 2).map(([k, v]: any) => k + " " + v).join(", ");
    blockers.push({ code: "quality_below_80", severity: "revise", message: "품질 점수 " + score100.overall_score + "/100으로 " + EDITORIAL_POLICY.quality.pass_score + "점 미만이라 자동 게시하지 않습니다. 약한 항목: " + weak + ". 재료에 있는 구체 사실과 비교·해석을 보강하거나 근거 없는 부분을 지우세요." });
  }
  let outcome: GateOutcome;
  if (total < 15 || falseClaims > 0 || placeholder || blockers.some((b) => b.severity === "block")) outcome = "rejected";
  else if (blockers.some((b) => b.severity === "hold") || total < 25) outcome = "hold";
  else if (total < EDITORIAL_POLICY.quality.gate35_publish_min || score100.overall_score < EDITORIAL_POLICY.quality.pass_score || blockers.some((b) => b.severity === "revise")) outcome = "needs_revision";
  else outcome = "publish_candidate";
  return { fact_score: fact, logic_score: logicAdjusted, editing_score: editingAdjusted, total_score: total, outcome, blockers, breakdown, overall_score: score100.overall_score, score_breakdown_100: score100.breakdown, publication_recommendation: outcome === "rejected" ? "rewrite_or_discard" : score100.publication_recommendation, critical_issues: critical };
}

export async function articleContentHash(article: any): Promise<string> {
  const value = [article?.title, article?.subtitle, article?.summary, article?.body_markdown, article?.category, article?.tags_json, article?.slug, article?.metadata_json].join("\n");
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
  if (latest.outcome !== "publish_candidate") {
    let blockers: any[] = [];
    try { blockers = JSON.parse(latest.blockers_json || "[]"); } catch { blockers = []; }
    const detail = blockers.slice(0, 3).map((b: any) => b.message).filter(Boolean).join(" ");
    return { ok: false, reason: "품질 게이트 결과 " + latest.outcome + " (" + latest.total_score + "/35)로는 발행할 수 없습니다." + (detail ? " 차단 사유: " + detail : ""), latest };
  }
  const currentHash = await articleContentHash(article);
  if (currentHash !== latest.content_hash) return { ok: false, reason: "품질 게이트 이후 기사가 수정되었습니다. 게이트를 다시 실행하세요.", latest };
  return { ok: true, latest };
}
