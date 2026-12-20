import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, timingSafeEqual } from "../_lib";
import { collectCandidates, dedupeScan, ensureDefaultSources, ensureOpsTables, reapStaleCollectRuns } from "./_ops";
import { isAgentName } from "../agents/_definitions";
import { runAgent } from "../agents/_runner";
import { ensureCandidateColumns, translateCandidates } from "../_candidate-i18n";
import { flushMailOutbox, mailConfigured } from "../../_mail";
import { isOpsCronRequest } from "./_cron";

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

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const db = editorialDb(context.env);
    if (isResponse(db)) return db;
    await reapStaleCollectRuns(db);
    await ensureDefaultSources(db).catch(() => 0);
    const totals = await db.prepare("SELECT (SELECT COUNT(*) FROM article_candidates) AS candidates, (SELECT COUNT(*) FROM article_candidates WHERE status = \"discovered\") AS discovered, (SELECT COUNT(*) FROM articles) AS articles, (SELECT COUNT(*) FROM articles WHERE status = \"in_review\") AS in_review, (SELECT COUNT(*) FROM articles WHERE status = \"published\") AS published, (SELECT COUNT(*) FROM sources WHERE is_active = 1 AND feed_url IS NOT NULL) AS active_feeds, (SELECT COUNT(*) FROM agent_runs WHERE status = \"succeeded\") AS agent_succeeded, (SELECT COUNT(*) FROM agent_runs WHERE status = \"failed\") AS agent_failed").first();
    const ops = await db.prepare("SELECT COUNT(*) AS runs, SUM(collected) AS collected, SUM(duplicates) AS duplicates, SUM(failures) AS failures, AVG(duration_ms) AS avg_duration_ms FROM ops_runs WHERE run_type = \"collect\"").first();
    const costs = await db.prepare("SELECT COUNT(*) AS records, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records").first();
    const costByAgent = await db.prepare("SELECT agent_name, COUNT(*) AS runs, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records GROUP BY agent_name ORDER BY total_tokens DESC").all();
    const recentOps = await db.prepare("SELECT * FROM ops_runs ORDER BY id DESC LIMIT 20").all();
    const recentFailures = await db.prepare("SELECT id, agent_name, status, error_message, started_at FROM agent_runs WHERE status = \"failed\" ORDER BY id DESC LIMIT 10").all();
    const sources = await db.prepare("SELECT id, name, feed_url, reliability_score, is_active FROM sources ORDER BY id").all();
    const agentTotal = (totals?.agent_succeeded || 0) + (totals?.agent_failed || 0);
    return json({ ok: true, totals, ops, costs, costByAgent: costByAgent.results || [], agentSuccessRate: agentTotal ? Math.round(((totals.agent_succeeded || 0) / agentTotal) * 1000) / 10 : null, recentOps: recentOps.results || [], recentFailures: recentFailures.results || [], sources: sources.results || [], cronConfigured: Boolean(context.env.OPS_CRON_SECRET), publishAuthority: "operator-only" });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const body = await readJson(context.request);
    const action = cleanString(body?.action, 50);
    let actor = "cron";
    if (action === "mail_flush") {
      // 메일 자동 발송은 크론 비밀값을 가진 호출만 한다. 관리자 수동
      // 발송은 /api/admin/portal의 mail_flush를 쓴다.
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      return json({ ok: true, result: await flushMailForCron(context.env) });
    }
    if (action === "collect" && (await isCronRequest(context))) {
      /* Scheduled collection only. Cron can never publish. */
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
      /* 수집 시점에 선별된 1건을 바로 한글화해 저장한다.
         나중에 번역 버튼으로 바꾸는 방식은 쓰지 않는다. */
      try {
        await ensureCandidateColumns(db);
        if (result.selected?.id) {
          const rows = await db.prepare("SELECT c.*, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id WHERE c.id = ?").bind(result.selected.id).all();
          result.translation = await translateCandidates(db, context.env, rows.results || [], 1);
          const row = (rows.results || [])[0];
          if (row?.title_ko) result.selected.title_ko = row.title_ko;
        } else {
          result.translation = { attempted: 0, translated: 0, error: null };
        }
      } catch (e: any) { result.translation = { attempted: 0, translated: 0, error: String(e?.message || e) }; }
      // 기존 6시간 운영 크론에 메일 큐 발송을 함께 태운다. 별도
      // 워크플로를 만들지 않아도 자동 발송이 돌고, 15분 주기가
      // 필요해지면 같은 mail_flush 액션을 따로 호출하면 된다.
      if (actor === "cron") result.mail = await flushMailForCron(context.env);
      return json({ ok: true, result });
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
    return fail(400, "invalid_action", "action은 collect, mail_flush, dedupe_scan, add_source, retry_agent 중 하나여야 합니다.");
  } catch (error: any) {
    if (error?.status) return fail(error.status, error.code || "ops_failed", error.message);
    return serverError(error);
  }
}
