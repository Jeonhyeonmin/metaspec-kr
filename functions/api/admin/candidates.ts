import { candidateOrigin, mergedCrossSources, effectivePriority, ensureCandidateColumns, localizeCandidateRows, normalizeCandidateAnalysisAngle, translateCandidates } from "./_candidate-i18n";
import { isOwnDataCandidate } from "./operations/_ops";
import { authorize, clampInt, cleanString, editorialDb, fail, isResponse, json, readJson, serverError } from "./_lib";
import { advanceDraftStage, initialDraftState } from "./_draft-system";
import { DRAFT_STAGE_LABELS, DRAFT_STAGE_MAX_RETRIES, DRAFT_STALE_MAX_RECOVERIES, draftRetryDelayMs, ensureStageStart, isAutoRecoverableDraft, isRetryableDraftError, isStaleDraft, stageAgeError, stageAgeExceeded, stampStageStart } from "./_draft-state.js";
import { MIN_FACT_CHECK_CLAIMS } from "./_fact-check-repair.js";
import { resolveCandidateCategory } from "./_category-classifier.js";

const STATUSES = ["discovered", "reviewing", "approved", "rejected", "drafted", "published", "archived"];

/* 초안 생성 실패를 내부 코드·영어 원문이 아니라 한국어 사유와
   다음 행동(재시도 경로)으로 바꿔 화면과 후보 기록에 남긴다. */
export function koreanDraftError(error: any): string {
  const raw = String(error?.message || error || "");
  if (error?.code === "image_candidates_short" || error?.code === "fact_check_no_claims" || error?.code === "post_rules_blocked") {
    return raw + " 후보 화면에서 '기사 초안 만들기'를 다시 눌러 재시도할 수 있습니다.";
  }
  if (/429|quota|rate.?limit|resource.?exhausted|사용량 한도/i.test(raw)) return "AI 사용량 한도를 초과해 초안 생성에 실패했습니다. 자동 복구를 기다리거나 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + raw.slice(0, 400);
  if (error?.code === "ai_overloaded" || /503|high demand|overloaded|과부하/i.test(raw)) return "AI 모델 과부하로 초안 생성에 실패했습니다. 잠시 후 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + raw.slice(0, 260);
  if (/timeout|timed out|aborted|시간 초과/i.test(raw)) return "AI 응답 시간이 초과돼 초안 생성에 실패했습니다. 자동 복구를 기다리거나 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + raw.slice(0, 400);
  if (/HTTP 404|model.*not found|모델을 찾을 수 없/i.test(raw)) return "AI 모델 설정 문제로 초안 생성에 실패했습니다. 모델 설정을 확인한 뒤 다시 시도하세요. 원인: " + raw.slice(0, 400);
  if (/GEMINI_API_KEY|ai_not_configured|설정되지/i.test(raw)) return "AI 키가 설정되지 않아 초안 생성에 실패했습니다. 환경변수를 확인한 뒤 다시 시도하세요.";
  if (/D1_|SQLITE|UNIQUE constraint|no such/i.test(raw)) return "데이터베이스 저장 중 오류가 발생해 초안 생성에 실패했습니다. 자동 복구를 기다리거나 후보 화면에서 다시 시도하세요. 원인: " + raw.slice(0, 400);
  /* 연결 실패는 뭉뚱그리지 않는다. 어느 모델이 어떤 오류로 죽었는지
     (fetch failed·원인 체인)가 원문에 들어 있으니 그대로 보여준다.
     예전 문구는 실제 원인을 버려 "이유가 뭐야"에 답할 수 없었다. */
  /* 보류 판정이 연결 실패보다 먼저다. 보류 사유의 "source_id가
     연결된 확인 사실"에 연결 판정이 걸려 자료 부족 보류가
     "AI 서비스 연결에 실패"로 거짓 표시됐다(2026-12-25 FF Resonance). */
  if (error?.code === "research_insufficient" || error?.code === "editorial_hold" || /기사 작성 보류|자료 부족|editorial_hold|research_insufficient/i.test(raw)) return raw + " 후보 화면에서 다른 후보를 고르거나 재료를 보강한 뒤 다시 시도하세요.";
  if (/fetch failed|network|연결에 실패|연결 실패|connection (failed|refused|reset)/i.test(raw)) return "AI 서비스 연결에 실패해 초안 생성에 실패했습니다. 자동 복구를 기다리거나 후보 화면에서 다시 시도하세요. 원인: " + raw.slice(0, 400);
  if (/스키마|JSON|출력 형식/i.test(raw)) return "AI 출력 형식이 올바르지 않아 초안 생성에 실패했습니다. 후보 화면에서 다시 시도하세요. 원인: " + raw.slice(0, 260);
  if (/슬러그|초안 기사 생성/i.test(raw)) return "초안 기사 저장에 실패했습니다. 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + raw.slice(0, 260);
  if (/AI 서비스 오류|AI 호출|HTTP \d{3}/i.test(raw)) return "AI 서비스 오류로 초안 생성에 실패했습니다. 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + raw.slice(0, 260);
  return "초안 생성 중 오류가 발생했습니다. 후보 화면에서 '기사 초안 만들기'를 다시 눌러주세요. 원인: " + (raw.slice(0, 260) || "알 수 없음");
}

