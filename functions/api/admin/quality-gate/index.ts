import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../_lib";
import { countFactCheckClaims, ensureFactCheckClaims, MIN_FACT_CHECK_CLAIMS } from "../_fact-check-repair.js";
import { runAgent } from "../agents/_runner";
import { ensureQualityGateTable, evaluateQualityGate, runQualityGate } from "./_gate";
import { proseChars } from "../_post-rules";
import { parseArticleMetadata } from "../_data-features.js";
import { deterministicRepair } from "../_deterministic-repair";
import { buildSourceMaterial, expandInstruction, unusedMaterialFacts } from "../_length-expand.js";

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

/* 승인됐지만 아직 발행 안 된 기사도 수정 대상이다. 예전에는 승인
   상태면 수정 요청이 409로 거부되고 게이트 재실행도 부분 수리만
   돌아, 차단 사유가 영원히 남았다(id=31). 발행된 기사만 제외한다. */
const REVISABLE_STATUSES = ["draft", "in_review", "rejected", "approved"];

async function loadGateInputs(db: any, articleId: number) {
  const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) return null;
  const sourceRows = await db.prepare("SELECT a.*, s.name AS source_name, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ? ORDER BY a.created_at").bind(articleId).all();
  const claims = await db.prepare("SELECT * FROM claims WHERE article_id = ?").bind(articleId).all();
  const evidence = await db.prepare("SELECT e.* FROM claim_evidence e JOIN claims c ON c.id = e.claim_id WHERE c.article_id = ?").bind(articleId).all();
  const sources = sourceRows.results || [];
  return { article, sources, claims: claims.results || [], evidence: evidence.results || [] };
}

