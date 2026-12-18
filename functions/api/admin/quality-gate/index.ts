import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../_lib";
import { countFactCheckClaims, ensureFactCheckClaims, MIN_FACT_CHECK_CLAIMS } from "../_fact-check-repair.js";
import { runAgent } from "../agents/_runner";
import { ensureQualityGateTable, evaluateQualityGate, runQualityGate } from "./_gate";
import { deterministicRepair, draftContextFor, loadGateInputs } from "../_deterministic-repair";
import { proseChars } from "../_post-rules";

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await ensureQualityGateTable(db);
    const url = new URL(context.request.url);
    const ids = (url.searchParams.get("ids") || "").split(",").map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0).slice(0, 100);
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      const rows = await db.prepare("SELECT q.* FROM quality_gate_results q JOIN (SELECT article_id, MAX(id) AS max_id FROM quality_gate_results WHERE article_id IN (" + placeholders + ") GROUP BY article_id) latest ON latest.max_id = q.id").bind(...ids).all();
      return json({ ok: true, results: rows.results || [] });
    }
    const articleId = Number(url.searchParams.get("articleId"));
    if (!Number.isInteger(articleId) || articleId <= 0) return fail(400, "invalid_id", "articleId가 필요합니다.");
    const rows = await db.prepare("SELECT * FROM quality_gate_results WHERE article_id = ? ORDER BY id DESC LIMIT 20").bind(articleId).all();
    const history = rows.results || [];
    return json({ ok: true, latest: history[0] || null, history });
  } catch (error) { return serverError(error); }
}

