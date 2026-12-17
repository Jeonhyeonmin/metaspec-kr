import { sameOrigin, forbidden } from './_origin';
interface Env { DB?: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
async function ensure(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS price_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, game_name TEXT NOT NULL,
    app_id INTEGER, target_percent INTEGER NOT NULL, webhook_url TEXT,
    notified_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(slug, webhook_url, target_percent))`).run();
}
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  let body: any; try { body = await request.json(); } catch { return json({ error: '잘못된 요청' }, 400); }
  const slug = String(body.slug ?? '').slice(0, 120);
  const gameName = String(body.gameName ?? '').slice(0, 160);
  const target = Number(body.targetPercent);
  const webhook = body.webhookUrl ? String(body.webhookUrl) : null;
  if (!slug || !gameName || ![25, 50, 75].includes(target)) return json({ error: '입력값을 확인하세요' }, 400);
  if (webhook && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/[\w/-]+$/.test(webhook)) return json({ error: '디스코드 웹훅 URL 형식이 아닙니다' }, 400);
  if (!env.DB) return json({ ok: true, stored: 'local-only' });
  await ensure(env.DB);
  await env.DB.prepare('INSERT OR IGNORE INTO price_alerts (slug, game_name, app_id, target_percent, webhook_url) VALUES (?, ?, ?, ?, ?)')
    .bind(slug, gameName, body.appId ?? null, target, webhook).run();
  return json({ ok: true, stored: 'd1' });
};
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  if (!env.DB) return json({ alerts: [] });
  await ensure(env.DB);
  const rows = await env.DB.prepare('SELECT slug, game_name, app_id, target_percent FROM price_alerts WHERE notified_at IS NULL LIMIT 100').all();
  return json({ alerts: rows.results ?? [] });
};
