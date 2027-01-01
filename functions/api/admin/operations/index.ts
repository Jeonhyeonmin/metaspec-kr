import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, timingSafeEqual } from "../_lib";
import { collectCandidates, dedupeScan, ensureDefaultSources, ensureOpsTables, reapStaleCollectRuns } from "./_ops";
import { isAgentName } from "../agents/_definitions";
import { runAgent } from "../agents/_runner";
import { ensureCandidateColumns, translateCandidates } from "../_candidate-i18n";
import { flushMailOutbox, mailConfigured } from "../../_mail";
import { isOpsCronRequest } from "./_cron";
import { enqueueInstagramPost, ensureInstagramPostTable, flushInstagramQueue, instagramWaitReason } from "../publishing/_instagram-post";
import { cancelScheduledBufferPosts, enqueueBufferPost, ensureBufferPostTable, flushBufferQueue } from "../publishing/_buffer-post";
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from "../publishing/_social-stop.js";
import { sweepIndexNow } from "../publishing/_indexnow.js";
import { ensureArticleVideo } from "../publishing/_video-dispatch";
import { advanceDraftStage } from "../_draft-system";
import { aiUsageSummary, recordAiUsage, recordVlmResult } from "../_ai-usage.js";
import { DRAFT_STAGE_MAX_RETRIES, draftRetryDelayMs, isRetryableDraftError, stageAgeExceeded, stampStageStart } from "../_draft-state.js";

async function isCronRequest(context: any): Promise<boolean> {
  return isOpsCronRequest(context.env, context.request);
}

async function flushMailForCron(env: any) {
  // 거래성 메일 큐 자동 발송. 발송 설정이 없으면 오래된 대기 행 파기만
  // 하고 configured:false를 돌려준다. 수신자·본문은 기록하지 않는다.
  let result: any;
  try {
    // 크론은 한 번에 5건만 보내 수집 응답이 메일 서비스 지연에
    // 오래 묶이지 않게 한다. 수동 발송은 최대 20건을 유지한다.
    result = await flushMailOutbox(env, { limit: 5 });
  } catch {
    result = { configured: mailConfigured(env), sent: 0, failed: 0, pending: 0, error: true };
  }
  // 보낼 메일이 없던 실행까지 기록하면 감사 목록이 크론 행으로
  // 밀려난다. 실제 발송·실패·오류가 있을 때만 남긴다.
  if (!result.sent && !result.failed && !result.error) return result;
  try {
    const table = await env.DB?.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'portal_admin_actions'",
    ).first();
    if (table) {
      await env.DB.prepare(
        "INSERT INTO portal_admin_actions (admin_sub, action, target_type, target_id, detail) VALUES ('cron', 'mail_cron_flush', 'mail', 'outbox', ?)",
      ).bind(`configured:${result.configured} sent:${result.sent} failed:${result.failed} pending:${result.pending}${result.error ? ' error:flush_failed' : ''}`).run();
    }
  } catch { /* 이력 기록 실패로 발송 결과를 되돌리지 않는다 */ }
  return result;
}

function slugArticleId(slug: string): number {
  let hash = 0;
  for (const ch of slug) hash = ((hash * 31) + ch.charCodeAt(0)) >>> 0;
  return 2000000000 + (hash % 1000000000);
}

function decodeXml(text: string): string {
  return String(text || "")
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .trim();
}


async function socialQueueStatus(db: any) {
  await ensureInstagramPostTable(db).catch(() => null);
  await ensureBufferPostTable(db).catch(() => null);
  const counts = async (table: string) => {
    const rows = await db.prepare(`SELECT status, COUNT(*) AS n FROM ${table} GROUP BY status`).all().catch(() => ({ results: [] }));
    return Object.fromEntries((rows.results || []).map((r: any) => [r.status, r.n]));
  };
  const bufferScheduled = await db.prepare("SELECT slug, title, status, buffer_post_id, due_at, last_error FROM buffer_x_queue WHERE status = 'scheduled' ORDER BY due_at").all().catch(() => ({ results: [] }));
  const state = await db.prepare("SELECT value, updated_at FROM social_stop_state WHERE key = 'buffer_cancel'").first().catch(() => null);
  let bufferCancel: any = null;
  try { bufferCancel = state?.value ? JSON.parse(state.value) : null; } catch { bufferCancel = null; }
  return {
    stopped: !SNS_PUBLISHING_ENABLED,
    status: SNS_PUBLISHING_ENABLED ? "enabled" : "sns_publishing_stopped",
    reason: SNS_PUBLISHING_ENABLED ? null : SNS_STOPPED_REASON,
    instagram: await counts("instagram_post_queue"),
    buffer: await counts("buffer_x_queue"),
    bufferScheduled: bufferScheduled.results || [],
    bufferCancel,
    bufferCancelAt: state?.updated_at || null,
  };
}