/* 화면 진행 표시용 요약. draft_state_json 전체(재료 포함)를 목록에
   실어 보내지 않고 단계·경과·재시도·마지막 사유만 추린다. 이게
   없어서 화면은 "생성 중 (작성)"만 보여줬고, AI 응답 대기인지
   확정 차단인지 구분할 수 없었다. */
export function draftProgress(candidate: any, state: any, now = Date.now()) {
  const stage = candidate?.draft_stage || state?.stage || "material";
  const stageStartedAt = Number(state?.stageStartedAt || 0) || null;
  return {
    stage,
    stageLabel: DRAFT_STAGE_LABELS[stage] || stage,
    stageStartedAt,
    stageElapsedMs: stageStartedAt ? Math.max(0, now - stageStartedAt) : null,
    retryCount: state?.retryStage === stage ? Number(state?.retryCount || 0) : 0,
    maxRetries: DRAFT_STAGE_MAX_RETRIES,
    lastRetryError: state?.lastRetryError || null,
    heartbeatAt: candidate?.draft_heartbeat_at || null,
  };
}

const STALE_ERROR = "초안 생성이 시간 초과로 중단됐습니다. '기사 초안 다시 만들기'를 누르면 마지막 완료 단계부터 이어서 생성합니다.";

function parseDraftState(candidate: any) {
  try { const state = JSON.parse(candidate?.draft_state_json || "null"); return state && typeof state === "object" ? state : null; }
  catch { return null; }
}

/* heartbeat가 150초 이상 멈춘 generating은 죽은 작업이다. 예전에는
   여기서 failed로 바꿔 사람이 "생성 상태 초기화"나 다시 만들기를
   눌러야 풀렸다. 이제는 죽은 claim만 해제해 generating인 채로
   자동 재개 가능 상태로 되돌린다. 화면의 재개 드라이버나 다음
   advance 요청이 마지막 완료 단계부터 이어서 실행한다. 같은
   단계에서 반복해서 멈추면 상한을 넘긴 뒤에만 failed로 남긴다. */
