import { authorize, cleanString, editorialDb, fail, isResponse, json, readJson, serverError, timingSafeEqual } from "../_lib";
import { collectCandidates, dedupeScan, ensureDefaultSources, ensureOpsTables, reapStaleCollectRuns } from "./_ops";
import { isAgentName } from "../agents/_definitions";
import { runAgent } from "../agents/_runner";
import { ensureCandidateColumns, translateCandidates } from "../_candidate-i18n";
import { flushMailOutbox, mailConfigured } from "../../_mail";
import { isOpsCronRequest } from "./_cron";
import { enqueueXPost, flushXQueue } from "../publishing/_x-post";
import { enqueueInstagramPost, flushInstagramQueue } from "../publishing/_instagram-post";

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
    /* 발행된 기사의 X 카드뉴스 게시가 대기 중이면 관리자 접속 때 자동 게시한다. */
    const socialFlush = Promise.all([
      flushXQueue(context.env, db).catch(() => []),
      flushInstagramQueue(context.env, db).catch(() => []),
    ]);
    if (context.waitUntil) context.waitUntil(socialFlush); else await socialFlush;
    await ensureDefaultSources(db).catch(() => 0);
    const totals = await db.prepare("SELECT (SELECT COUNT(*) FROM article_candidates) AS candidates, (SELECT COUNT(*) FROM article_candidates WHERE status = \"discovered\") AS discovered, (SELECT COUNT(*) FROM articles) AS articles, (SELECT COUNT(*) FROM articles WHERE status = \"in_review\") AS in_review, (SELECT COUNT(*) FROM articles WHERE status = \"published\") AS published, (SELECT COUNT(*) FROM sources WHERE is_active = 1 AND feed_url IS NOT NULL) AS active_feeds, (SELECT COUNT(*) FROM agent_runs WHERE status = \"succeeded\") AS agent_succeeded, (SELECT COUNT(*) FROM agent_runs WHERE status = \"failed\") AS agent_failed").first();
    const ops = await db.prepare("SELECT COUNT(*) AS runs, SUM(collected) AS collected, SUM(duplicates) AS duplicates, SUM(failures) AS failures, AVG(duration_ms) AS avg_duration_ms FROM ops_runs WHERE run_type = \"collect\"").first();
    const costs = await db.prepare("SELECT COUNT(*) AS records, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records").first();
    const costByAgent = await db.prepare("SELECT agent_name, COUNT(*) AS runs, SUM(total_tokens) AS total_tokens, SUM(estimated_cost_usd) AS estimated_cost_usd FROM cost_records GROUP BY agent_name ORDER BY total_tokens DESC").all();
    const recentOps = await db.prepare("SELECT * FROM ops_runs ORDER BY id DESC LIMIT 20").all();
    const recentFailures = await db.prepare("SELECT id, agent_name, status, error_message, started_at FROM agent_runs WHERE status = \"failed\" ORDER BY id DESC LIMIT 10").all();
    const sources = await db.prepare("SELECT id, name, feed_url, reliability_score, is_active FROM sources ORDER BY id").all();
    const agentTotal = (totals?.agent_succeeded || 0) + (totals?.agent_failed || 0);
    return json({ ok: true, totals, ops, costs, costByAgent: costByAgent.results || [], agentSuccessRate: agentTotal ? Math.round(((totals.agent_succeeded || 0) / agentTotal) * 1000) / 10 : null, recentOps: recentOps.results || [], recentFailures: recentFailures.results || [], sources: sources.results || [], cronConfigured: Boolean(context.env.OPS_CRON_SECRET), publishAuthority: "auto-6h" });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const body = await readJson(context.request);
    let action = cleanString(body?.action, 50);
    let actor = "cron";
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
      return json({ ok: true, result: await flushXQueue(context.env, db) });
    }
    if (action === "social_enqueue_latest") {
      // 워크플로 파일 권한 문제로 발행 직후 호출을 못 넣은 우회 경로.
      // 운영 크론(30분 뒤)이 RSS 최신 기사를 보고 7시간 안에 발행된
      // 기사만 큐에 넣는다. 이미 큐에 있으면 상태가 유지된다.
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const rss = await fetch("https://metaspecdaily.com/rss.xml").then((r) => r.text()).catch(() => "");
      const item = rss.match(/<item>([\s\S]*?)<\/item>/)?.[1] || "";
      const pick = (tag: string) => (item.match(new RegExp(`<${tag}>([\s\S]*?)<\/${tag}>`))?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
      const slug = pick("link").match(/\/posts\/([^/]+)\//)?.[1] || "";
      const pub = Date.parse(pick("pubDate"));
      if (!slug || !pub || Date.now() - pub > 7 * 3600 * 1000) {
        return json({ ok: true, result: { skipped: true, slug } });
      }
      body.slug = slug; body.title = pick("title"); body.summary = pick("description");
      // 캐러셀 슬라이드 수를 정하려면 본문 이미지가 필요하다. RSS에는
      // 없어 기사 페이지에서 이미지 주소를 모아 본문처럼 넘긴다.
      try {
        const html = await fetch(`https://metaspecdaily.com/posts/${slug}/`).then((r) => r.text());
        const imgs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1])
          .filter((u) => /^https?:\/\//.test(u) && !/favicon|logo|avatar/i.test(u));
        body.body = [...new Set(imgs)].slice(0, 8).map((u) => `![](${u})`).join("\n");
        body.coverImage = imgs[0] || "";
      } catch { /* 이미지를 못 모아도 큐 등록은 시도하고 사유를 남긴다 */ }
      body.tags = [...item.matchAll(/<category>([^<]+)<\/category>/g)].map((m) => m[1]).slice(0, 5);
      action = "social_enqueue";
    }
    if (action === "social_enqueue") {
      // 6시간 자동 발행 워크플로가 발행 직후 호출한다. 큐 등록 결과와
      // 실패 사유를 응답과 로그에 한 줄로 남긴다.
      if (!(await isCronRequest(context))) return fail(401, "unauthorized", "운영 크론 인증이 필요합니다.");
      const db = editorialDb(context.env);
      if (isResponse(db)) return db;
      const slug = cleanString(body?.slug, 200);
      const title = cleanString(body?.title, 300);
      if (!slug || !title) return fail(400, "invalid_article", "slug와 title이 필요합니다.");
      // 파일 기사에는 DB id가 없어 슬러그 해시로 안정적인 큐 id를 만든다.
      let hash = 0;
      for (const ch of slug) hash = ((hash * 31) + ch.charCodeAt(0)) >>> 0;
      const articleId = 2000000000 + (hash % 1000000000);
      const tags = Array.isArray(body?.tags) ? body.tags.map((t: any) => String(t)).slice(0, 10) : [];
      const result: any = { slug, articleId };
      try { await enqueueXPost(db, articleId, slug, title, cleanString(body?.summary, 500), tags); result.xQueued = true; }
      catch (err: any) { result.xError = String(err?.message || err); }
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
      console.log(`[auto-publish-social] slug=${slug} x=${result.xError ? "실패:" + result.xError : "큐 등록"} instagram=${result.instagramError ? "실패:" + result.instagramError : "큐 등록"}`);
      result.xPost = await flushXQueue(context.env, db).catch((err: any) => [{ error: String(err?.message || err) }]);
      result.instagramPost = await flushInstagramQueue(context.env, db).catch((err: any) => [{ error: String(err?.message || err) }]);
      return json({ ok: !result.xError && !result.instagramError, result });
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
          for (const followAction of ["translate_pending", "mail_flush", "social_enqueue_latest", "x_flush", "instagram_flush"]) {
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