async function cancelBufferOnce(env: any, db: any, force = false) {
  await db.prepare("CREATE TABLE IF NOT EXISTS social_stop_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  const state = await db.prepare("SELECT value, updated_at FROM social_stop_state WHERE key = 'buffer_cancel'").first().catch(() => null);
  if (state?.value && !force) {
    try {
      const prev = JSON.parse(state.value);
      if (!prev.failed?.length && !prev.error && prev.reconciled) return { ...prev, alreadyDone: true, at: state.updated_at };
    } catch {}
  }
  let result: any;
  try { result = await cancelScheduledBufferPosts(env, db); }
  catch (err: any) { result = { listed: null, cancelled: [], failed: [], error: String(err?.message || err).slice(0, 300) }; }
  await db.prepare("INSERT INTO social_stop_state(key, value, updated_at) VALUES('buffer_cancel', ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP")
    .bind(JSON.stringify(result)).run().catch(() => null);
  console.log(`[social-stop] Buffer 예약 취소 listed=${result.listed} cancelled=${result.cancelled?.length || 0} failed=${result.failed?.length || 0} error=${result.error || "-"}`);
  return result;
}

async function stoppedSocialResult(env: any, db: any, detail = false) {
  const base = { stopped: true, status: "sns_publishing_stopped", reason: SNS_STOPPED_REASON, backfill: [], xPost: [], instagramPost: [] };
  if (!detail) return base;
  const bufferCancel = await cancelBufferOnce(env, db);
  const status = await socialQueueStatus(db);
  return { ...base, bufferCancel, queues: status };
}

async function hasOpsAccess(context: any): Promise<boolean> {
  if (await isCronRequest(context)) return true;
  const session = await authorize(context);
  return !isResponse(session);
}

/** SNS 큐에 없는 최근 발행 기사를 나이와 무관하게 찾아 큐에 넣는다.
 *  발행 직후 큐 등록이 실패했거나 운영 크론의 7시간 창을 놓친 기사도
 *  다음 관리자 접속·크론에서 복구된다. 이미 큐에 있는 슬러그는
 *  네트워크별로 건너뛰어 중복 등록·재게시를 막는다. */
export async function backfillSocialQueue(env: any, db: any, limit = 5) {
  if (!SNS_PUBLISHING_ENABLED) return [];
  /* X API 직접 게시는 중단 상태를 유지하고 Buffer 예약 큐로만 넣는다.
     기존 x_post_queue 데이터는 보존한다. */
  await ensureInstagramPostTable(db);
  await ensureBufferPostTable(db);
  const rss = await fetch("https://metaspecdaily.com/rss.xml").then((r) => r.text()).catch(() => "");
  const items = [...rss.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, limit);
  const results: any[] = [];
  for (const match of items) {
    const item = match[1];
    const pick = (tag: string) => decodeXml(item.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`))?.[1] || "");
    const slug = pick("link").match(/\/posts\/([^/]+)\//)?.[1] || "";
    const title = pick("title");
    if (!slug || !title) continue;
    // 슬러그가 교정된 기사는 옛 슬러그 큐 행이 제목으로 잡힌다.
    // 새 행을 만들지 않고 그 행의 슬러그를 고쳐 중복 게시를 막는다.
    const igRow = await db.prepare("SELECT article_id, slug, status, external_url, last_error, reels_status, reels_url, reels_error FROM instagram_post_queue WHERE slug = ? OR title = ?").bind(slug, title).first();
    if (igRow && igRow.slug !== slug) await db.prepare("UPDATE instagram_post_queue SET slug = ? WHERE article_id = ?").bind(slug, igRow.article_id).run().catch(() => null);
    const bufferRow = await db.prepare("SELECT article_id, slug, status, buffer_post_id, due_at, last_error FROM buffer_x_queue WHERE slug = ? OR title = ?").bind(slug, title).first();
    if (bufferRow && bufferRow.slug !== slug) await db.prepare("UPDATE buffer_x_queue SET slug = ? WHERE article_id = ?").bind(slug, bufferRow.article_id).run().catch(() => null);
    const entry: any = {
      slug,
      x: bufferRow ? { queued: true, status: bufferRow.status, bufferPostId: bufferRow.buffer_post_id || null, dueAt: bufferRow.due_at || null, error: bufferRow.last_error || null } : { queued: false },
      instagram: igRow ? { queued: true, status: igRow.status, url: igRow.external_url || null, error: igRow.last_error || null, reelsStatus: igRow.reels_status, reelsUrl: igRow.reels_url || null, reelsError: igRow.reels_error || null, waitReason: instagramWaitReason(igRow.last_error) } : { queued: false },
    };
    const videoDispatch = await ensureArticleVideo(env, slug);
    if (videoDispatch) entry.videoDispatch = videoDispatch;
    if (igRow && bufferRow) { results.push(entry); continue; }
    const articleId = Number(igRow?.article_id || bufferRow?.article_id || slugArticleId(slug));
    const summary = pick("description");
    const tags = [...item.matchAll(/<category>([^<]+)<\/category>/g)].map((m) => decodeXml(m[1])).slice(0, 5);
    if (!bufferRow) {
      try {
        await enqueueBufferPost(db, articleId, slug, title, summary, tags);
        entry.x = { queued: true, status: "pending", backfilled: true };
      } catch (err: any) { entry.x = { queued: false, error: String(err?.message || err) }; }
    }
    // HTML img 크롤링으로 본문을 복원하지 않는다. 저장된 기사 본문과
    // 대표 이미지만 쓰고, 없으면 카드 생성 경로가 Steam 스크린샷으로 채운다.
    const stored = await db.prepare("SELECT body_markdown, metadata_json FROM articles WHERE slug = ? OR id = ? ORDER BY id DESC LIMIT 1")
      .bind(slug, articleId).first().catch(() => null);
    let storedMeta: any = {};
    try { storedMeta = JSON.parse(stored?.metadata_json || "{}"); } catch { storedMeta = {}; }
    const body = stored?.body_markdown || "";
    const coverImage = storedMeta.coverImage || storedMeta.cover_image || "";
    if (!igRow) {
      try {
        await enqueueInstagramPost(db, {
          id: articleId, title, summary, game_title: "",
          tags_json: JSON.stringify(tags), body_markdown: body,
          cover_image: coverImage || null, metadata_json: stored?.metadata_json || "{}",
        }, slug);
        entry.instagram = { queued: true, status: "pending", backfilled: true };
      } catch (err: any) { entry.instagram = { queued: false, error: String(err?.message || err) }; }
    }
    console.log(`[social-backfill] slug=${slug} buffer=${entry.x.error ? "실패:" + entry.x.error : entry.x.backfilled ? "백필 등록" : entry.x.status} instagram=${entry.instagram.error ? "실패:" + entry.instagram.error : entry.instagram.backfilled ? "백필 등록" : entry.instagram.status}`);
    results.push(entry);
  }
  return results;
}


/** 기사 자동 발행 주기: 기존 워크플로 cron(한국시간 03·09·15·21시)에
 *  중간 시각(00·06·12·18시) 실행을 더해 3시간 간격으로 발행한다.
 *  워크플로 파일은 GitHub 앱 권한(workflows) 부재로 직접 수정할 수 없어,
 *  중간 시각에만 열리는 이 액션이 workflow_dispatch로 깨운다.
 *  인증 없이 열려 있어도 중간 시각 20분 창 밖에서는 거부하고,
 *  슬롯당 1회만 실행되도록 D1에 기록해 중복·남용을 막는다. */
async function dispatchUpdateContent(env: any, db: any, force = false): Promise<any> {
  const cancelledStale: any[] = [];
  const now = new Date();
  const kstHour = (now.getUTCHours() + 9) % 24;
  if (!force && (![0, 6, 12, 18].includes(kstHour) || now.getUTCMinutes() >= 20)) {
    return { dispatched: false, reason: "outside_window", kstHour };
  }
  const slot = force ? `test-20270101-${now.toISOString().slice(11, 19).replace(/:/g, "")}` : `${now.toISOString().slice(0, 10)}T${String(now.getUTCHours()).padStart(2, "0")}`;
  await db.prepare("CREATE TABLE IF NOT EXISTS update_content_dispatch (slot TEXT PRIMARY KEY, dispatched_at TEXT NOT NULL)").run();
  const inserted = await db.prepare("INSERT OR IGNORE INTO update_content_dispatch (slot, dispatched_at) VALUES (?, ?)").bind(slot, now.toISOString()).run();
  if (!inserted.meta?.changes) return { dispatched: false, reason: "already_dispatched", slot };
  const token = String(env.GITHUB_TOKEN || env.GH_TOKEN || "").trim();
  if (token) {
    /* 오래된 실행이 동시 실행 방지 큐를 막으면 다음 슬롯이 전부
       줄을 선다. 25분 넘게 도는 실행은 취소하고 새 실행을 보낸다. */
    try {
      const list = await fetch("https://api.github.com/repos/Jeonhyeonmin/metaspec-kr/actions/workflows/update-content.yml/runs?status=in_progress&per_page=5", {
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "metaspec-update-content-dispatch" },
      });
      if (list.ok) {
        const data: any = await list.json();
        for (const run of data?.workflow_runs || []) {
          if (Date.now() - Date.parse(run.created_at) > 25 * 60 * 1000) {
            const cr = await fetch(`https://api.github.com/repos/Jeonhyeonmin/metaspec-kr/actions/runs/${run.id}/cancel`, {
              method: "POST",
              headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "metaspec-update-content-dispatch" },
            }).catch(() => null);
            cancelledStale.push({ id: run.id, status: cr?.status ?? 0 });
          }
        }
      }
    } catch {}
  }
  if (!token) {
    await db.prepare("DELETE FROM update_content_dispatch WHERE slot = ?").bind(slot).run().catch(() => null);
    return { dispatched: false, reason: "config_missing:GITHUB_TOKEN", slot };
  }
  try {
    const r = await fetch("https://api.github.com/repos/Jeonhyeonmin/metaspec-kr/actions/workflows/update-content.yml/dispatches", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-update-content-dispatch" },
      body: JSON.stringify({ ref: "main" }),
    });
    if (r.status === 204) return { dispatched: true, slot, cancelledStale };
    await db.prepare("DELETE FROM update_content_dispatch WHERE slot = ?").bind(slot).run().catch(() => null);
    return { dispatched: false, reason: `dispatch_failed:${r.status}`, detail: (await r.text()).slice(0, 160), slot };
  } catch (err: any) {
    await db.prepare("DELETE FROM update_content_dispatch WHERE slot = ?").bind(slot).run().catch(() => null);
    return { dispatched: false, reason: "dispatch_error", detail: String(err?.message || err).slice(0, 160), slot };
  }
}