async function reapStaleDrafts(db: any, onlyId?: number) {
  await ensureCandidateColumns(db);
  /* 특정 후보를 진행·조회할 때는 그 후보만 정리한다. 전체를 매번
     정리하면 다른 후보가 드라이버를 기다리는 동안 복구 횟수만
     소모해 상한을 넘겨 실패로 굳을 수 있다. */
  const scope = onlyId ? " AND id = ?" : "";
  const query = db.prepare("SELECT id, draft_status, draft_started_at, draft_heartbeat_at, draft_error, draft_state_json, updated_at FROM article_candidates WHERE ((draft_started_at IS NOT NULL AND (draft_status = 'generating' OR draft_status IS NULL) AND draft_error IS NULL) OR draft_status = 'failed')" + scope + " ORDER BY updated_at ASC");
  const rows = await (onlyId ? query.bind(onlyId) : query).all();
  let autoRecovered = 0;
  for (const row of rows.results || []) {
    /* 재시도를 소진해 failed가 된 일시 오류(연결 실패·과부하·한도)는
       쿨다운 뒤 자동으로 generating으로 되돌려 화면 드라이버가
       이어서 실행하게 한다. 한 번에 1건만 되살린다. 전부 되살리면
       드라이버가 닿지 못한 후보들이 stale 복구 횟수만 소모한다. */
    if (row.draft_status === "failed") {
      const state = parseDraftState(row) || { stage: "material" };
      if (autoRecovered > 0 || !isAutoRecoverableDraft(row, state)) continue;
      state.autoRecoveries = Number(state.autoRecoveries || 0) + 1;
      state.retryStage = null; state.retryCount = 0; state.staleRecoveries = 0;
      /* 자동 복구는 같은 단계 재개다. 단계 시작 시각을 초기화하면
         10분 상한이 복구마다 연장돼 맴도는 단계를 못 끊는다. */
      ensureStageStart(state);
      const flipped = await db.prepare("UPDATE article_candidates SET draft_status = 'generating', draft_stage = ?, draft_error = NULL, draft_started_at = CURRENT_TIMESTAMP, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_status = 'failed'")
        .bind(state.stage || "material", JSON.stringify(state), row.id).run().catch(() => null);
      if (flipped?.meta?.changes) autoRecovered++;
      continue;
    }
    const state = parseDraftState(row) || { stage: "material" };
    /* 단계 시작 시각이 없는 옛 상태는 지금부터 나이를 센다. 기록을
       남기지 않으면 조회할 때마다 나이가 0으로 돌아가 상한이
       영원히 닿지 않는다. 실행 중인 claim이 있으면 건드리지 않는다. */
    const stampBefore = state.stageStartedAt;
    ensureStageStart(state);
    if (state.stageStartedAt !== stampBefore) {
      await db.prepare("UPDATE article_candidates SET draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_attempt_id IS NULL")
        .bind(JSON.stringify(state), row.id).run().catch(() => null);
    }
    /* 단계 나이 상한: heartbeat가 살아 있어도 같은 단계가 10분을
       넘기면 실패·복구가 맴도는 상태다. stale 복구로 연장하지 않고
       실패로 확정해 단계명과 마지막 원인을 화면에 남긴다. */
    if (stageAgeExceeded(state)) {
      state.stageTimedOut = true;
      await db.prepare("UPDATE article_candidates SET draft_status = 'failed', draft_stage = ?, draft_error = ?, draft_heartbeat_at = NULL, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND (draft_status = 'generating' OR draft_status IS NULL)")
        .bind(state.stage || "material", stageAgeError(state), JSON.stringify(state), row.id).run().catch(() => null);
      continue;
    }
    if (!isStaleDraft(row)) continue;
    const recoveries = Number(state.staleRecoveries || 0) + 1;
    state.staleRecoveries = recoveries;
    if (recoveries > DRAFT_STALE_MAX_RECOVERIES) {
      await db.prepare("UPDATE article_candidates SET draft_status = 'failed', draft_error = ?, draft_heartbeat_at = NULL, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND (draft_status = 'generating' OR draft_status IS NULL)")
        .bind(STALE_ERROR, JSON.stringify(state), row.id).run().catch(() => null);
    } else {
      await db.prepare("UPDATE article_candidates SET draft_status = 'generating', draft_error = NULL, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND (draft_status = 'generating' OR draft_status IS NULL)")
        .bind(JSON.stringify(state), row.id).run().catch(() => null);
    }
  }
}


/* 편집 단계가 기사와 후보 상태를 이미 저장했는데 응답만 끊기거나
   품질 게이트 뒤처리에서 예외가 나면, 완성된 초안을 실패로 표시하지
   않는다. 후보가 drafted이거나 기사가 검수 대기로 넘어간 상태면
   완료로 확정하는 멱등 복구 경로다. */
/* 완성 판정: 편집까지 끝나 검수 대기로 넘어갔고, 카테고리 최소
   분량과 검증 주장을 갖춘 경우만 완료다. 작성만 끝난 짧은 본문이나
   주장 없는 초안을 완료로 확정하면 다시 만들기를 눌러도 영원히
   같은 상태로 돌아온다. */
export async function isDraftComplete(db: any, existing: any) {
  if (!existing || !existing.category) return false;
  const body = String(existing.body_markdown || "");
  if (body.length < 500 || body.includes("편집 브리프")) return false;
  if (existing.status !== "in_review") return false;
  /* 분량 목표(3,000자 이상(상한 없음))는 품질 게이트 차단 사유로 남긴다.
     완성 판정에 넣으면 재료가 부족한 초안을 재생성으로 억지로
     늘리게 되므로, 여기서는 본문 존재만 확인한다. */
  const row = await db.prepare("SELECT COUNT(*) AS count FROM claims WHERE article_id = ?").bind(existing.id).first().catch(() => null);
  return Number(row?.count || 0) >= MIN_FACT_CHECK_CLAIMS;
}

