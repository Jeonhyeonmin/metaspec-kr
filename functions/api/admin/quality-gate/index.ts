import { authorize, editorialDb, fail, isResponse, json, readJson, serverError } from "../_lib";
import { countFactCheckClaims, ensureFactCheckClaims, MIN_FACT_CHECK_CLAIMS } from "../_fact-check-repair.js";
import { runAgent } from "../agents/_runner";
import { ensureQualityGateTable, evaluateQualityGate, runQualityGate } from "./_gate";
import { dedupeRepeatedDates, normalizeReaderQuestion, normalizeSourceUrl, readerQuestionOf, repairCaptionAltSame, repairDraftBasics, stripUselessCharts, toYesNoQuestion, trimBloatedTables } from "../_draft-repair.js";
import { storedCrossSources } from "../_candidate-i18n";
import { proseChars } from "../_post-rules";
import { deriveDataFeatures, parseArticleMetadata, saveReconciledArticleMetadata } from "../_data-features.js";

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

/* 결정적으로 고칠 수 있는 차단 사유(독자 판단 질문, 출처 매체명,
   제목·요약 길이, 금지 표현 등)는 평가만 하지 않고 같은 기사 id에
   직접 적용한 뒤 평가한다. "수정 필요"만 띄우고 끝나지 않는다. */
