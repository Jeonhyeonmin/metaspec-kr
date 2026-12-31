/* IndexNow 알림 공용 모듈.
   자동 수집 워크플로는 발행 함수를 거치지 않고 main에 직접 커밋하므로,
   사이트맵을 훑어 최근 기사 중 아직 알리지 않은 URL만 골라 알린다.
   알림 기록을 D1에 남겨 같은 URL을 반복해서 보내지 않는다.
   키는 사이트 루트의 공개 키 파일과 같은 값이며 비밀이 아니다.
   INDEXNOW_KEY 환경변수가 있으면 그 값을 우선한다. */

const HOST = "metaspecdaily.com";
const INDEXNOW_PUBLIC_KEY = "915af56833b540cab273b81b6f5b89db";
const SWEEP_WINDOW_MS = 72 * 60 * 60 * 1000;
const SWEEP_MAX_URLS = 20;

export function indexNowKey(env) {
  return String(env?.INDEXNOW_KEY || INDEXNOW_PUBLIC_KEY).trim();
}

export async function ensureIndexNowTable(db) {
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS indexnow_pings (url TEXT PRIMARY KEY, pinged_at TEXT NOT NULL, status INTEGER, source TEXT)",
  ).run();
}

export async function recordIndexNowPings(db, urls, status, source) {
  if (!db || !urls?.length) return;
  try {
    await ensureIndexNowTable(db);
    const now = new Date().toISOString();
    for (const url of urls) {
      await db.prepare(
        "INSERT OR IGNORE INTO indexnow_pings (url, pinged_at, status, source) VALUES (?, ?, ?, ?)",
      ).bind(url, now, status ?? null, source || null).run();
    }
  } catch (err) {
    console.warn(`[indexnow] 알림 기록 실패: ${String(err?.message || err).slice(0, 200)}`);
  }
}

/* 사이트맵 XML에서 기사 URL과 lastmod를 뽑는다. 최근 창 안에 든 것만
   오래된 순서로 돌려준다. */
export function parseSitemapPosts(xml, now = Date.now()) {
  const posts = [];
  const pattern = /<loc>(https:\/\/metaspecdaily\.com\/posts\/[^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g;
  let match;
  while ((match = pattern.exec(String(xml || ""))) !== null) {
    const url = match[1].trim();
    const lastmod = Date.parse(match[2].trim());
    if (!Number.isFinite(lastmod)) continue;
    if (now - lastmod > SWEEP_WINDOW_MS || lastmod - now > 60 * 60 * 1000) continue;
    posts.push({ url, lastmod });
  }
  posts.sort((a, b) => a.lastmod - b.lastmod);
  return posts;
}

async function fetchSitemapPosts() {
  // sitemap.xml은 인덱스라 실제 URL 목록이 든 sitemap-0.xml을 먼저 읽는다.
  for (const path of ["/sitemap-0.xml", "/sitemap.xml"]) {
    try {
      const res = await fetch(`https://${HOST}${path}`, {
        headers: { "user-agent": "metaspec-indexnow-sweep" },
      });
      if (!res.ok) continue;
      const posts = parseSitemapPosts(await res.text());
      if (posts.length) return posts;
    } catch { /* 다음 후보로 넘어간다 */ }
  }
  return [];
}

/* 아직 알리지 않은 최근 기사를 한 번에 알린다. 실패해도 예외를
   던지지 않아 발행과 dispatch를 막지 않는다. */
const COOLDOWN_URL = "__indexnow_cooldown__";
const COOLDOWN_MS = 6 * 60 * 60 * 1000;

export async function sweepIndexNow(env, db) {
  try {
    await ensureIndexNowTable(db);
    /* IndexNow가 429로 막으면 6시간 동안 다시 보내지 않는다.
       dispatch가 자주 불려도 재시도 폭주가 되지 않게 한다. */
    const cooldown = await db.prepare("SELECT pinged_at FROM indexnow_pings WHERE url = ?").bind(COOLDOWN_URL).first();
    if (cooldown && Date.now() - Date.parse(cooldown.pinged_at) < COOLDOWN_MS) {
      return { ok: false, checked: 0, pinged: 0, skipped: "cooldown" };
    }
    const posts = await fetchSitemapPosts();
    if (!posts.length) return { ok: true, checked: 0, pinged: 0 };
    const rows = await db.prepare("SELECT url FROM indexnow_pings").all();
    const done = new Set((rows?.results || []).map((row) => row.url));
    const fresh = posts.filter((post) => !done.has(post.url)).slice(0, SWEEP_MAX_URLS);
    if (!fresh.length) return { ok: true, checked: posts.length, pinged: 0 };
    const urlList = [...fresh.map((post) => post.url), `https://${HOST}/`];
    const key = indexNowKey(env);
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${key}.txt`, urlList }),
    });
    const ok = res.ok || res.status === 202;
    console.log(`[indexnow-sweep] checked=${posts.length} pinged=${ok ? fresh.length : 0} status=${res.status}`);
    if (ok) await recordIndexNowPings(db, fresh.map((post) => post.url), res.status, "sweep");
    if (res.status === 429) {
      await db.prepare(
        "INSERT INTO indexnow_pings (url, pinged_at, status, source) VALUES (?, ?, 429, 'cooldown') ON CONFLICT(url) DO UPDATE SET pinged_at = excluded.pinged_at",
      ).bind(COOLDOWN_URL, new Date().toISOString()).run().catch(() => null);
    }
    return { ok, status: res.status, checked: posts.length, pinged: ok ? fresh.length : 0, urls: fresh.map((post) => post.url) };
  } catch (err) {
    const error = String(err?.message || err).slice(0, 200);
    console.warn(`[indexnow-sweep] 실패: ${error}`);
    return { ok: false, checked: 0, pinged: 0, error };
  }
}