function draftContextFor(article: any, sources: any[]) {
  const sourceUrls = [...new Set(sources.map((s: any) => s.source_url || s.canonical_url).filter((u: any) => /^https?:\/\//.test(u || "")))];
  const sourceNames: Record<string, string> = {};
  for (const s of sources) {
    const url = s.source_url || s.canonical_url;
    if (url && s.source_name) sourceNames[url] = s.source_name;
  }
  /* 후보 출처를 이미지 CDN 호스트로 재구성하면 수리가 도메인을 캡션
     출처로 다시 써서 caption_source_domain 차단이 반복됐다(id=31·32).
     등록 출처 매체명을 후보 출처로 넘긴다. */
  const fallbackCredit = Object.values(sourceNames)[0] || "";
  const imageCandidates = [...String(article.body_markdown || "").matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g)]
    .map((m: any) => ({ url: m[2], alt: m[1], source: fallbackCredit }));
  let tags: any[] = [];
  try { tags = JSON.parse(article.tags_json || "[]"); } catch { tags = []; }
  return { sourceUrls, sourceNames, imageCandidates, tags };
}

/* 결정적 수리는 _deterministic-repair 공유 경로 하나만 쓴다.
   게이트 화면에만 있던 복사본은 출처 등록·스팀 실측 보강이
   빠져 같은 차단이 경로마다 다르게 남았다. */
async function evaluateNow(db: any, articleId: number) {
  const inputs = await loadGateInputs(db, articleId);
  if (!inputs) return null;
  return { ...inputs, gate: evaluateQualityGate(inputs.article, inputs.sources, inputs.claims, inputs.evidence) };
}

/* 기존 초안 AI 직접 수정: 후보를 다시 만들지 않고, 게이트 차단 사유와
   검수 코멘트를 required_changes로 편집 에이전트에 넘겨 같은 기사 id를
   고친다. 한 번의 AI 수정으로 차단이 남으면 남은 사유만으로 한 번 더
   시도한다. 예전에는 1회 시도 후 차단이 남아도 "수정 완료"로 끝나
   사용자가 수정 요청을 반복해야 했다. 수정본이 더 나빠지면 이전
   본문으로 되돌리고, 남은 차단 사유는 응답에 그대로 남긴다.
   발행하지 않는다. */
async function reviseArticle(context: any, db: any, articleId: number, actor: string, comment: string) {
  const startedAt = Date.now();
  const first = await evaluateNow(db, articleId);
  if (!first) return null;
  if (!REVISABLE_STATUSES.includes(first.article.status)) {
    return { error: "발행된 기사는 AI 수정 대상이 아닙니다. 현재 상태: " + first.article.status };
  }
  const before = { total_score: first.gate.total_score, outcome: first.gate.outcome, blockers: first.gate.blockers };
  const repair = await deterministicRepair(db, articleId);
  let current = await evaluateNow(db, articleId);
  const attempts: any[] = [{ type: "deterministic", changed: Boolean(repair?.changed), blockers: current.gate.blockers.length }];
  let aiError = "";
  /* 편집 AI가 본문을 고쳐 풀 수 있는 차단만 재시도 대상이다.
     주장 검증 미실행·미확인 과반 같은 hold 차단은 본문 수정으로
     안 풀리므로 AI를 반복 호출하지 않는다. */
  /* quality_below_80은 종합 점수라 단독으로는 재시도 사유가 아니다.
     코멘트 수정 1회나 다른 차단 수정 과정에서 함께 오르지 않으면
     차단으로 남겨 표시하고, 편집 AI를 반복 호출하지 않는다. */
  const editableBlockers = () => current.gate.blockers.filter((b: any) => b.severity === "revise" && b.code !== "quality_below_80");
  for (let pass = 1; pass <= 2; pass++) {
    if (!editableBlockers().length && !(comment && pass === 1)) break;
    const snapshot = current.article;
    const ctx = draftContextFor(snapshot, current.sources);
    const requiredChanges = [
      ...(pass > 1 ? [proseChars(snapshot.body_markdown || "") < 3000 ? "이전 수정에서도 본문이 거의 늘지 않았다. 이번에는 기존 문장을 다듬지 말고, source_material과 _unused_material_facts에서 아직 안 쓴 내용으로 새 문단을 최소 3개 추가해 산문을 3,400자 안팎으로 만들어라. 문단을 지우거나 줄이지 마라." : "이전 수정에서도 아래 차단 사유가 풀리지 않았다. 다른 다듬기보다 이 항목들을 먼저, 실제로 본문에서 고쳐라. 고칠 재료가 없으면 해당 구성 요소(빈 소제목·상투 캡션·쓸모없는 표·차트)를 지워라."] : []),
      ...current.gate.blockers.map((b: any) => b.message),
      ...(comment && pass === 1 ? ["검수 코멘트: " + comment] : []),
    ];
    /* 수동 수정에도 검색 취합 재료를 넘긴다. 예전에는 본문과 출처
       URL만 넘기고 "본문에 있는 재료만으로 고쳐라, 길이를 늘리지
       말라"고 지시해 분량 차단이 수정을 해도 풀리지 않았다. */
    let savedState: any = null;
    if (snapshot.candidate_id) {
      const cand = await db.prepare("SELECT draft_state_json FROM article_candidates WHERE id = ?").bind(snapshot.candidate_id).first().catch(() => null);
      try { savedState = JSON.parse(cand?.draft_state_json || "null"); } catch { savedState = null; }
    }
    const proseBeforePass = proseChars(snapshot.body_markdown || "");
    const shortPass = current.gate.blockers.some((b: any) => b.code === "body_too_short") || proseBeforePass < 3000;
    const unusedFacts = unusedMaterialFacts(savedState?.research, snapshot.body_markdown || "");
    const sourceMaterial = buildSourceMaterial(savedState?.material?.materials || [], "expand");
    try {
      const editing = await runAgent(context.env, "editing", {
        candidateId: snapshot.candidate_id || undefined,
        articleId,
        input: {
          required_changes: requiredChanges,
          _gate_blockers: current.gate.blockers,
          ...(sourceMaterial.length ? { source_material: sourceMaterial } : {}),
          ...(unusedFacts.length ? { _unused_material_facts: unusedFacts } : {}),
          ...(shortPass ? { _expand_instruction: expandInstruction({ prose: proseBeforePass, unusedCount: unusedFacts.length }) } : {}),
          _revise_instruction: "required_changes를 최우선으로 전부 반영해 같은 기사의 제목·요약·본문을 직접 수정하라. 검수 코멘트 항목은 다른 어떤 다듬기보다 먼저 반영하고, 반영 내용을 changes에 항목별로 적어라. 후보를 다시 만들거나 새 기사를 쓰지 마라. 없는 사실·수치·인용·이미지·링크를 만들지 말고, 등록 출처(source_urls)와 source_material·_unused_material_facts에 있는 재료로 고쳐라. " + (shortPass ? "본문이 3,000자 미만이므로 _expand_instruction의 추가 분량을 실제로 채워라. " : "") + "재료에 있는 구체 사실(일정·플랫폼·가격·수치·비교·독자 행동과 마감)은 빠짐없이 풀어 쓰고 요약으로 뭉개지 마라. '확인되지 않았다' 나열과 빈 독자 판단 섹션은 지워라. 산문 없는 소제목은 실제 해석 문장을 쓰거나 소제목을 지우고, 상투 캡션은 실제 장면으로 바꾸거나 캡션을 지우며, 본문이 인용한 매체는 출처 목록에 매체명과 함께 남겨라. data_features의 기존 metrics를 확인하라. metric_not_in_body 차단이면 같은 값을 본문에 자연스럽게 한 번만 넣거나, data_features.metrics에서 그 지표를 본문 수치로 교체·삭제하라. 날짜를 섹션마다 반복해 맞추지 말고, 개발사·퍼블리셔는 metrics가 아니라 developer·publisher 필드에 넣어라.",
          data_features: (() => { const m = parseArticleMetadata(snapshot); return { metrics: m.metrics, developer: m.developer, publisher: m.publisher }; })(),
          draft: { title: snapshot.title, subtitle: snapshot.subtitle, summary: snapshot.summary, body_markdown: snapshot.body_markdown, category: snapshot.category, tags: ctx.tags },
          sources: current.sources.map((x: any) => ({ source_name: x.source_name || null, source_url: x.source_url || x.canonical_url })),
          source_urls: ctx.sourceUrls,
          image_candidates: ctx.imageCandidates,
          _draft_context: { title: snapshot.title, summary: snapshot.summary || "", category: snapshot.category, tags: ctx.tags, imageCandidates: ctx.imageCandidates, sourceUrls: ctx.sourceUrls, sourceNames: ctx.sourceNames, metrics: [] },
        },
        actor,
        budgetOverride: { initialMs: 50000, rewriteMs: 20000, maxOutputTokens: 8192 },
        thinkingLevel: "LOW",
        firstModelMs: 32000,
      });
      await deterministicRepair(db, articleId);
      const after = await evaluateNow(db, articleId);
      /* 길이 제한은 없으므로 짧아졌다는 이유만으로 되돌리지 않는다.
         산문이 붕괴 수준으로 줄거나 차단이 늘 때만 되돌린다. */
      const proseAfter = proseChars(after.article.body_markdown || "");
      const proseBefore = proseChars(snapshot.body_markdown || "");
      const blockerDelta = after.gate.blockers.length - current.gate.blockers.length;
      const revertReason = proseBefore > 400 && proseAfter < Math.max(200, proseBefore * 0.4)
        ? `수정본 산문이 ${proseBefore}자에서 ${proseAfter}자로 붕괴해 이전 본문으로 되돌렸습니다.`
        : blockerDelta >= 2 || (!comment && blockerDelta > 0)
          ? `수정본 차단 사유가 ${current.gate.blockers.length}개에서 ${after.gate.blockers.length}개로 늘어 이전 본문으로 되돌렸습니다.`
          : "";
      const unchanged = after.article.title === snapshot.title && after.article.summary === snapshot.summary
        && String(after.article.body_markdown || "").trim() === String(snapshot.body_markdown || "").trim();
      if (revertReason) {
        await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(snapshot.title, snapshot.subtitle, snapshot.summary, snapshot.body_markdown, snapshot.category, snapshot.tags_json, articleId).run();
        attempts.push({ type: "ai", pass, model: editing.model, reverted: true, revertReason, blockers: after.gate.blockers.length, changes: editing.output?.changes || [] });
        break;
      }
      attempts.push({ type: "ai", pass, model: editing.model, reverted: false, unchanged, blockers: after.gate.blockers.length, changes: editing.output?.changes || [] });
      current = after;
    } catch (error: any) {
      aiError = String(error?.message || error);
      attempts.push({ type: "ai", pass, error: aiError });
      break;
    }
  }
  const result = await runQualityGate(db, articleId, actor);
  const remainingBlockers = (result?.blockers || []).map((b: any) => b.message);
  return { before, result, attempts, resolved: remainingBlockers.length === 0, remainingBlockers, elapsedMs: Date.now() - startedAt, ...(aiError ? { aiError } : {}) };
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
    if (body?.action === "revise") {
      /* 수정 요청은 수정부터 바로 시작한다. 예전에는 사실 검증
         주장 복구 AI 호출(최대 40초)이 먼저 돌아 정작 수정이
         한참 뒤에야 시작했고, 화면은 무반응처럼 보였다. 주장
         보충은 수정 뒤 결정적 추출로만 한다(AI 호출 없음). */
      const revision = await reviseArticle(context, db, articleId, session.sub, String(body?.comment || "").slice(0, 5000));
      if (!revision) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
      if ((revision as any).error) return fail(409, "not_revisable", (revision as any).error);
      let factCheckRepair: any = null;
      const claimCount = await countFactCheckClaims(db, articleId).catch(() => MIN_FACT_CHECK_CLAIMS);
      if (claimCount < MIN_FACT_CHECK_CLAIMS) {
        const inputs = await loadGateInputs(db, articleId);
        if (inputs) {
          const ctx = draftContextFor(inputs.article, inputs.sources);
          const repaired = await ensureFactCheckClaims(db, articleId, { article: inputs.article, draft: inputs.article, sources: inputs.sources, source_urls: ctx.sourceUrls }).catch(() => null);
          if (repaired) factCheckRepair = { before: claimCount, after: repaired.after, repaired: repaired.after > claimCount, deterministicOnly: true };
        }
      }
      return json({ ok: true, result: revision.result, revision, factCheckRepair }, 201);
    }
    // 기존 초안(id=11처럼 주장 0건으로 남은 기사)도 게이트를 다시 누르면
    // 사실 검증 주장·근거를 먼저 복구하고 그 상태로 점수를 다시 매긴다.
    const factCheckRepair = await repairMissingFactCheck(context, db, articleId, session.sub);
    if (!factCheckRepair) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    /* 수리가 던지면 옛 점수 화면만 남아 "다시 눌러도 같다"로 보인다.
       수리 실패 이유를 응답에 실어 화면이 드러내게 하고, 게이트는
       현재 상태로라도 다시 매긴다. */
    let repair: any = null;
    let repairError = "";
    try { repair = await deterministicRepair(db, articleId); }
    catch (error: any) { repairError = String(error?.message || error); }
    const result = await runQualityGate(db, articleId, session.sub);
    if (!result) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, result, factCheckRepair, deterministicRepair: repair, ...(repairError ? { repairError } : {}) }, 201);
  } catch (error) { return serverError(error); }
}