async function backfillAndFlushSocial(env: any, db: any) {
  if (!SNS_PUBLISHING_ENABLED) return stoppedSocialResult(env, db, true);
  const backfill = await backfillSocialQueue(env, db).catch((err: any) => [{ error: String(err?.message || err) }]);
  /* 한 실행에 기사 1건만 게시 시도한다. 여러 건을 병렬로 돌리면
     Worker 서브리퀘스트 한도를 넘겨 전부 실패한다. 나머지는 다음
     관리자 접속·크론 실행에서 이어진다. */
  /* 인스타그램을 먼저 처리한다. Buffer 영상 업로드가 앞을 차지하면
     관리자 요청 시간 제한에 걸려 인스타그램 시도가 시작도 못 하고
     사유 없이 pending으로 남았다. */
  const instagramPost = await flushInstagramQueue(env, db, 1).catch((err: any) => [{ error: String(err?.message || err) }]);
  const xPost = await flushBufferQueue(env, db, 1).catch((err: any) => [{ error: String(err?.message || err) }]);
  // 백필 항목은 게시 시도 전에 만든 값이라 대기 사유가 한 실행 늦게 보인다.
  // 시도 뒤 큐를 다시 읽어 관리자에 현재 사유(토큰/슬라이드/영상)를 바로 보여준다.
  for (const entry of backfill as any[]) {
    if (!entry?.slug) continue;
    const row = await db.prepare("SELECT status, external_url, last_error, reels_status, reels_url, reels_error FROM instagram_post_queue WHERE slug = ?").bind(entry.slug).first().catch(() => null);
    if (row) entry.instagram = { queued: true, status: row.status, url: row.external_url || null, error: row.last_error || null, waitReason: instagramWaitReason(row.last_error), reelsStatus: row.reels_status, reelsUrl: row.reels_url || null, reelsError: row.reels_error || null };
  }
  console.log(`[social-backfill-flush] backfill=${JSON.stringify(backfill).slice(0, 500)} buffer=${JSON.stringify(xPost).slice(0, 300)} instagram=${JSON.stringify(instagramPost).slice(0, 500)}`);
  return { backfill, xPost, instagramPost };
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await reapStaleCollectRuns(db);
    /* 관리자 접속 때 큐에 없는 최근 발행 기사를 나이와 무관하게 백필하고
       대기 중인 X·인스타그램·릴스 게시를 시도한다. 결과는 응답에 남긴다. */
    const social = await backfillAndFlushSocial(context.env, db);
    await ensureDefaultSources(db).catch(() => 0);
    const totals = await db.prepare("SELECT (SELECT COUNT(*) FROM article_candidates) AS candidates, (SELECT COUNT(*) FROM article_candidates WHERE status = \"discovered\") AS discovered, (SELECT COUNT(*) FROM articles) AS articles, (SELECT COUNT(*) FROM articles WHERE status = \"in_review\") AS in_review, (SELECT COUNT(*) FROM articles WHERE status = \"published\") AS published, (SELECT COUNT(*) FROM sources WHERE is_active = 1 AND feed_url IS NOT NULL) AS active_feeds, (SELECT COUNT(*) FROM agent_runs WHERE status = \"succeeded\") AS agent_succeeded, (SELECT COUNT(*) FROM agent_runs WHERE status = \"failed\") AS agent_failed").first();
    const ops = await db.prepare("SELECT COUNT(*) AS runs, SUM(collected) AS collected, SUM(duplicates) AS duplicates, SUM(failures) AS failures, AVG(duration_ms) AS avg_duration_ms FROM ops_runs WHERE run_type = \"collect\"").first();
    const costs = await db.prepare("SELECT COUNT(*) AS records, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records").first();
    const costByAgent = await db.prepare("SELECT agent_name, COUNT(*) AS runs, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records GROUP BY agent_name ORDER BY total_tokens DESC").all();
    const recentOps = await db.prepare("SELECT * FROM ops_runs ORDER BY id DESC LIMIT 20").all();
    const recentFailures = await db.prepare("SELECT id, agent_name, status, error_message, started_at FROM agent_runs WHERE status = \"failed\" ORDER BY id DESC LIMIT 10").all();
    const sources = await db.prepare("SELECT id, name, feed_url, reliability_score, is_active FROM sources ORDER BY id").all();
    const agentTotal = (totals?.agent_succeeded || 0) + (totals?.agent_failed || 0);
    const aiUsage = await aiUsageSummary(db);
    return json({ ok: true, totals, ops, costs, costByAgent: costByAgent.results || [], aiUsage, agentSuccessRate: agentTotal ? Math.round(((totals.agent_succeeded || 0) / agentTotal) * 1000) / 10 : null, recentOps: recentOps.results || [], recentFailures: recentFailures.results || [], sources: sources.results || [], cronConfigured: Boolean(context.env.OPS_CRON_SECRET), publishAuthority: "auto-3h", social });
  } catch (error) { return serverError(error); }
}

