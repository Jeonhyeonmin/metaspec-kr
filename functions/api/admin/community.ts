// 관리자: 서버 체감·디스코드 구독 현황 조회, live-games.json 관리(GitHub 반영)
import { authorize, fail, isResponse, json, readJson, serverError } from './_lib';
import { ensureWebhooks } from '../webhooks';
import { ensureRigBenchmarks } from '../rig-benchmarks';

async function githubPut(env: any, path: string, text: string, message: string) {
  const repo = env.GITHUB_REPO || 'Jeonhyeonmin/metaspec-kr';
  const branch = env.GITHUB_BRANCH || 'main';
  const headers = { authorization: 'Bearer ' + env.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'metaspec-editorial-admin' };
  const cur = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${branch}`, { headers });
  const sha = cur.ok ? (await cur.json()).sha : undefined;
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    method: 'PUT', headers, body: JSON.stringify({ message, content: btoa(bin), branch, sha }),
  });
  if (!res.ok) throw new Error('GitHub 반영 실패: ' + res.status);
}

export async function onRequestGet(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  try {
    const db = context.env.DB;
    await ensureWebhooks(db);
    const subs = await db.prepare('SELECT COUNT(*) AS n FROM discord_webhooks').first<{ n: number }>();
    let pulse: { game_id: string; status: string; n: number }[] = [];
    try {
      await db.prepare(`CREATE TABLE IF NOT EXISTS server_pulse (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`).run();
      pulse = (await db.prepare(`SELECT game_id, status, COUNT(*) AS n FROM server_pulse WHERE created_at >= datetime('now', '-30 minutes') GROUP BY game_id, status`).all()).results;
    } catch { /* 신고 테이블 없으면 빈 현황 */ }
    let rigBenchmarks: unknown[] = [];
    try {
      await ensureRigBenchmarks(db);
      rigBenchmarks = (await db.prepare('SELECT id, post_slug, steam_app_id, gpu, resolution, preset, avg_fps, created_at FROM rig_benchmarks ORDER BY id DESC LIMIT 100').all()).results;
    } catch { /* 제보 테이블 없으면 빈 목록 */ }
    return json({ ok: true, webhookSubscribers: subs?.n ?? 0, pulse, rigBenchmarks });
  } catch (e) { return serverError(e); }
}

export async function onRequestPost(context: any) {
  const auth = await authorize(context, { minRole: 'admin' });
  if (isResponse(auth)) return auth;
  try {
    const body: any = await readJson(context.request);
    if (body?.deleteRigBenchmarkId) {
      await ensureRigBenchmarks(context.env.DB);
      await context.env.DB.prepare('DELETE FROM rig_benchmarks WHERE id = ?').bind(Number(body.deleteRigBenchmarkId)).run();
      return json({ ok: true, deleted: Number(body.deleteRigBenchmarkId) });
    }
    if (!context.env.GITHUB_TOKEN) return fail(503, 'GitHub 연동이 설정되지 않았습니다.');
    if (body?.clash) {
      const c = body.clash;
      if (!c.id || !c.question || !c.sideA?.label || !c.sideB?.label) return fail(400, 'clash에 id, question, sideA, sideB가 필요합니다.');
      await githubPut(context.env, 'src/data/clash.json', JSON.stringify(c, null, 2) + '\n', '관리자: 밸런스 배틀 주제 교체');
      return json({ ok: true, clash: c.id });
    }
    if (body?.clashArchive) {
      if (!Array.isArray(body.clashArchive)) return fail(400, 'clashArchive 배열이 필요합니다.');
      for (const a of body.clashArchive) {
        if (!a?.id || !a?.period || !a?.question || !a?.sideA?.label || !a?.sideB?.label) return fail(400, '각 항목에 id, period, question, sideA, sideB가 필요합니다.');
        for (const side of [a.sideA, a.sideB]) {
          if (typeof side.percent !== 'number' || side.percent < 0 || side.percent > 100) return fail(400, 'percent는 0에서 100 사이 숫자여야 합니다.');
        }
      }
      await githubPut(context.env, 'src/data/clash-archive.json', JSON.stringify(body.clashArchive, null, 2) + '\n', '관리자: 밸런스 배틀 아카이브 갱신');
      return json({ ok: true, count: body.clashArchive.length });
    }
    if (body?.freebies) {
      if (!Array.isArray(body.freebies)) return fail(400, 'freebies 배열이 필요합니다.');
      for (const f of body.freebies) if (!f?.title || !f?.platform || !f?.endsAt || !f?.url) return fail(400, '각 항목에 title, platform, endsAt, url이 필요합니다.');
      await githubPut(context.env, 'src/data/freebies.json', JSON.stringify(body.freebies, null, 2) + '\n', '관리자: 무료 배포 목록 갱신');
      return json({ ok: true, count: body.freebies.length });
    }
    if (!Array.isArray(body?.liveGames) || !body.liveGames.length) return fail(400, 'liveGames 배열이 필요합니다.');
    for (const g of body.liveGames) if (!g?.id || !g?.name) return fail(400, '각 게임에 id와 name이 필요합니다.');
    await githubPut(context.env, 'src/data/live-games.json', JSON.stringify(body.liveGames, null, 2) + '\n', '관리자: 라이브 게임 목록 갱신');
    return json({ ok: true, count: body.liveGames.length });
  } catch (e) { return serverError(e); }
}
