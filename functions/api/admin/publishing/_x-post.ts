/* 기사 발행 시 X 자동 게시. 승인·초안 단계 없이 발행과 함께 큐에 넣고
   카드뉴스 PNG(배포 후 /sns/<slug>.png)가 뜨는 대로 게시한다.
   본문은 제목과 기사 링크만 쓴다.

   X OAuth 2.0 사용자 액세스 토큰은 2시간이면 만료된다. offline.access
   스코프로 발급받은 갱신 토큰으로 자동 갱신하며, 갱신할 때마다 새 갱신
   토큰이 함께 발급(회전)되므로 최신 토큰 쌍은 환경변수가 아니라 D1
   x_oauth_token 테이블에 저장한다. Cloudflare 환경변수
   X_REFRESH_TOKEN / X_CLIENT_ID / X_CLIENT_SECRET 은 최초 1회 씨앗값이고,
   이후에는 D1에 저장된 회전 토큰이 우선한다. X_USER_ACCESS_TOKEN 은
   갱신 설정이 없을 때만 쓰는 구 방식 폴백이다. */
export function buildXText(title: string, slug: string): string {
  return `${String(title || '').trim()}\nhttps://metaspecdaily.com/posts/${slug}/`;
}
export function cardNewsUrl(slug: string): string {
  return `https://metaspecdaily.com/sns/${encodeURIComponent(slug)}.png`;
}

export async function ensureXPostTable(db: any) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS x_post_queue (
    article_id INTEGER PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT, external_id TEXT, external_url TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, posted_at TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS x_oauth_token (
    id INTEGER PRIMARY KEY CHECK (id = 1), access_token TEXT, refresh_token TEXT,
    expires_at INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
}

export async function enqueueXPost(db: any, articleId: number, slug: string, title: string) {
  await ensureXPostTable(db);
  await db.prepare("INSERT OR IGNORE INTO x_post_queue(article_id, slug, title) VALUES(?,?,?)")
    .bind(articleId, slug, title).run();
}

function authError(message: string) {
  return Object.assign(new Error(message), { code: 'x_auth' });
}

/** 만료 1분 전부터 미리 갱신한다. force면 만료 여부와 무관하게 갱신한다(401 재시도용). */
export async function getXAccessToken(env: any, db: any, force = false): Promise<string> {
  await ensureXPostTable(db);
  const row = await db.prepare('SELECT access_token, refresh_token, expires_at FROM x_oauth_token WHERE id = 1').first();
  const now = Date.now();
  if (!force && row?.access_token && Number(row.expires_at || 0) > now + 60_000) return row.access_token;

  const refreshToken = row?.refresh_token || env.X_REFRESH_TOKEN;
  const clientId = env.X_CLIENT_ID;
  const clientSecret = env.X_CLIENT_SECRET;
  if (refreshToken && clientId) {
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken });
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
    if (clientSecret) {
      headers.authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
    } else {
      body.set('client_id', clientId);
    }
    const r = await fetch('https://api.x.com/2/oauth2/token', { method: 'POST', headers, body });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j?.access_token) {
      throw authError(`x_token_refresh_failed:${r.status}:${JSON.stringify(j).slice(0, 200)}`);
    }
    const expiresAt = now + Math.max(60, Number(j.expires_in || 7200)) * 1000;
    await db.prepare(`INSERT INTO x_oauth_token(id, access_token, refresh_token, expires_at, updated_at)
      VALUES(1, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET access_token = excluded.access_token,
        refresh_token = excluded.refresh_token, expires_at = excluded.expires_at,
        updated_at = CURRENT_TIMESTAMP`)
      .bind(j.access_token, j.refresh_token || refreshToken, expiresAt).run();
    return j.access_token;
  }

  if (!force && (row?.access_token || env.X_USER_ACCESS_TOKEN)) return row?.access_token || env.X_USER_ACCESS_TOKEN;
  const missing = [
    !refreshToken && 'X_REFRESH_TOKEN',
    !clientId && 'X_CLIENT_ID',
  ].filter(Boolean).join(',');
  throw Object.assign(new Error(`config_missing:${missing || 'X_USER_ACCESS_TOKEN'}`), { code: 'config_missing' });
}

async function postWithToken(token: string, row: any): Promise<{ id: string; url: string }> {
  const card = await fetch(cardNewsUrl(row.slug));
  if (!card.ok) throw Object.assign(new Error(`card_not_ready:${card.status}`), { code: 'card_not_ready' });
  const png = await card.arrayBuffer();
  const form = new FormData();
  form.append('media', new Blob([png], { type: 'image/png' }), `${row.slug}.png`);
  form.append('media_category', 'tweet_image');
  const up = await fetch('https://api.x.com/2/media/upload', {
    method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
  });
  const upJson: any = await up.json().catch(() => ({}));
  const mediaId = upJson?.data?.id || upJson?.media_id_string;
  if (!up.ok || !mediaId) {
    throw Object.assign(
      new Error(`x_media_failed:${up.status}:${JSON.stringify(upJson).slice(0, 300)}`),
      { status: up.status },
    );
  }
  const r = await fetch('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: buildXText(row.title, row.slug), media: { media_ids: [String(mediaId)] } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.data?.id) {
    throw Object.assign(
      new Error(`x_publish_failed:${r.status}:${JSON.stringify(j).slice(0, 300)}`),
      { status: r.status },
    );
  }
  return { id: String(j.data.id), url: `https://x.com/metaspecdaily/status/${j.data.id}` };
}

async function postOne(env: any, db: any, row: any): Promise<{ id: string; url: string }> {
  const token = await getXAccessToken(env, db);
  try {
    return await postWithToken(token, row);
  } catch (e: any) {
    if (e?.status !== 401) throw e;
    const fresh = await getXAccessToken(env, db, true);
    return postWithToken(fresh, row);
  }
}

/** 대기 중인 X 게시를 전부 시도한다. 실패는 큐에 남고 다음 호출(발행·크론·관리자 접속)에서 재시도한다. */
export async function flushXQueue(env: any, db: any) {
  await ensureXPostTable(db);
  const { results } = await db.prepare(
    "SELECT * FROM x_post_queue WHERE status IN ('pending','failed') AND attempts < 20 ORDER BY created_at LIMIT 10",
  ).all();
  const out: any[] = [];
  for (const row of results || []) {
    try {
      const posted = await postOne(env, db, row);
      await db.prepare("UPDATE x_post_queue SET status='posted', external_id=?, external_url=?, posted_at=CURRENT_TIMESTAMP, last_error=NULL WHERE article_id=?")
        .bind(posted.id, posted.url, row.article_id).run();
      out.push({ slug: row.slug, status: 'posted', url: posted.url });
    } catch (e: any) {
      const waiting = e?.code === 'config_missing' || e?.code === 'card_not_ready' || e?.code === 'x_auth';
      await db.prepare("UPDATE x_post_queue SET status=?, attempts=attempts+?, last_error=? WHERE article_id=?")
        .bind(waiting ? 'pending' : 'failed', waiting ? 0 : 1, String(e?.message || e).slice(0, 300), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? 'pending' : 'failed', error: String(e?.message || e) });
    }
  }
  return out;
}
