/* 기사 발행 시 X 자동 게시. 승인·초안 단계 없이 발행과 함께 큐에 넣고
   카드뉴스 PNG(배포 후 /sns/<slug>.png)가 뜨는 대로 게시한다.
   본문은 제목과 기사 링크만 쓴다. 토큰이 없으면 성공으로 위장하지 않고
   큐에 pending으로 남겨 토큰 등록 후 자동 게시되게 한다. */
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
}

export async function enqueueXPost(db: any, articleId: number, slug: string, title: string) {
  await ensureXPostTable(db);
  await db.prepare("INSERT OR IGNORE INTO x_post_queue(article_id, slug, title) VALUES(?,?,?)")
    .bind(articleId, slug, title).run();
}

async function postOne(env: any, row: any): Promise<{ id: string; url: string }> {
  const token = env.X_USER_ACCESS_TOKEN;
  if (!token) throw Object.assign(new Error('config_missing:X_USER_ACCESS_TOKEN'), { code: 'config_missing' });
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
  if (!up.ok || !mediaId) throw new Error(`x_media_failed:${up.status}:${JSON.stringify(upJson).slice(0, 300)}`);
  const r = await fetch('https://api.x.com/2/tweets', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: buildXText(row.title, row.slug), media: { media_ids: [String(mediaId)] } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.data?.id) throw new Error(`x_publish_failed:${r.status}:${JSON.stringify(j).slice(0, 300)}`);
  return { id: String(j.data.id), url: `https://x.com/metaspecdaily/status/${j.data.id}` };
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
      const posted = await postOne(env, row);
      await db.prepare("UPDATE x_post_queue SET status='posted', external_id=?, external_url=?, posted_at=CURRENT_TIMESTAMP, last_error=NULL WHERE article_id=?")
        .bind(posted.id, posted.url, row.article_id).run();
      out.push({ slug: row.slug, status: 'posted', url: posted.url });
    } catch (e: any) {
      const waiting = e?.code === 'config_missing' || e?.code === 'card_not_ready';
      await db.prepare("UPDATE x_post_queue SET status=?, attempts=attempts+?, last_error=? WHERE article_id=?")
        .bind(waiting ? 'pending' : 'failed', waiting ? 0 : 1, String(e?.message || e).slice(0, 300), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? 'pending' : 'failed', error: String(e?.message || e) });
    }
  }
  return out;
}