async function deterministicRepair(db: any, articleId: number) {
  let inputs = await loadGateInputs(db, articleId);
  if (!inputs) return null;
  const { article } = inputs;
  /* 승인됐지만 게이트에 막힌 기사(id=22)는 본문을 건드리지 않고
     지표 메타데이터만 본문 수치로 교체한다. 승인 상태라 수리를
     건너뛰면 연도·기간 지표 차단이 영원히 풀리지 않는다. */
  if (article.status === "approved") {
    const beforeMeta = parseArticleMetadata(article);
    /* 승인 기사라도 독자 판단 질문이 본문에 없고 투표에만 있으면
       그 질문 하나만 본문 마지막 줄로 옮긴다. 안 그러면
       reader_question 차단이 게이트를 다시 눌러도 영원히 남는다.
       개방형 질문("어떤 영향을 미칠 것인가?")도 그렇다/아니다
       투표와 맞게 질문 줄만 바꿔 poll_option_mismatch를 푼다. */
    let bodyChanged = false;
    /* 승인 상태라도 날짜 반복·캡션 동일 같은 결정적 수리는 돌린다.
       안 그러면 새 게이트 규칙에 걸린 승인 초안은 게이트를 다시
       눌러도 차단이 영원히 남는다(id=27 날짜 반복 재발 경로). */
    const dedupedBody = dedupeRepeatedDates(repairCaptionAltSame(trimBloatedTables(stripUselessCharts(String(article.body_markdown || "")))));
    if (dedupedBody.trim() !== String(article.body_markdown || "").trim()) {
      await db.prepare("UPDATE articles SET body_markdown = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(dedupedBody.trim() + "\n", articleId).run();
      article.body_markdown = dedupedBody;
      bodyChanged = true;
    }
    const approvedQuestion = readerQuestionOf(article.body_markdown);
    if ((!approvedQuestion && beforeMeta.poll?.question)
      || (approvedQuestion && toYesNoQuestion(approvedQuestion) !== approvedQuestion)) {
      const body = normalizeReaderQuestion(article.body_markdown, { pollQuestion: beforeMeta.poll.question });
      if (body.trim() !== String(article.body_markdown || "").trim()) {
        await db.prepare("UPDATE articles SET body_markdown = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(body.trim() + "\n", articleId).run();
        article.body_markdown = body;
        bodyChanged = true;
      }
    }
    const derived = deriveDataFeatures({ draft: article });
    const savedMeta = await saveReconciledArticleMetadata(db, articleId, derived, article.body_markdown);
    return { changed: bodyChanged || (Boolean(savedMeta) && JSON.stringify(savedMeta) !== JSON.stringify(beforeMeta)), metadataOnly: !bodyChanged, dataFeatures: savedMeta ? Object.keys(savedMeta) : [] };
  }
  if (!REVISABLE_STATUSES.includes(article.status)) return { changed: false, skipped: article.status };
  /* 후보 원본·교차 출처가 article_sources에 등록되지 않은 초안은
     본문 출처 링크가 전부 "원자료에 없는 링크"로 차단되고, 수리
     컨텍스트에도 없어 게이트를 다시 눌러도 사라지지 않았다.
     후보에 저장된 출처를 먼저 등록하고 그 목록으로 수리한다. */
  let sourcesRegistered = 0;
  if (article.candidate_id) {
    const candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(article.candidate_id).first().catch(() => null);
    if (candidate) {
      const known = new Set(inputs.sources.map((x: any) => normalizeSourceUrl(x.source_url || x.canonical_url || "")));
      const wanted = [
        ...(candidate.url ? [{ url: candidate.url, title: candidate.title, source_name: null }] : []),
        ...storedCrossSources(candidate),
      ];
      for (const item of wanted) {
        if (!/^https?:\/\//.test(item.url || "") || known.has(normalizeSourceUrl(item.url))) continue;
        const inserted = await db.prepare("INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(articleId, candidate.source_id || null, "supporting", item.url, item.url, item.title || candidate.title).run().catch(() => null);
        if (inserted) { sourcesRegistered++; known.add(normalizeSourceUrl(item.url)); }
      }
      if (sourcesRegistered) inputs = await loadGateInputs(db, articleId) || inputs;
    }
  }
  const { sources } = inputs;
  const ctx = draftContextFor(article, sources);
  /* 주장 근거(claim_evidence)에 AI가 지어 넣은 미등록 URL이 남으면
     fabricated_source 차단이 본문을 고쳐도 영원히 사라지지 않는다.
     등록 출처의 변형(www·추적 파라미터)은 등록 URL로 맞추고,
     등록 출처에 없는 근거는 제거한다. 주장은 남으므로 검수자는
     근거 없는 주장으로 확인할 수 있다. */
  let evidencePruned = 0; let evidenceCanonicalized = 0;
  const allowedByNormalized = new Map(ctx.sourceUrls.map((u: string) => [normalizeSourceUrl(u), u]));
  if (allowedByNormalized.size) {
    for (const row of inputs.evidence || []) {
      const url = row.evidence_url || row.canonical_url || row.url;
      if (!url || !row.id) continue;
      const canonical = allowedByNormalized.get(normalizeSourceUrl(url));
      if (!canonical) {
        await db.prepare("DELETE FROM claim_evidence WHERE id = ?").bind(row.id).run().catch(() => null);
        evidencePruned++;
      } else if (canonical !== url) {
        await db.prepare("UPDATE claim_evidence SET evidence_url = ?, canonical_url = ? WHERE id = ?").bind(canonical, canonical, row.id).run().catch(() => null);
        evidenceCanonicalized++;
      }
    }
  }
  const beforeMeta = parseArticleMetadata(article);
  const repaired = repairDraftBasics({
    title: article.title, subtitle: article.subtitle, summary: article.summary,
    body_markdown: article.body_markdown, category: article.category, tags: ctx.tags,
  }, { title: article.title, summary: article.summary || "", category: article.category, tags: ctx.tags, imageCandidates: ctx.imageCandidates, sourceUrls: ctx.sourceUrls, sourceNames: ctx.sourceNames, metrics: [], pollQuestion: beforeMeta.poll?.question || "" });
  const changed = repaired.title !== article.title || repaired.summary !== article.summary
    || repaired.body_markdown !== String(article.body_markdown || "").trimEnd() + "\n"
    || JSON.stringify(repaired.tags) !== JSON.stringify(ctx.tags);
  if (changed) {
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('draft', 'in_review', 'rejected')")
      .bind(repaired.title, repaired.subtitle || null, repaired.summary || null, repaired.body_markdown, repaired.category, JSON.stringify(repaired.tags || []), articleId).run();
  }
  /* 데이터 기능도 결정적으로 채운다: 본문 수치 지표와 독자 판단
     질문 투표를 기존 메타데이터에 얹는다(없는 수치는 만들지 않음). */
  const derived = deriveDataFeatures({ draft: repaired });
  const savedMeta = await saveReconciledArticleMetadata(db, articleId, derived, repaired.body_markdown);
  const dataChanged = Boolean(savedMeta) && JSON.stringify(savedMeta) !== JSON.stringify(beforeMeta);
  return { changed: changed || dataChanged || sourcesRegistered > 0 || evidencePruned > 0 || evidenceCanonicalized > 0, sourcesRegistered, evidencePruned, evidenceCanonicalized, dataFeatures: savedMeta ? Object.keys(savedMeta) : [] };
}

async function evaluateNow(db: any, articleId: number) {
  const inputs = await loadGateInputs(db, articleId);
  if (!inputs) return null;
  return { ...inputs, gate: evaluateQualityGate(inputs.article, inputs.sources, inputs.claims, inputs.evidence) };
}

/* 기존 초안 AI 직접 수정: 후보를 다시 만들지 않고, 게이트 차단 사유와
   검수 코멘트를 required_changes로 편집 에이전트에 넘겨 같은 기사 id를
   고친다. 수정본이 더 나빠지면 이전 본문으로 되돌린다. 발행하지 않는다. */
async function reviseArticle(context: any, db: any, articleId: number, actor: string, comment: string) {
  const startedAt = Date.now();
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
          /* 검수 코멘트를 맨 앞에 둔다. 예전에는 본문이 article·draft로
             두 번, 출처 행 전체가 함께 들어가 입력이 부풀고 정작
             코멘트는 뒤에 묻혔다. */
          required_changes: requiredChanges,
          _gate_blockers: current.gate.blockers,
          _revise_instruction: "required_changes를 최우선으로 전부 반영해 같은 기사의 제목·요약·본문을 직접 수정하라. 검수 코멘트 항목은 다른 어떤 다듬기보다 먼저 반영하고, 반영 내용을 changes에 항목별로 적어라. 후보를 다시 만들거나 새 기사를 쓰지 마라. 없는 사실·수치·인용·이미지·링크를 만들지 말고, 등록 출처(source_urls)와 본문에 있는 재료만으로 고쳐라. 카테고리 최소 분량을 줄이지 말고, 독자 판단 마지막 줄은 구체적인 1줄 질문으로 끝내며, 본문이 인용한 매체는 출처 목록에 매체명과 함께 남겨라. data_features의 기존 metrics를 확인하라. metric_not_in_body 차단이면 같은 값을 본문에 자연스럽게 한 번만 넣거나, data_features.metrics에서 그 지표를 본문 수치로 교체·삭제하라. 날짜를 섹션마다 반복해 맞추지 말고, 개발사·퍼블리셔는 metrics가 아니라 developer·publisher 필드에 넣어라.",
          data_features: parseArticleMetadata(snapshot),
          draft: { title: snapshot.title, subtitle: snapshot.subtitle, summary: snapshot.summary, body_markdown: snapshot.body_markdown, category: snapshot.category, tags: ctx.tags },
          sources: current.sources.map((x: any) => ({ source_name: x.source_name || null, source_url: x.source_url || x.canonical_url })),
          source_urls: ctx.sourceUrls,
          image_candidates: ctx.imageCandidates,
          _draft_context: { title: snapshot.title, summary: snapshot.summary || "", category: snapshot.category, tags: ctx.tags, imageCandidates: ctx.imageCandidates, sourceUrls: ctx.sourceUrls, sourceNames: ctx.sourceNames, metrics: [] },
        },
        actor,
        /* 수정 전용 빠른 편집: 전체 초안 편집 예산(50+20초, MEDIUM)을
           그대로 쓰면 수정 한 번이 1~2분씩 걸렸다. */
        budgetOverride: { initialMs: 35000, rewriteMs: 15000, maxOutputTokens: 6144 },
        thinkingLevel: "LOW",
        firstModelMs: 20000,
      });
      await deterministicRepair(db, articleId);
      const after = await evaluateNow(db, articleId);
      /* 코멘트를 반영한 수정이 차단 사유 1개 증가만으로 조용히
         버려지면 화면에는 완료라고 뜨는데 본문은 그대로였다.
         분량 붕괴나 차단 사유 2개 이상 증가일 때만 되돌리고,
         되돌림 사유는 응답에 남겨 화면에 그대로 보여준다. */
      const proseAfter = proseChars(after.article.body_markdown || "");
      const proseBefore = proseChars(snapshot.body_markdown || "");
      const blockerDelta = after.gate.blockers.length - current.gate.blockers.length;
      const revertReason = proseAfter < Math.min(proseBefore, 1800)
        ? `수정본 산문이 ${proseAfter}자로 최소 분량에 못 미쳐 이전 본문으로 되돌렸습니다.`
        : blockerDelta >= 2 || (!comment && blockerDelta > 0)
          ? `수정본 차단 사유가 ${current.gate.blockers.length}개에서 ${after.gate.blockers.length}개로 늘어 이전 본문으로 되돌렸습니다.`
          : "";
      const unchanged = after.article.title === snapshot.title && after.article.summary === snapshot.summary
        && String(after.article.body_markdown || "").trim() === String(snapshot.body_markdown || "").trim();
      if (revertReason) {
        await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(snapshot.title, snapshot.subtitle, snapshot.summary, snapshot.body_markdown, snapshot.category, snapshot.tags_json, articleId).run();
        attempts.push({ type: "ai", model: editing.model, reverted: true, revertReason, blockers: after.gate.blockers.length, changes: editing.output?.changes || [] });
      } else {
        attempts.push({ type: "ai", model: editing.model, reverted: false, unchanged, blockers: after.gate.blockers.length, changes: editing.output?.changes || [] });
        current = after;
      }
    } catch (error: any) {
      aiError = String(error?.message || error);
      attempts.push({ type: "ai", error: aiError });
    }
  }
  const result = await runQualityGate(db, articleId, actor);
  return { before, result, attempts, elapsedMs: Date.now() - startedAt, ...(aiError ? { aiError } : {}) };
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
    const repair = await deterministicRepair(db, articleId);
    const result = await runQualityGate(db, articleId, session.sub);
    if (!result) return fail(404, "not_found", "기사를 찾을 수 없습니다.");
    return json({ ok: true, result, factCheckRepair, deterministicRepair: repair }, 201);
  } catch (error) { return serverError(error); }
}
