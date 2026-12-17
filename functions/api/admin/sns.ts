// Phase 2·5·6: SNS 작업 생성/승인/예약/게시/재시도. 승인 전 게시 금지.
import { authorize, editorialDb, isResponse, serverError } from './_lib';
import { generateContent, publishExternal } from './_sns';
// @ts-ignore 순수 JS 코어
import { PLATFORMS, validateContent, canPublish, sha256Hex } from './_sns-core.js';
const reply = (data: any, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
async function publishJob(db: any, env: any, job: any) {
  const gate = canPublish(job, new Date().toISOString());
  if (!gate.ok) return { id: job.id, ok: false, reason: gate.reason };
  // 동시 실행 중복 게시 방지: 상태를 선점한 요청만 외부 호출한다.
  const claim = await db.prepare("UPDATE sns_jobs SET status='publishing', attempt_count=attempt_count+1, updated_at=datetime('now') WHERE id=? AND status IN ('approved','scheduled','failed')").bind(job.id).run();
  if (!claim.meta?.changes) return { id: job.id, ok: false, reason: 'already_claimed' };
  const attemptNo = (job.attempt_count ?? 0) + 1;
  try {
    const out = await publishExternal(env, job);
    await db.batch([
      db.prepare("UPDATE sns_jobs SET status='published', external_id=?, external_url=?, published_at=datetime('now'), last_error=NULL, updated_at=datetime('now') WHERE id=?").bind(out.externalId, out.externalUrl, job.id),
      db.prepare('INSERT INTO sns_attempts(id,job_id,attempt_no,result,external_id) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), job.id, attemptNo, 'success', out.externalId),
    ]);
    return { id: job.id, ok: true, externalId: out.externalId, externalUrl: out.externalUrl };
  } catch (e: any) {
    const msg = String(e?.message ?? e).slice(0, 500);
    await db.batch([
      db.prepare("UPDATE sns_jobs SET status='failed', last_error=?, updated_at=datetime('now') WHERE id=?").bind(msg, job.id),
      db.prepare('INSERT INTO sns_attempts(id,job_id,attempt_no,result,error) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(), job.id, attemptNo, e?.code === 'config_missing' ? 'config_missing' : 'failed', msg),
    ]);
    return { id: job.id, ok: false, reason: msg };
  }
}
export async function onRequestGet(context: any) {
  const auth = await authorize(context); if (isResponse(auth)) return auth;
  const db = editorialDb(context.env); if (isResponse(db)) return db;
  try {
    const { results } = await db.prepare('SELECT * FROM sns_jobs ORDER BY created_at DESC LIMIT 100').all();
    return reply({ ok: true, jobs: results });
  } catch (e) { return serverError(e); }
}
export async function onRequestPost(context: any) {
  const auth = await authorize(context); if (isResponse(auth)) return auth;
  const db = editorialDb(context.env); if (isResponse(db)) return db;
  try {
    const body: any = await context.request.json().catch(() => ({}));
    const action = body.action ?? 'create';
    if (['approve','schedule','publish','retry','publish_due'].includes(action) && auth.role !== 'admin') return reply({ ok: false, error: 'forbidden' }, 403);
    if (action === 'create') {
      const a = body.article ?? body;
      if (!a.slug || !a.title || !a.url) return reply({ ok: false, error: 'slug, title, url required' }, 400);
      // 초안 링크·이미지는 관리자 접속 도메인과 무관하게 공식 도메인으로 고정한다.
      const canonical = (u: string) => { try { const x = new URL(u); if (x.hostname.endsWith('.pages.dev')) { x.protocol = 'https:'; x.hostname = 'metaspecdaily.com'; x.port = ''; } return x.toString(); } catch { return u; } };
      a.url = canonical(a.url);
      const imageUrl = a.imageUrl ? canonical(a.imageUrl) : `https://metaspecdaily.com/sns/${encodeURIComponent(a.slug)}.png`;
      const jobs = [];
      for (const platform of PLATFORMS) {
        const content = await generateContent(context.env, platform, a);
        const q = validateContent(platform, content, a.url);
        const hash = await sha256Hex(`${platform}:${content}`);
        const id = crypto.randomUUID();
        const r = await db.prepare("INSERT OR IGNORE INTO sns_jobs(id,article_slug,article_title,article_url,platform,content,image_url,content_hash,status,quality_score,quality_issues) VALUES(?,?,?,?,?,?,?,?, 'pending_approval',?,?)").bind(id, a.slug, a.title, a.url, platform, content, imageUrl, hash, q.score, JSON.stringify(q.issues)).run();
        jobs.push({ platform, created: Boolean(r.meta?.changes), quality: q });
      }
      return reply({ ok: true, jobs });
    }
    if (action === 'publish_due') {
      const now = new Date().toISOString();
      const { results } = await db.prepare("SELECT * FROM sns_jobs WHERE status='approved' OR (status='scheduled' AND scheduled_at<=?) ORDER BY COALESCE(scheduled_at,created_at) LIMIT 20").bind(now).all();
      const out = []; for (const job of results) out.push(await publishJob(db, context.env, job));
      return reply({ ok: true, results: out });
    }
    const job = await db.prepare('SELECT * FROM sns_jobs WHERE id=?').bind(body.id).first();
    if (!job) return reply({ ok: false, error: 'not_found' }, 404);
    if (action === 'approve') await db.prepare("UPDATE sns_jobs SET status='approved', approved_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND status IN ('pending_approval','failed','rejected')").bind(body.id).run();
    else if (action === 'reject') await db.prepare("UPDATE sns_jobs SET status='rejected', updated_at=datetime('now') WHERE id=? AND status!='published'").bind(body.id).run();
    else if (action === 'schedule') {
      if (!body.scheduledAt || Number.isNaN(Date.parse(body.scheduledAt))) return reply({ ok: false, error: 'scheduledAt required' }, 400);
      await db.prepare("UPDATE sns_jobs SET status='scheduled', scheduled_at=?, approved_at=COALESCE(approved_at,datetime('now')), updated_at=datetime('now') WHERE id=? AND status IN ('pending_approval','approved','failed')").bind(new Date(body.scheduledAt).toISOString(), body.id).run();
    } else if (action === 'publish' || action === 'retry') {
      return reply({ ok: true, result: await publishJob(db, context.env, job) });
    } else return reply({ ok: false, error: 'unknown_action' }, 400);
    const updated = await db.prepare('SELECT * FROM sns_jobs WHERE id=?').bind(body.id).first();
    return reply({ ok: true, job: updated });
  } catch (e) { return serverError(e); }
}