async function repairMissingFactCheck(context: any, db: any, articleId: number, actor: string) {
  const before = await countFactCheckClaims(db, articleId);
  if (before >= MIN_FACT_CHECK_CLAIMS) return { before, after: before, repaired: false };
  const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) return null;
  const candidate = article.candidate_id
    ? await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(article.candidate_id).first()
    : null;
  const sourceRows = await db.prepare("SELECT a.*, s.name AS source_name, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ? ORDER BY a.created_at").bind(articleId).all();
  const sources = sourceRows.results || [];
  const sourceUrls = [...new Set(sources.map((source: any) => source.source_url || source.canonical_url).filter((url: any) => /^https?:\/\//.test(url || "")))];
  const factContext = { article, draft: article, candidate, sources, source_urls: sourceUrls };
  let agentError = "";
  try {
    const factCheck = await runAgent(context.env, "fact_check", {
      candidateId: article.candidate_id || undefined,
      articleId,
      input: factContext,
      actor,
    });
    const afterAgent = await countFactCheckClaims(db, articleId);
    if (afterAgent >= MIN_FACT_CHECK_CLAIMS) {
      return { before, after: afterAgent, repaired: true, ...(factCheck.effects as any) };
    }
  } catch (error: any) {
    agentError = String(error?.message || error);
  }
  const repaired = await ensureFactCheckClaims(db, articleId, factContext);
  return { before, after: repaired.after, repaired: repaired.after > before, claimsInserted: repaired.claimsInserted, evidenceInserted: repaired.evidenceInserted, supplemented: repaired.supplemented, ...(agentError ? { agentError } : {}) };
}

const REVISABLE_STATUSES = ["draft", "in_review", "rejected"];

async function evaluateNow(db: any, articleId: number) {
  const inputs = await loadGateInputs(db, articleId);
  if (!inputs) return null;
  return { ...inputs, gate: evaluateQualityGate(inputs.article, inputs.sources, inputs.claims, inputs.evidence) };
}

/* 기존 초안 AI 직접 수정: 후보를 다시 만들지 않고, 게이트 차단 사유와
   검수 코멘트를 required_changes로 편집 에이전트에 넘겨 같은 기사 id를
   고친다. 수정본이 더 나빠지면 이전 본문으로 되돌린다. 발행하지 않는다. */
async function reviseArticle(context: any, db: any, articleId: number, actor: string, comment: string) {
  const first = await evaluateNow(db, articleId);
  if (!first) return null;
  if (!REVISABLE_STATUSES.includes(first.article.status)) {
    return { error: "발행·승인된 기사는 AI 수정 대상이 아닙니다. 현재 상태: " + first.article.status };
  }
  const before = { total_score: first.gate.total_score, outcome: first.gate.outcome, blockers: first.gate.blockers };
  const repair = await deterministicRepair(db, articleId);
  let current = await evaluateNow(db, articleId);
  const attempts: any[] = [{ type: "deterministic", changed: Boolean(repair?.changed), blockers: current.gate.blockers.length }];
  let aiError = "";
  if (current.gate.blockers.length || comment) {
    const snapshot = current.article;
    const ctx = draftContextFor(snapshot, current.sources);
    const requiredChanges = [
      ...current.gate.blockers.map((b: any) => b.message),
      ...(comment ? ["검수 코멘트: " + comment] : []),
    ];
    try {
      const editing = await runAgent(context.env, "editing", {
        candidateId: snapshot.candidate_id || undefined,
        articleId,
        input: {
          article: { id: snapshot.id, title: snapshot.title, subtitle: snapshot.subtitle, summary: snapshot.summary, body_markdown: snapshot.body_markdown, category: snapshot.category, tags: ctx.tags },
          draft: { title: snapshot.title, subtitle: snapshot.subtitle, summary: snapshot.summary, body_markdown: snapshot.body_markdown, category: snapshot.category, tags: ctx.tags },
          sources: current.sources,
          source_urls: ctx.sourceUrls,
          image_candidates: ctx.imageCandidates,
          required_changes: requiredChanges,
          _gate_blockers: current.gate.blockers,
          _revise_instruction: "아래 required_changes와 _gate_blockers를 전부 고쳐 같은 기사의 제목·요약·본문을 직접 수정하라. 후보를 다시 만들거나 새 기사를 쓰지 마라. 없는 사실·수치·인용·이미지·링크를 만들지 말고, 등록 출처(source_urls)와 본문에 있는 재료만으로 고쳐라. 카테고리 최소 분량을 줄이지 말고, 독자 판단 마지막 줄은 구체적인 1줄 질문으로 끝내며, 본문이 인용한 매체는 출처 목록에 매체명과 함께 남겨라.",
          _draft_context: { title: snapshot.title, summary: snapshot.summary || "", category: snapshot.category, tags: ctx.tags, imageCandidates: ctx.imageCandidates, sourceUrls: ctx.sourceUrls, sourceNames: ctx.sourceNames, metrics: [] },
        },
        actor,
      });
      await deterministicRepair(db, articleId);
      const after = await evaluateNow(db, articleId);
      const worse = after.gate.blockers.length > current.gate.blockers.length
        || proseChars(after.article.body_markdown || "") < Math.min(proseChars(snapshot.body_markdown || ""), 1800);
      if (worse) {
        await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(snapshot.title, snapshot.subtitle, snapshot.summary, snapshot.body_markdown, snapshot.category, snapshot.tags_json, articleId).run();
        attempts.push({ type: "ai", model: editing.model, reverted: true, blockers: after.gate.blockers.length });
      } else {
        attempts.push({ type: "ai", model: editing.model, reverted: false, blockers: after.gate.blockers.length, changes: editing.output?.changes || [] });
        current = after;
      }
    } catch (error: any) {
      aiError = String(error?.message || error);
      attempts.push({ type: "ai", error: aiError });
    }
  }
  const result = await runQualityGate(db, articleId, actor);
  return { before, result, attempts, ...(aiError ? { aiError } : {}) };
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    const body = await readJson(context.request);
    const articleId = Number(body?.articleId);
    if (!Number.isInteger(articleId) || articleId <= 0) return fail(400, "invalid_id", "articleId가 올바르지 않습니다.");
    // 기존 초안(id=11처럼 주장 0건으로 남은 기사)도 게이트를 다시 누르면
    // 사실 검증 주장·근거를 먼저 복구하고 그 상태로 점수를 다시 매긴다.
    const factCheckRepair = await repairMissingFactCheck(context, db, articleId, session.sub);
    if (!factCheckRepair) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    if (body?.action === "revise") {
      const revision = await reviseArticle(context, db, articleId, session.sub, String(body?.comment || "").slice(0, 5000));
      if (!revision) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
      if ((revision as any).error) return fail(409, "not_revisable", (revision as any).error);
      return json({ ok: true, result: revision.result, revision, factCheckRepair }, 201);
    }
    const repair = await deterministicRepair(db, articleId);
    const result = await runQualityGate(db, articleId, session.sub);
    if (!result) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, result, factCheckRepair, deterministicRepair: repair }, 201);
  } catch (error) { return serverError(error); }
}
