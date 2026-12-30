// 새 글 배포 시 디스코드 웹훅 구독자에게 속보 임베드를 발송한다.
// 인증: x-broadcast-secret(BROADCAST_SECRET) 헤더
// 또는 관리자 세션+CSRF(관리자 화면 수동 테스트 발송).
import { authorize, isResponse, json, fail, readJson, timingSafeEqual, type AdminEnv } from './_lib';
import { ensureWebhooks } from '../webhooks';
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from './publishing/_social-stop.js';

interface Env extends AdminEnv { DB: D1Database; BROADCAST_SECRET?: string }

async function authorized(context: any): Promise<boolean> {
  const env = context.env as Env;
  const secret = context.request.headers.get('x-broadcast-secret') || '';
  if (env.BROADCAST_SECRET && secret && (await timingSafeEqual(secret, env.BROADCAST_SECRET))) return true;
  const auth = await authorize(context, { minRole: 'admin' });
  return !isResponse(auth);
}

export async function onRequestPost(context: any) {
  if (!SNS_PUBLISHING_ENABLED) return json({ ok: true, stopped: true, status: 'sns_publishing_stopped', reason: SNS_STOPPED_REASON, sent: 0, failed: 0 });
  if (!(await authorized(context))) return fail(401, 'unauthorized', '발송 권한이 없습니다.');
  const env = context.env as Env;
  const body: any = await readJson(context.request);
  const title = String(body?.title ?? '').trim().slice(0, 256);
  const description = String(body?.description ?? '').trim().slice(0, 1000);
  const url = String(body?.url ?? 'https://metaspecdaily.com').trim();
  const category = String(body?.category ?? '전체').trim();
  if (!title || !/^https:\/\/metaspecdaily\.com(\/|$)/.test(url)) return fail(400, 'title과 metaspecdaily.com url이 필요합니다.');
  await ensureWebhooks(env.DB);
  const { results } = await env.DB.prepare('SELECT webhook_url, categories FROM discord_webhooks').all<{ webhook_url: string; categories: string }>();
  const targets = results.filter((r) => {
    try {
      const cats = JSON.parse(r.categories) as string[];
      return cats.includes('전체') || cats.includes(category);
    } catch { return false; }
  });
  const payload = {
    username: '메타스펙',
    embeds: [{
      title,
      description: description || undefined,
      url,
      color: 0xff5500,
      footer: { text: `메타스펙 · ${category}` },
      timestamp: new Date().toISOString(),
    }],
  };
  let sent = 0;
  let failed = 0;
  for (const target of targets) {
    try {
      const res = await fetch(target.webhook_url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      if (res.ok) sent += 1;
      else {
        failed += 1;
        if (res.status === 404) await env.DB.prepare('DELETE FROM discord_webhooks WHERE webhook_url = ?').bind(target.webhook_url).run();
      }
    } catch { failed += 1; }
  }
  return json({ ok: true, subscribers: results.length, targets: targets.length, sent, failed });
}
