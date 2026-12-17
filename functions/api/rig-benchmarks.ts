import { sameOrigin, forbidden } from './_origin';
// 독자 실측 프레임 제보판: D1 rig_benchmarks, 가상 데이터 없이 실제 제보만 집계
interface Env { DB: D1Database }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const RESOLUTIONS = ['FHD', 'QHD', '4K'];
const PRESETS = ['낮음', '보통', '높음', '울트라'];

export async function ensureRigBenchmarks(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS rig_benchmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_slug TEXT NOT NULL,
    steam_app_id INTEGER,
    gpu TEXT NOT NULL,
    resolution TEXT NOT NULL CHECK (resolution IN ('FHD','QHD','4K')),
    preset TEXT NOT NULL CHECK (preset IN ('낮음','보통','높음','울트라')),
    avg_fps INTEGER NOT NULL CHECK (avg_fps BETWEEN 10 AND 600),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_rig_benchmarks_slug ON rig_benchmarks(post_slug, gpu, resolution)`).run();
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function list(db: D1Database, slug: string) {
  const { results } = await db.prepare(
    'SELECT id, gpu, resolution, preset, avg_fps, created_at FROM rig_benchmarks WHERE post_slug = ? ORDER BY id DESC LIMIT 100',
  ).bind(slug).all<any>();
  const groups = new Map<string, number[]>();
  for (const r of results) {
    const key = `${r.gpu}|${r.resolution}`;
    groups.set(key, [...(groups.get(key) ?? []), r.avg_fps]);
  }
  const medians = [...groups.entries()]
    .filter(([, v]) => v.length >= 2)
    .map(([key, v]) => { const [gpu, resolution] = key.split('|'); return { gpu, resolution, median: median(v), n: v.length }; })
    .sort((a, b) => b.n - a.n);
  return { items: results, medians, count: results.length };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const slug = (new URL(request.url).searchParams.get('slug') ?? '').slice(0, 160);
  if (!slug) return json({ error: 'slug required' }, 400);
  if (!env.DB) return json({ items: [], medians: [], count: 0, fallback: true });
  await ensureRigBenchmarks(env.DB);
  return json(await list(env.DB, slug));
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return forbidden();
  const body = await request.json().catch(() => null) as any;
  const slug = String(body?.slug ?? '').trim().slice(0, 160);
  const gpu = String(body?.gpu ?? '').trim().slice(0, 60);
  const resolution = String(body?.resolution ?? '');
  const preset = String(body?.preset ?? '');
  const avgFps = Number(body?.avgFps);
  const steamAppId = Number(body?.steamAppId) > 0 ? Number(body.steamAppId) : null;
  if (!slug || gpu.length < 2 || !RESOLUTIONS.includes(resolution) || !PRESETS.includes(preset)
    || !Number.isInteger(avgFps) || avgFps < 10 || avgFps > 600) {
    return json({ error: 'GPU, 해상도, 프리셋, 평균 FPS(10에서 600 사이 정수)를 확인해 주세요.' }, 400);
  }
  if (!env.DB) return json({ error: '제보 저장소가 아직 연결되지 않았습니다.' }, 503);
  await ensureRigBenchmarks(env.DB);
  await env.DB.prepare('INSERT INTO rig_benchmarks (post_slug, steam_app_id, gpu, resolution, preset, avg_fps) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(slug, steamAppId, gpu, resolution, preset, avgFps).run();
  return json({ ok: true, ...(await list(env.DB, slug)) });
};