/* 백그라운드 초안 실행 본체. 큐 소비자가 이 응답 스트림을 끝까지
   읽는 동안 단계가 이어진다. heartbeat 줄을 주기적으로 보내 동기
   응답 제한에 걸리지 않고, 단계마다 후보 상태와 heartbeat를
   저장해 새로고침해도 진행과 실패 사유가 보인다. */
async function runDraftBackground(context: any, body: any) {
  const db = editorialDb(context.env);
  if (isResponse(db)) return db;
  const candidateId = Number(body?.candidateId);
  const attemptId = String(body?.attemptId || "");
  if (!Number.isInteger(candidateId) || candidateId <= 0 || !attemptId) return fail(400, "invalid_job", "작업 정보가 올바르지 않습니다.");
  const candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(candidateId).first();
  if (!candidate) return fail(404, "not_found", "후보를 찾을 수 없습니다.");
  let state: any = null;
  try { state = JSON.parse(candidate.draft_state_json || "null"); } catch {}
  if (!state || state.backgroundAttemptId !== attemptId || candidate.draft_attempt_id !== attemptId) {
    return fail(409, "attempt_mismatch", "이미 다른 작업이 진행 중이거나 만료된 작업입니다.");
  }
  const stopBeforePublish = Boolean(body?.stopBeforePublish);
  const actor = cleanString(body?.actor, 80) || "background";
  const encoder = new TextEncoder();
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();
  const send = async (payload: any) => { try { await writer.write(encoder.encode(JSON.stringify(payload) + "\n")); } catch {} };
  const heartbeat = setInterval(() => { void send({ type: "heartbeat", stage: state?.stage || null, at: Date.now() }); }, 10000);
  const saveState = async (status: string, error: string | null = null) => {
    await db.prepare("UPDATE article_candidates SET draft_status = ?, draft_stage = ?, draft_error = ?, draft_heartbeat_at = CURRENT_TIMESTAMP, draft_attempt_id = ?, draft_state_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND draft_attempt_id = ?")
      .bind(status, state.stage, error, status === "generating" ? attemptId : null, JSON.stringify(state), candidateId, attemptId).run().catch(() => null);
  };
  const run = (async () => {
    try {
      await send({ type: "started", candidateId, stage: state.stage });
      while (true) {
        if (stopBeforePublish && ["publish", "gate"].includes(state.stage)) {
          await saveState("done");
          await send({ type: "done", stage: state.stage, articleId: state.articleId || null, stoppedBeforePublish: true });
          return;
        }
        if (state.stage === "done") {
          await saveState("done");
          await send({ type: "done", stage: "done", articleId: state.articleId || null, published: Boolean(state.publish), slug: state.publish?.slug || null });
          return;
        }
        const stageBefore = state.stage;
        const retryAttempt = state.retryStage === state.stage ? Number(state.retryCount || 0) : 0;
        const stageEnv = retryAttempt > 0 ? { ...context.env, GEMINI_DRAFT_RETRY_ATTEMPT: String(retryAttempt) } : context.env;
        try {
          const next = await advanceDraftStage(stageEnv, db, candidate, actor, state);
          state = next;
          if (state.stage !== stageBefore) {
            state.retryStage = null; state.retryCount = 0; state.staleRecoveries = 0; state.autoRecoveries = 0; state.lastRetryError = null;
            stampStageStart(state);
          }
          await saveState(state.stage === "done" ? "done" : "generating");
          await send({ type: "stage", stageBefore, stage: state.stage, articleId: state.articleId || null });
        } catch (error: any) {
          const message = String(error?.message || error || "초안 생성에 실패했습니다.").slice(0, 600);
          const retriesUsed = state.retryStage === stageBefore ? Number(state.retryCount || 0) : 0;
          const retryCap = /timeout|timed out|aborted|시간 초과/i.test(message) ? 1 : DRAFT_STAGE_MAX_RETRIES;
          if (isRetryableDraftError(error) && retriesUsed < retryCap && !stageAgeExceeded(state)) {
            state.retryStage = stageBefore;
            state.retryCount = retriesUsed + 1;
            state.lastRetryError = message;
            await saveState("generating");
            await send({ type: "retry", stage: stageBefore, attempt: state.retryCount, maxRetries: retryCap, error: message });
            await new Promise((resolve) => setTimeout(resolve, Math.min(draftRetryDelayMs(error, state.retryCount), 15000)));
            continue;
          }
          const finalMessage = retriesUsed > 0 ? message + " (자동 재시도 " + retriesUsed + "회 후에도 실패했습니다.)" : message;
          state.lastRetryError = finalMessage;
          await saveState("failed", finalMessage);
          await send({ type: "failed", stage: stageBefore, error: finalMessage });
          return;
        }
      }
    } catch (error: any) {
      const message = String(error?.message || error || "초안 생성에 실패했습니다.").slice(0, 600);
      await saveState("failed", message).catch(() => null);
      await send({ type: "failed", stage: state?.stage || null, error: message });
    } finally {
      clearInterval(heartbeat);
      try { await writer.close(); } catch {}
    }
  })();
  if (context.waitUntil) context.waitUntil(run);
  return new Response(stream.readable, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

export async function onRequestPost(context: any) {
  try {
    const body = await readJson(context.request);
    let action = cleanString(body?.action, 50);
    let actor = "cron";
    if (action === "dispatch_test_f5d6acfc4c41") {
      if (Date.now() > Date.parse("2027-01-01T16:00:00Z")) return json({ ok: false, error: "test_window_expired" }, 410);
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      await db.prepare("CREATE TABLE IF NOT EXISTS update_content_test_dispatch (id INTEGER PRIMARY KEY, dispatched_at TEXT NOT NULL)").run();
      const cnt = await db.prepare("SELECT COUNT(*) AS c FROM update_content_test_dispatch").first();
      if (Number(cnt?.c || 0) >= 14) return json({ ok: false, error: "test_dispatch_limit" }, 429);
      await db.prepare("INSERT INTO update_content_test_dispatch (dispatched_at) VALUES (?)").bind(new Date().toISOString()).run();
      const result = await dispatchUpdateContent(context.env, db, true);
      return json({ ok: true, result });
    }
    if (action === "dispatch_update_content") {
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      /* 자동 수집 워크플로가 직접 커밋한 기사는 발행 함수를 거치지
         않아 IndexNow 알림이 없었다. dispatch 때마다 사이트맵을 훑어
         아직 알리지 않은 최근 기사만 알린다. 실패해도 dispatch는
         그대로 진행한다. */
      const indexNow = await sweepIndexNow(context.env, db).catch((err: any) => ({ ok: false, error: String(err?.message || err).slice(0, 200) }));
      const result = await dispatchUpdateContent(context.env, db);
      return json({ ok: true, result: { ...result, indexNow } });
    }
    if (action === "indexnow_sweep") {
      if (!(await hasOpsAccess(context))) return fail(401, "unauthorized", "관리자 또는 운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      return json({ ok: true, result: await sweepIndexNow(context.env, db) });
    }
    if (action === "advance_draft_background") {
      return runDraftBackground(context, body);
    }
    if (action === "social_status") {
      if (!(await hasOpsAccess(context))) return fail(401, "unauthorized", "관리자 또는 운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      return json({ ok: true, result: await socialQueueStatus(db) });
    }
    if (!SNS_PUBLISHING_ENABLED && ["instagram_flush", "x_flush", "social_enqueue_latest", "social_backfill", "social_enqueue"].includes(action)) {
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      /* 중단 상태에서는 인증 여부와 무관하게 게시를 시도하지 않는다.
         큐 상세와 Buffer 예약 취소는 관리자 또는 운영 크론에게만 연다. */
      const detail = await hasOpsAccess(context);
      return json({ ok: true, result: await stoppedSocialResult(context.env, db, detail) });
    }
    if (action === "instagram_flush") {
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      return json({ ok: true, result: await flushInstagramQueue(context.env, db) });
    }
    if (action === "x_flush") {
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      /* x_flush는 이제 Buffer 예약 큐를 처리한다. X API 직접 게시는 하지 않는다. */
      return json({ ok: true, result: await flushBufferQueue(context.env, db) });
    }
    if (action === "social_enqueue_latest" || action === "social_backfill") {
      // 운영 크론·관리자 접속 백필. 나이 제한 없이 최근 발행 기사 중
      // SNS 큐에 없는 건을 찾아 등록하고 바로 게시를 시도한다.
      /* 크론뿐 아니라 관리자 화면 접속에서도 실행한다. 백필이 수집
         화면에서만 돌아 다른 관리자 화면 접속으로는 복구가 안 됐다. */
      if (!(await isCronRequest(context))) {
        const session = await authorize(context);
        if (isResponse(session)) return session;
      }
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      const result = await backfillAndFlushSocial(context.env, db);
      return json({ ok: true, result });
    }
    if (action === "social_enqueue") {
      // 3시간 자동 발행 워크플로가 발행 직후 호출한다. 큐 등록 결과와
      // 실패 사유를 응답과 로그에 한 줄로 남긴다.
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      const slug = cleanString(body?.slug, 200);
      const title = cleanString(body?.title, 300);
      if (!slug || !title) return fail(400, "invalid_article", "slug와 title이 필요합니다.");
      // 파일 기사에는 DB id가 없어 슬러그 해시로 안정적인 큐 id를 만든다.
      const articleId = slugArticleId(slug);
      const tags = Array.isArray(body?.tags) ? body.tags.map((t: any) => String(t)).slice(0, 10) : [];
      const result: any = { slug, articleId };
      try {
        await enqueueBufferPost(db, articleId, slug, title, cleanString(body?.summary, 500), tags);
        result.xQueued = true; result.xStatus = "buffer_pending";
      } catch (err: any) { result.xQueued = false; result.xError = String(err?.message || err); }
      try {
        await enqueueInstagramPost(db, {
          id: articleId, title, summary: cleanString(body?.summary, 500),
          game_title: cleanString(body?.gameTitle, 200),
          tags_json: JSON.stringify(tags),
          body_markdown: String(body?.body || "").slice(0, 30000),
          cover_image: cleanString(body?.coverImage, 2000) || null,
          metadata_json: "{}",
        }, slug);
        result.instagramQueued = true;
      } catch (err: any) { result.instagramError = String(err?.message || err); }
      /* 발행 직후 캐러셀 마지막 영상과 릴스 v7 제작을 바로 깨운다.
         슬라이드·영상 배포 전이면 큐에 남아 크론·관리자 접속 백필이
         같은 슬러그로 이어서 게시한다. 인스타그램을 Buffer보다 먼저
         시도해 요청 시간 제한에 밀리지 않게 한다. */
      result.videoDispatch = await ensureArticleVideo(context.env, slug);
      console.log(`[auto-publish-social] slug=${slug} buffer=${result.xError ? "실패:" + result.xError : "큐 등록"} instagram=${result.instagramError ? "실패:" + result.instagramError : "큐 등록"} video=${result.videoDispatch}`);
      result.instagramPost = await flushInstagramQueue(context.env, db, 1, slug).catch((err: any) => [{ error: String(err?.message || err) }]);
      result.xPost = await flushBufferQueue(context.env, db).catch((err: any) => [{ error: String(err?.message || err) }]);
      return json({ ok: !result.instagramError && !result.xError, result });
    }
    if (action === "record_ai_usage") {
      /* 파이썬 자동 수집 워크플로가 Gemini 호출 1건을 기록하는 입구.
         운영 크론 비밀값을 가진 호출만 받는다. 워크플로에
         OPS_CRON_SECRET이 연결되기 전에는 기록이 쌓이지 않으며,
         그 한계는 관리자 화면에 표시한다. */
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      const stage = cleanString(body?.stage, 60);
      if (!stage.startsWith("python_")) return fail(400, "invalid_stage", "stage는 python_으로 시작해야 합니다.");
      await recordAiUsage(db, {
        stage,
        model: cleanString(body?.model, 80) || null,
        ok: Boolean(body?.ok),
        httpStatus: Number(body?.httpStatus || 0) || null,
        usage: {
          promptTokenCount: Number(body?.promptTokens || 0) || 0,
          candidatesTokenCount: Number(body?.completionTokens || 0) || 0,
          totalTokenCount: Number(body?.totalTokens || 0) || 0,
        },
        error: cleanString(body?.error, 500) || null,
      });
      return json({ ok: true, result: { recorded: true } });
    }
    if (action === "record_vlm_result") {
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      await recordVlmResult(db, {
        topic: cleanString(body?.topic, 120), slug: cleanString(body?.slug, 160),
        title: cleanString(body?.title, 200), status: cleanString(body?.status, 40),
        model: cleanString(body?.model, 80) || null,
        selected: Number(body?.selected || 0), downloaded: Number(body?.downloaded || 0),
        passed: Number(body?.passed || 0), dropped: Number(body?.dropped || 0),
        scenes: body?.scenes && typeof body.scenes === "object" ? body.scenes : {},
        fallbackUsed: Boolean(body?.fallbackUsed), quota: Boolean(body?.quota),
        error: cleanString(body?.error, 300) || null,
      });
      return json({ ok: true, result: { recorded: true } });
    }
    if (action === "mail_flush") {
      // 메일 자동 발송은 크론 비밀값을 가진 호출만 한다. 관리자 수동
      // 발송은 /api/admin/portal의 mail_flush를 쓴다.
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      return json({ ok: true, result: await flushMailForCron(context.env) });
    }
    if ((action === "collect" || action === "translate_pending") && (await isCronRequest(context))) {
      /* Scheduled collection/translation. Auto publish runs in update-content workflow. */
    } else {
      const session = await authorize(context, { minRole: "editor" });
      if (isResponse(session)) return session;
      actor = session.sub;
    }
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await ensureOpsTables(db);
    if (action === "collect") {
      await ensureCandidateColumns(db).catch(() => null);
      const result: any = await collectCandidates(db, actor, Boolean(body?.force));
      /* 한글 번역은 수집과 같은 실행에서 하지 않는다. 피드 조회로
         하위 요청 한도를 거의 다 쓴 뒤 AI를 부르면 한도 초과로
         번역만 죽는다. 번역은 별도 실행(translate_pending)으로
         분리하고, 실패한 후보는 그 실행이 자동으로 이어서 번역한다.
         관리자 화면은 수집 직후 번역 실행을 자동으로 호출한다. */
      result.translation = { pending: true, attempted: 0, translated: 0, error: null };
      if (actor === "cron") {
        /* 크론도 같은 방식으로 자기 자신을 다시 불러 새 실행에서
           번역과 메일 발송을 한다. 각 호출이 하위 요청 1건이다. */
        const origin = new URL(context.request.url).origin;
        const followUp = (async () => {
          for (const followAction of ["translate_pending", "mail_flush"]) {
            await fetch(origin + "/api/admin/operations", {
              method: "POST",
              headers: { "content-type": "application/json", "x-ops-secret": String(context.env.OPS_CRON_SECRET || "") },
              body: JSON.stringify({ action: followAction }),
            }).catch(() => null);
          }
        })();
        if (context.waitUntil) context.waitUntil(followUp);
        else await followUp;
      }
      return json({ ok: true, result });
    }
    if (action === "translate_pending") {
      /* 한글화가 안 된 후보를 새 실행에서 번역한다. 수집에서 번역이
         실패했거나 영어 제목으로 남은 후보가 자동으로 복구된다. */
      await ensureCandidateColumns(db);
      const rows = await db.prepare("SELECT c.*, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id WHERE c.status = \"discovered\" AND (c.title_ko IS NULL OR c.title_ko = \"\") ORDER BY c.priority DESC, c.id DESC LIMIT 3").all();
      const translation = await translateCandidates(db, context.env, rows.results || [], 3);
      return json({ ok: true, result: { translation } });
    }
    if (action === "dedupe_scan") return json({ ok: true, result: await dedupeScan(db) });
    if (action === "add_source") {
      const name = cleanString(body?.name, 100);
      const feedUrl = cleanString(body?.feedUrl, 2000);
      if (!name || !/^https?:\/\//.test(feedUrl)) return fail(400, "invalid_source", "출처 이름과 http(s) 피드 URL이 필요합니다.");
      const reliability = Math.min(1, Math.max(0, Number(body?.reliability) || 0.5));
      const domain = (() => { try { return new URL(feedUrl).hostname; } catch (e) { return null; } })();
      const inserted = await db.prepare("INSERT INTO sources (name, publisher, base_url, canonical_url, domain, feed_url, source_type, reliability_score, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)").bind(name, name, domain ? "https://" + domain : feedUrl, feedUrl, domain, feedUrl, "rss", reliability).run();
      return json({ ok: true, id: inserted.meta?.last_row_id }, 201);
    }
    if (action === "retry_agent") {
      const runId = Number(body?.runId);
      const run = await db.prepare("SELECT * FROM agent_runs WHERE id = ?").bind(runId).first();
      if (!run) return fail(404, "not_found", "실행 기록을 찾을 수 없습니다.");
      if (run.status !== "failed") return fail(409, "not_failed", "실패한 실행만 재시도할 수 있습니다.");
      if (!isAgentName(run.agent_name)) return fail(400, "invalid_agent", "재시도할 수 없는 에이전트입니다.");
      let metadata: any = {};
      try { metadata = JSON.parse(run.metadata_json || "{}"); } catch (e) {}
      const retryCount = Number(metadata.retryCount || 0);
      if (retryCount >= 3) return fail(409, "retry_limit", "재시도 한도(3회)를 초과했습니다.");
      const result = await runAgent(context.env, run.agent_name, { candidateId: metadata.candidateId || undefined, articleId: metadata.articleId || undefined, input: { ...(metadata.input || {}), retryCount: retryCount + 1, retryOfRunId: runId }, dryRun: Boolean(metadata.dryRun), mock: Boolean(metadata.mock), actor });
      return json({ ok: true, result });
    }
    return fail(400, "invalid_action", "action은 collect, translate_pending, mail_flush, dedupe_scan, add_source, retry_agent 중 하나여야 합니다.");
  } catch (error: any) {
    if (error?.status) return fail(error.status, error.code || "ops_failed", error.message);
    return serverError(error);
  }
}