async function reconcileCompletedDraft(db: any, candidate: any, existing: any) {
  if (!(await isDraftComplete(db, existing))) return null;
  await db.prepare("UPDATE article_candidates SET status = 'drafted', draft_status = 'done', draft_stage = 'done', draft_error = NULL, draft_started_at = NULL, draft_heartbeat_at = NULL, draft_attempt_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(candidate.id).run().catch(() => null);
  return existing.id;
}

/* 이미 잘못 저장된 후보 카테고리도 목록·초안 진입 시 바로잡는다.
   로테이션 목표를 맞추려고 소식 주제가 리뷰로 등록된 후보가
   화면과 초안에 그대로 남으면 안 된다. */
async function normalizeCandidateCategory(db: any, candidate: any) {
  if (!candidate) return candidate;
  const resolved = resolveCandidateCategory(candidate);
  if (resolved !== candidate.category) {
    candidate.category = resolved;
    await db.prepare("UPDATE article_candidates SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(resolved, candidate.id).run().catch(() => null);
  }
  return candidate;
}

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
    const idFilter = Number(url.searchParams.get("id"));
    if (Number.isInteger(idFilter) && idFilter > 0) { where.push("c.id = ?"); binds.push(idFilter); }
    if (STATUSES.includes(status)) { where.push("c.status = ?"); binds.push(status); }
    if (q) { where.push("(c.title LIKE ? OR c.summary LIKE ? OR c.topic LIKE ?)"); binds.push("%" + q + "%", "%" + q + "%", "%" + q + "%"); }
    const clause = where.length ? " WHERE " + where.join(" AND ") : "";
    await reapStaleDrafts(db, Number.isInteger(idFilter) && idFilter > 0 ? idFilter : undefined);
    const total = await db.prepare("SELECT COUNT(*) AS count FROM article_candidates c" + clause).bind(...binds).first();
    const rows = await db.prepare("SELECT c.*, s.name AS source_name, s.domain AS source_domain, s.reliability_score, a.id AS article_id FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id LEFT JOIN articles a ON a.candidate_id = c.id" + clause + " ORDER BY c.priority DESC, c.discovered_at DESC LIMIT ? OFFSET ?").bind(...binds, limit, offset).all();
    const candidates = rows.results || [];
    const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
    const pool = poolRows.results || [];
    for (const c of candidates) {
      await normalizeCandidateCategory(db, c);
      c.draft_progress = draftProgress(c, parseDraftState(c));
      delete c.draft_state_json;
      c.cross_sources = isOwnDataCandidate(c) ? [] : mergedCrossSources(c, pool);
      c.cross_source_count = 1 + c.cross_sources.length;
      c.effective_priority = effectivePriority(c, c.cross_source_count);
      c.single_source = c.cross_source_count <= 1;
      const origin = candidateOrigin(c, c.cross_sources.length);
      c.origin_type = origin.originType;
      c.origin_label = origin.originLabel;
      c.is_exclusive_own_data = origin.isExclusiveOwnData;
      c.analysis_angle = normalizeCandidateAnalysisAngle(c, c.cross_sources.length);
    }
    candidates.sort((a: any, b: any) => b.effective_priority - a.effective_priority || String(b.discovered_at).localeCompare(String(a.discovered_at)));
    /* 해외 통화 기준이 남은 기존 후보는 응답 전에 원화 기준으로 교정한다. */
    await localizeCandidateRows(db, candidates);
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
        c.cross_sources = isOwnDataCandidate(c) ? [] : mergedCrossSources(c, pool);
        c.cross_source_count = 1 + c.cross_sources.length;
        c.effective_priority = effectivePriority(c, c.cross_source_count);
        const origin = candidateOrigin(c, c.cross_sources.length);
        c.origin_type = origin.originType;
        c.origin_label = origin.originLabel;
        c.is_exclusive_own_data = origin.isExclusiveOwnData;
        c.analysis_angle = normalizeCandidateAnalysisAngle(c, c.cross_sources.length);
      }
      candidates.sort((a: any, b: any) => b.effective_priority - a.effective_priority || String(b.discovered_at).localeCompare(String(a.discovered_at)));
      const translation = await translateCandidates(db, context.env, candidates, 1);
      const top = candidates[0] ? await db.prepare("SELECT id, title, title_ko, summary_ko, analysis_angle FROM article_candidates WHERE id = ?").bind(candidates[0].id).first() : null;
      return json({ ok: true, translation, top });
    }
    if (body?.action === "reset_draft") {
      const candidateId = Number(body.candidateId);
      if (!Number.isInteger(candidateId) || candidateId <= 0) return fail(400, "invalid_id", "후보 id가 올바르지 않습니다.");
      await ensureCandidateColumns(db);
      const result = await db.prepare("UPDATE article_candidates SET draft_status = NULL, draft_stage = NULL, draft_error = NULL, draft_started_at = NULL, draft_heartbeat_at = NULL, draft_attempt_id = NULL, draft_state_json = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(candidateId).run();
      if (!result.meta?.changes) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
      return json({ ok: true, candidateId, reset: true });
    }
    if (body?.action === "create_draft" || body?.action === "advance_draft") {
      const candidateId = Number(body.candidateId);
      if (!Number.isInteger(candidateId) || candidateId <= 0) return fail(400, "invalid_id", "후보 id가 올바르지 않습니다.");
      await reapStaleDrafts(db, candidateId);
      const candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(candidateId).first();
      if (!candidate) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
      await normalizeCandidateCategory(db, candidate);
      const existing = await db.prepare("SELECT id, body_markdown, category, tags_json, status FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidateId).first();
      const broken = existing && (!existing.category || String(existing.body_markdown || "").includes("편집 브리프") || String(existing.body_markdown || "").length < 500);
      let state = parseDraftState(candidate);
      const recoveredId = await reconcileCompletedDraft(db, candidate, existing);
      if (recoveredId) return json({ ok: true, articleId: recoveredId, stage: "done", recovered: true });
      if (existing && !broken && candidate.draft_status !== "generating" && (!state || state.stage === "done") && (await isDraftComplete(db, existing))) {
        return json({ ok: true, articleId: existing.id, alreadyExisted: true });
      }
      if (body.action === "create_draft") {
        if (candidate.draft_status === "generating") {
          return json({ ok: true, creating: true, candidateId, stage: candidate.draft_stage || state?.stage || "material", message: "초안을 생성 중입니다. 완료되면 자동으로 열립니다." }, 202);
        }
        /* 실패·시간 초과로 멈춘 작업은 저장된 단계부터 재개한다.
           상태가 없거나 완료된 상태면 처음부터 시작한다. */
        /* 미완성 기존 기사(짧은 본문·주장 없음)는 완료 상태 기록이
           남아 있어도 처음 단계부터 다시 돌려 보강한다. 기존 기사 id를
           넘겨 새 기사를 만들지 않고 같은 초안을 고친다. */
        if (!state || state.stage === "done") state = initialDraftState(existing && !broken ? existing.id : broken ? existing.id : undefined);
        /* 검색 취합 도입 전 재료나 검색 재료 0곳(searchedCount 없음·0)이나 자료 부족 보류
           상태로 재개하면 옛 재료 3,500자만 반복한다. 사람이 다시
           누른 시작에서는 재료 단계부터 주제 검색을 다시 모은다. */
        if (state.stage !== "material" && state.material && !state.material.searchedCount) {
          state = { ...initialDraftState(state.existingArticleId || existing?.id), articleId: state.articleId || null };
        }
        /* 사람이 다시 누른 시작은 자동 재시도·복구 횟수를 새로 준다.
           자동 재개(advance 직접 호출)는 횟수를 이어받아 무한 재시도를 막는다. */
        state.retryStage = null; state.retryCount = 0; state.staleRecoveries = 0; state.autoRecoveries = 0; state.lastRetryError = null;
        /* 사람이 다시 누른 재개는 그 단계의 나이를 새로 시작한다.
           단계 나이 상한으로 확정됐던 실패도 여기서만 풀린다. */
        stampStageStart(state);
        await db.prepare("UPDATE article_candidates SET draft_status = 'generating', draft_stage = ?, draft_error = NULL, draft_started_at = CURRENT_TIMESTAMP, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = NULL, draft_state_json = ?, status = CASE WHEN status = 'discovered' THEN 'reviewing' ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(state.stage, JSON.stringify(state), candidateId).run();
        return json({ ok: true, creating: true, candidateId, stage: state.stage, resumed: state.stage !== "material", message: "초안 생성을 시작했습니다." }, 202);
      }
      /* advance_draft: 한 단계만 실행한다. 단계 실행 중에는 heartbeat를
         갱신해 살아 있음을 알리고, 다른 탭의 중복 실행은 claim으로 막는다. */
      if (candidate.draft_status !== "generating" || !state) {
        return fail(409, "draft_not_running", candidate.draft_error || "진행 중인 초안 생성이 없습니다. '기사 초안 만들기'를 다시 눌러주세요.");
      }
      const attemptId = crypto.randomUUID();
      const claim = await db.prepare("UPDATE article_candidates SET draft_attempt_id = ?, draft_heartbeat_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_status = 'generating' AND (draft_attempt_id IS NULL OR draft_heartbeat_at IS NULL OR draft_heartbeat_at < datetime('now', '-150 seconds'))")
        .bind(attemptId, candidateId).run();
      if (!claim.meta?.changes) {
        return json({ ok: true, creating: true, candidateId, stage: candidate.draft_stage || state.stage, progress: draftProgress(candidate, state), message: "다른 화면에서 초안을 생성 중입니다." }, 202);
      }
      /* heartbeat를 주기적으로 갱신하지 않는다. 예전에는 단계가 죽어도
         interval이 살아 있어 stale 판정이 영원히 안 됐다. 단계 실행은
         90초 마감으로 bounded라 claim 시각만으로 충분하다. */
      try {
        /* 자동 재시도에서는 모델 순서를 회전한다. 첫 모델을 아예
           건너뛰면 과부하인 폴백 모델들만 반복하게 되고, 같은
           순서로 반복하면 같은 시간 초과·과부하를 그대로 반복한다.
           재시도 횟수를 넘겨 시작 모델을 바꿔 각 모델이 단계
           시간 예산의 큰 몫을 한 번씩 받게 한다. */
        const retryAttempt = state.retryStage === state.stage ? Number(state.retryCount || 0) : 0;
        const stageEnv = retryAttempt > 0 ? { ...context.env, GEMINI_DRAFT_RETRY_ATTEMPT: String(retryAttempt) } : context.env;
        const stageBefore = state.stage;
        const next = await advanceDraftStage(stageEnv, db, candidate, session.sub, state);
        const done = next.stage === "done";
        /* 단계를 넘겼으면 재시도·복구 횟수는 다음 단계 기준으로 초기화한다. */
        next.retryStage = null; next.retryCount = 0; next.staleRecoveries = 0; next.autoRecoveries = 0; next.lastRetryError = null;
        /* 다음 단계의 나이는 지금부터 센다. 같은 단계에 머무는
           경우(조사 재시도·보강 반복)에는 시작 시각을 유지해
           10분 상한이 연장되지 않는다. 예전에는 성공할 때마다
           초기화해 같은 단계가 영원히 상한에 닿지 않았다. */
        if (next.stage !== stageBefore) stampStageStart(next);
        else ensureStageStart(next);
        const saved = await db.prepare("UPDATE article_candidates SET draft_status = ?, draft_stage = ?, draft_error = NULL, draft_started_at = CASE WHEN ? THEN NULL ELSE draft_started_at END, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_attempt_id = ?")
          .bind(done ? "done" : "generating", next.stage, done ? 1 : 0, JSON.stringify(next), candidateId, attemptId).run();
        if (!saved.meta?.changes && !done) return json({ ok: true, creating: true, candidateId, stage: candidate.draft_stage || state.stage, message: "다른 화면에서 초안을 생성 중입니다." }, 202);
        if (done) return json({ ok: true, articleId: next.articleId, stage: "done", published: Boolean(next.publish), slug: next.publish?.slug || null, publishError: next.publishError || null });
        return json({ ok: true, creating: true, candidateId, stage: next.stage, stageLabel: DRAFT_STAGE_LABELS[next.stage] || next.stage, progress: draftProgress({ draft_stage: next.stage, draft_heartbeat_at: candidate.draft_heartbeat_at }, next), message: "초안 생성 중: " + (DRAFT_STAGE_LABELS[next.stage] || next.stage) }, 202);
      } catch (error: any) {
        /* 저장 뒤 예외·응답 유실이면 완성된 초안을 실패로 덮지 않는다. */
        const freshCandidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(candidateId).first().catch(() => null);
        const freshArticle = await db.prepare("SELECT id, body_markdown, category, tags_json, status FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidateId).first().catch(() => null);
        const recoveredId = freshCandidate ? await reconcileCompletedDraft(db, freshCandidate, freshArticle) : null;
        if (recoveredId) return json({ ok: true, articleId: recoveredId, stage: "done", recovered: true });
        console.error("draft stage failed", candidateId, state.stage, error);
        const message = koreanDraftError(error);
        /* 일시 오류는 failed로 확정하지 않는다. generating을 유지하고
           claim만 해제한 뒤 재시도 응답을 돌려주면 화면 드라이버가
           대기 후 같은 단계를 자동으로 다시 실행한다. 단계 상태는
           보존되므로 완료된 앞 단계는 반복하지 않는다. */
        const retriesUsed = state.retryStage === state.stage ? Number(state.retryCount || 0) : 0;
        /* 같은 단계가 10분을 넘겼으면 재시도가 남아 있어도 연장하지
           않는다. 실패로 확정하고 단계명과 마지막 원인을 남긴다. */
        if (stageAgeExceeded(state)) {
          state.stageTimedOut = true;
          state.lastRetryError = message;
          const ageMessage = stageAgeError(state);
          await db.prepare("UPDATE article_candidates SET draft_status = 'failed', draft_stage = ?, draft_error = ?, draft_heartbeat_at = NULL, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .bind(state.stage, ageMessage, JSON.stringify(state), candidateId).run().catch(() => null);
          return fail(502, "draft_stage_timeout", ageMessage);
        }
        /* AI 시간 초과는 한 번만 재시도한다. 80초를 다 쓰고 죽은
           호출을 3회 더 돌리면 확정까지 5분 넘게 걸리고 화면에는
           이유가 안 보인다. */
        const retryCap = /timeout|timed out|aborted|시간 초과/i.test(message) ? 1 : DRAFT_STAGE_MAX_RETRIES;
        if (isRetryableDraftError(error) && retriesUsed < retryCap) {
          state.retryStage = state.stage;
          state.retryCount = retriesUsed + 1;
          state.lastRetryError = message;
          await db.prepare("UPDATE article_candidates SET draft_status = 'generating', draft_stage = ?, draft_error = NULL, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_attempt_id = ?")
            .bind(state.stage, JSON.stringify(state), candidateId, attemptId).run().catch(() => null);
          const stageLabel = DRAFT_STAGE_LABELS[state.stage] || state.stage;
          return json({
            ok: true, creating: true, retrying: true, candidateId,
            stage: state.stage, stageLabel,
            attempt: state.retryCount, maxRetries: retryCap,
            progress: draftProgress(candidate, state), lastRetryError: message,
            retryAfterMs: draftRetryDelayMs(error, state.retryCount),
            message: stageLabel + " 단계 일시 오류로 자동 재시도합니다 (" + state.retryCount + "/" + DRAFT_STAGE_MAX_RETRIES + ")",
          }, 202);
        }
        /* 재시도해도 결과가 같은 오류이거나 재시도를 소진한 경우만
           failed로 남긴다. 단계 상태는 보존해 사람이 다시 누르면
           이 단계부터 재개된다. */
        const finalMessage = retriesUsed > 0
          ? message + " (자동 재시도 " + retriesUsed + "회 후에도 실패했습니다.)"
          : message;
        await db.prepare("UPDATE article_candidates SET draft_status = 'failed', draft_error = ?, draft_heartbeat_at = NULL, draft_attempt_id = NULL, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(finalMessage, JSON.stringify(state), candidateId).run().catch(() => null);
        return fail(error?.status && error.status < 500 ? error.status : 502, error?.code || "draft_failed", finalMessage);
      }
    }
    const title = cleanString(body?.title, 300);
    const url = cleanString(body?.url, 2000);
    if (!title || !/^https?:\/\//.test(url)) return fail(400, "invalid_candidate", "제목과 http(s) URL이 필요합니다.");
    /* 직접 추가 후보도 수집 후보와 같은 재료를 갖춰야 초안이
       단일 매체·빈 요약으로 시작하지 않는다. 요약·카테고리·
       우선순위·분석 각도·교차 출처를 함께 받는다. */
    await ensureCandidateColumns(db);
    const summary = cleanString(body?.summary, 4000) || null;
    const rawPriority = body?.priority === undefined || body?.priority === null || body?.priority === "" ? 35 : Number(body.priority);
    if (!Number.isFinite(rawPriority)) return fail(400, "invalid_priority", "우선순위가 올바르지 않습니다.");
    const priority = Math.min(100, Math.max(0, Math.round(rawPriority)));
    const crossInput = Array.isArray(body?.cross_sources) ? body.cross_sources : [];
    const seenCross = new Set([url]);
    const crossSources: any[] = [];
    for (const item of crossInput.slice(0, 10)) {
      const crossUrl = cleanString(item?.url, 2000);
      if (!/^https?:\/\//.test(crossUrl) || seenCross.has(crossUrl)) continue;
      seenCross.add(crossUrl);
      crossSources.push({
        title: cleanString(item?.title, 300) || cleanString(item?.source_name, 100) || crossUrl,
        url: crossUrl,
        source_name: cleanString(item?.source_name, 100) || null,
        summary: cleanString(item?.summary, 2000) || "",
      });
    }
    const hasHangul = /[\uAC00-\uD7A3]/.test(title);
    /* 같은 주제를 다시 등록하면 후보와 초안이 쌍으로 생긴다
       (아크 레이더스 id=42·43). 원문 URL 정규화나 제목이 같은
       기존 후보가 있으면 새로 만들지 않고 그 후보를 돌려준다. */
    const normalizeUrl = (value: string) => {
      try {
        const parsed = new URL(value);
        parsed.hostname = parsed.hostname.replace(/^www\./, "");
        parsed.search = "";
        parsed.hash = "";
        return (parsed.origin + parsed.pathname).replace(/\/+$/, "").toLowerCase();
      } catch { return value.trim().toLowerCase(); }
    };
    const normalizedTitle = title.replace(/[^0-9a-z가-힣]+/gi, "").toLowerCase();
    const existingRows = await db.prepare("SELECT id, title, title_ko, url, canonical_url, summary, summary_ko, analysis_angle, cross_sources_json FROM article_candidates ORDER BY id DESC LIMIT 500").all().catch(() => ({ results: [] }));
    const duplicate = (existingRows.results || []).find((row: any) =>
      normalizeUrl(row.canonical_url || row.url || "") === normalizeUrl(url)
      || [row.title, row.title_ko].some((value: any) => value && String(value).replace(/[^0-9a-z가-힣]+/gi, "").toLowerCase() === normalizedTitle));
    if (duplicate) {
      /* 재료 없이 먼저 등록된 후보를 다시 등록하면, 새로 준 요약·
         분석 각도·교차 출처를 기존 후보에 합쳐야 한다. 그냥
         돌려주면 초안이 빈 재료로 남아 게이트가 반복 차단된다. */
      let storedCross: any[] = [];
      try { storedCross = JSON.parse(duplicate.cross_sources_json || "[]"); } catch { storedCross = []; }
      if (!Array.isArray(storedCross)) storedCross = [];
      const mergedCross = [...storedCross];
      for (const item of crossSources) {
        if (!mergedCross.some((c: any) => normalizeUrl(c.url || "") === normalizeUrl(item.url))) mergedCross.push(item);
      }
      await db.prepare("UPDATE article_candidates SET summary = COALESCE(?, summary), summary_ko = COALESCE(?, summary_ko), analysis_angle = COALESCE(?, analysis_angle), cross_source_count = ?, cross_sources_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(summary, cleanString(body?.summary_ko, 4000) || (summary && /[\uAC00-\uD7A3]/.test(summary) ? summary : null),
          cleanString(body?.analysis_angle, 2000) || null,
          1 + mergedCross.length, mergedCross.length ? JSON.stringify(mergedCross) : null, duplicate.id).run().catch(() => null);
      return json({ ok: true, id: duplicate.id, duplicate: true, cross_source_count: 1 + mergedCross.length }, 200);
    }
    const inserted = await db.prepare("INSERT INTO article_candidates (title, title_ko, url, canonical_url, summary, summary_ko, topic, category, status, priority, analysis_angle, cross_source_count, cross_sources_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(title, cleanString(body?.title_ko, 300) || (hasHangul ? title : null), url, url, summary,
        cleanString(body?.summary_ko, 4000) || (summary && /[\uAC00-\uD7A3]/.test(summary) ? summary : null),
        cleanString(body?.topic, 200) || null,
        resolveCandidateCategory({ title, summary, category: cleanString(body?.category, 100) }),
        "discovered", priority, cleanString(body?.analysis_angle, 2000) || null,
        1 + crossSources.length, crossSources.length ? JSON.stringify(crossSources) : null).run();
    return json({ ok: true, id: inserted.meta?.last_row_id, cross_source_count: 1 + crossSources.length }, 201);
  } catch (error) { return serverError(error); }
}
