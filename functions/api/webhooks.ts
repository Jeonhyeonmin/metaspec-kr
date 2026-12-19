import { sameOrigin, forbidden } from './_origin';
// 디스코드 웹훅 속보 구독: 등록·해지 (D1 DB, 테이블 자동 생성)
interface Env { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const WEBHOOK_RE = /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const CATEGORIES = new Set(['전체', '게임 소식', '게임 리뷰', '트렌드', '유출 검증']);
export async function ensureWebhooks(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS discord_webhooks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    webhook_url TEXT NOT NULL UNIQUE,
    categories TEXT NOT NULL DEFAULT '["전체"]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
}
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = (await request.json().catch(() => null)) as any;
  const webhookUrl = String(body?.webhookUrl ?? '').trim();
  const categories = Array.isArray(body?.categories) ? body.categories.filter((c: unknown) => CATEGORIES.has(String(c))) : [];
  if (!WEBHOOK_RE.test(webhookUrl)) return json({ error: '디스코드 웹훅 URL 형식이 아닙니다.' }, 400);
  if (!categories.length) return json({ error: '받을 카테고리를 하나 이상 고르세요.' }, 400);
  await ensureWebhooks(env.DB);
  await env.DB.prepare(
    'INSERT INTO discord_webhooks (webhook_url, categories) VALUES (?, ?) ON CONFLICT(webhook_url) DO UPDATE SET categories = excluded.categories',
  ).bind(webhookUrl, JSON.stringify(categories)).run();
  // 등록 검증용 테스트 임베드 1회 발송 (실패해도 등록은 유지하고 결과만 알린다)
  let testSent = false;
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: '메타스펙',
        embeds: [{
          title: '메타스펙 디스코드 웹훅 등록 확인',
          description: '웹훅 등록이 확인됐습니다. 새 기사 자동 발송은 아직 연결되지 않았습니다.',
          url: 'https://metaspecdaily.com',
          color: 0xff5500,
          footer: { text: 'metaspecdaily.com · 숫자로 분석하는 게임 웹진' },
        }],
      }),
    });
    testSent = res.ok;
  } catch { /* 테스트 발송 실패는 등록 결과와 분리 */ }
  return json({ ok: true, categories, testSent });
};
export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = (await request.json().catch(() => null)) as any;
  const webhookUrl = String(body?.webhookUrl ?? '').trim();
  if (!WEBHOOK_RE.test(webhookUrl)) return json({ error: '디스코드 웹훅 URL 형식이 아닙니다.' }, 400);
  await ensureWebhooks(env.DB);
  const result = await env.DB.prepare('DELETE FROM discord_webhooks WHERE webhook_url = ?').bind(webhookUrl).run();
  return json({ ok: true, removed: result.meta?.changes ?? 0 });
};
