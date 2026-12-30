/* 기사 발행 시 X 자동 게시. 승인·초안 단계 없이 발행과 함께 큐에 넣고,
   GitHub Actions가 만든 모션 영상(/sns-video/<slug>.mp4, BGM·효과음·음성)이
   배포되는 대로 게시한다. 영상이 3시간 넘게 안 나오면 카드뉴스 이미지로
   폴백해 큐가 영원히 막히지 않게 한다.
   문안은 알고리즘 방식: 첫 줄 숫자·문제 후킹, 선택지 CTA, 저장 이유,
   해시태그 1~2개. 기사 링크는 본문이 아닌 셀프 댓글에 넣고, 게시물과
   댓글 모두 하트를 단다. Alt 텍스트도 함께 등록한다.

   X OAuth 2.0 사용자 액세스 토큰은 2시간이면 만료된다. offline.access
   스코프로 발급받은 갱신 토큰으로 자동 갱신하며, 갱신할 때마다 새 갱신
   토큰이 함께 발급(회전)되므로 최신 토큰 쌍은 환경변수가 아니라 D1
   x_oauth_token 테이블에 저장한다. Cloudflare 환경변수
   X_REFRESH_TOKEN / X_CLIENT_ID / X_CLIENT_SECRET 은 최초 1회 씨앗값이고,
   이후에는 D1에 저장된 회전 토큰이 우선한다. X_USER_ACCESS_TOKEN 은
   갱신 설정이 없을 때만 쓰는 구 방식 폴백이다.
   미디어 업로드·Alt에는 media.write, 하트에는 like.write 스코프가 필요하다. */
/* X 가중 길이: 한글·CJK·이모지는 2, URL은 23으로 센다. 단순 글자수로
   자르면 한글 문안이 280을 훌쩍 넘어 Buffer·X가 거절한다. */
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from "./_social-stop.js";
export function xWeightedLength(text: string): number {
  let n = 0;
  for (const ch of String(text || '').replace(/https?:\/\/\S+/g, 'x'.repeat(23))) {
    const cp = ch.codePointAt(0) || 0;
    n += (cp >= 0x1100 && (cp <= 0x11ff || cp >= 0x2e80)) ? 2 : 1;
  }
  return n;
}
export function truncateXText(text: string, limit = 280): string {
  const s = String(text || '');
  if (xWeightedLength(s) <= limit) return s;
  let out = '';
  for (const ch of s) {
    if (xWeightedLength(out + ch) > limit - 1) break;
    out += ch;
  }
  return out.trimEnd() + '…';
}
export function buildXText(title: string, summary = '', tags: string[] = []): string {
  const hook = String(title || '').trim();
  const line = String(summary || '').split(/(?<=[.。])\s/)[0]?.trim() || '';
  const hashtags = (Array.isArray(tags) ? tags : []).slice(0, 2)
    .map((t) => `#${String(t).replace(/[\s#]/g, '')}`).filter((t) => t.length > 1).join(' ');
  const tail = [
    '여러분은 어떻게 보세요? A. 진짜 변화다 / B. 일시적인 흐름이다, 이유와 함께 답글로 남겨 주세요.',
    hashtags,
  ].filter(Boolean).join('\n\n');
  const budget = 280 - xWeightedLength(hook) - xWeightedLength(tail) - 4;
  const summaryLine = line && line !== hook && budget > 10 ? truncateXText(line, budget) : '';
  return truncateXText([hook, summaryLine, tail].filter(Boolean).join('\n\n'), 280);
}
export function buildAltText(title: string, summary = ''): string {
  return `메타스펙 모션 영상. ${String(title || '').trim()} ${String(summary || '').trim()}`.trim().slice(0, 1000);
}
export function cardNewsUrl(slug: string): string {
  return `https://metaspecdaily.com/sns/${encodeURIComponent(slug)}.png`;
}
export function xVideoUrl(slug: string): string {
  return `https://metaspecdaily.com/sns-video/${encodeURIComponent(slug)}.mp4`;
}
export function articleUrl(slug: string): string {
  return `https://metaspecdaily.com/posts/${slug}/?v=2`;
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
  const { results } = await db.prepare('PRAGMA table_info(x_post_queue)').all();
  const cols = new Set((results || []).map((r: any) => r.name));
  for (const [name, type] of [['summary', 'TEXT'], ['tags_json', 'TEXT'], ['reply_id', 'TEXT'], ['liked', 'INTEGER NOT NULL DEFAULT 0'], ['media_kind', 'TEXT'], ['media_id', 'TEXT']]) {
    if (!cols.has(name)) await db.prepare(`ALTER TABLE x_post_queue ADD COLUMN ${name} ${type}`).run();
  }
}

export async function enqueueXPost(db: any, articleId: number, slug: string, title: string, summary = '', tags: string[] = []) {
  await ensureXPostTable(db);
  await db.prepare(`INSERT INTO x_post_queue(article_id, slug, title, summary, tags_json) VALUES(?,?,?,?,?)
    ON CONFLICT(article_id) DO UPDATE SET slug = excluded.slug, title = excluded.title, summary = COALESCE(excluded.summary, x_post_queue.summary),
      tags_json = COALESCE(excluded.tags_json, x_post_queue.tags_json)`)
    .bind(articleId, slug, title, summary || null, tags?.length ? JSON.stringify(tags) : null).run();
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

  const clean = (v:any)=>String(v||'').trim().replace(/^["']|["']$/g,'');
  const seed = clean(env.X_REFRESH_TOKEN);
  const refreshToken = clean(row?.refresh_token) || seed;
  const clientId = clean(env.X_CLIENT_ID || env.X_OAUTH_CLIENT_ID);
  const clientSecret = clean(env.X_CLIENT_SECRET || env.X_OAUTH_CLIENT_SECRET);
  if (refreshToken && clientId) {
    // 앱이 기밀 클라이언트(웹 앱)라 갱신 요청에 Basic 클라이언트 인증이
    // 필수다. 시크릿이 없으면 공개 클라이언트 방식으로는 unauthorized_client
    // "Missing valid authorization header"만 돌아오므로, 시도하지 말고
    // 어떤 환경변수가 비었는지 그대로 드러낸다.
    if (!clientSecret) {
      if (!force && clean(env.X_USER_ACCESS_TOKEN)) return clean(env.X_USER_ACCESS_TOKEN);
      throw Object.assign(new Error('config_missing:X_CLIENT_SECRET'), { code: 'config_missing' });
    }
    // RFC 6749: Basic 인증 값은 id·secret을 각각 form-urlencode한 뒤 잇는다.
    const basic = `Basic ${btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`)}`;
    const attempt = async (token: string) => {
      const r = await fetch('https://api.x.com/2/oauth2/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token }),
      });
      return { r, j: await r.json().catch(() => ({})) as any };
    };
    // 환경변수 씨앗값이 D1 회전 토큰과 다르면 재발급된 값이므로 먼저 쓴다.
    const order = seed && seed !== refreshToken ? [seed, refreshToken] : [refreshToken];
    let r: any; let j: any;
    for (const token of order) {
      ({ r, j } = await attempt(token));
      if (r.ok && j?.access_token) break;
    }
    if (!r.ok || !j?.access_token) {
      throw authError(`x_token_refresh_failed:${r.status}:${JSON.stringify(j).slice(0, 200)}:reauth_required`);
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

async function xFetch(token: string, url: string, init: any = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  const j: any = await r.json().catch(() => ({}));
  return { r, j };
}
function xError(step: string, status: number, j: any) {
  const detail = JSON.stringify(j).slice(0, 160);
  /* 미디어 업로드 403은 토큰에 media.write 스코프가 없을 때 나는 대표
     오류다. 스코프는 발급 시점에 고정돼 앱 설정만 바꿔서는 기존 토큰에
     붙지 않으므로, media.write·like.write를 포함해 재인증해야 한다.
     원본 응답을 그대로 앞에 두고 원인·조치를 뒤에 붙여 관리자 화면에서
     바로 읽히게 한다. */
  const hint = status === 403 && step.startsWith('x_media')
    ? ':media.write 스코프 없음으로 보임. X 앱 권한에 media.write와 like.write를 포함해 토큰 재발급 필요:reauth_required'
    : '';
  return Object.assign(new Error(`${step}:${status}:${detail}${hint}`), { status });
}

/** 영상은 청크 업로드(initialize→append→finalize→STATUS), 이미지는 단발 업로드. */
async function uploadMedia(token: string, bytes: ArrayBuffer, kind: 'video' | 'image', slug: string, saveMediaId?: (id: string) => Promise<void>): Promise<string> {
  if (kind === 'image') {
    const form = new FormData();
    form.append('media', new Blob([bytes], { type: 'image/png' }), `${slug}.png`);
    form.append('media_category', 'tweet_image');
    const { r, j } = await xFetch(token, 'https://api.x.com/2/media/upload', { method: 'POST', body: form });
    const id = j?.data?.id || j?.media_id_string;
    if (!r.ok || !id) throw xError('x_media_failed', r.status, j);
    return String(id);
  }
  const init = await xFetch(token, 'https://api.x.com/2/media/upload/initialize', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ media_type: 'video/mp4', total_bytes: bytes.byteLength, media_category: 'tweet_video' }),
  });
  const mediaId = init.j?.data?.id || init.j?.media_id_string;
  if (!init.r.ok || !mediaId) throw xError('x_media_init_failed', init.r.status, init.j);
  const CHUNK = 4 * 1024 * 1024;
  for (let i = 0, seg = 0; i < bytes.byteLength; i += CHUNK, seg++) {
    const form = new FormData();
    form.append('segment_index', String(seg));
    form.append('media', new Blob([bytes.slice(i, i + CHUNK)], { type: 'video/mp4' }), `${slug}.mp4`);
    const { r, j } = await xFetch(token, `https://api.x.com/2/media/upload/${mediaId}/append`, { method: 'POST', body: form });
    if (!r.ok) throw xError('x_media_append_failed', r.status, j);
  }
  const fin = await xFetch(token, `https://api.x.com/2/media/upload/${mediaId}/finalize`, { method: 'POST' });
  if (!fin.r.ok) throw xError('x_media_finalize_failed', fin.r.status, fin.j);
  const info = fin.j?.data?.processing_info || fin.j?.processing_info;
  if (info?.state === 'failed') throw xError('x_media_processing_failed', 422, fin.j);
  /* 영상 처리는 수십 초 걸릴 수 있다. STATUS를 한 실행에서 최대 30번
     폴링하면 백필·인스타그램 호출과 합쳐 Worker 서브리퀘스트 한도(무료
     50회)를 넘긴다. media_id를 큐에 저장하고 다음 실행에서 상태 1회
     확인 후 게시를 이어간다. 청크는 4MB라 현재 영상(약 3MB)은 append
     1회다. 단계별 호출: 영상받기1+init1+append1+finalize1=4회. */
  if (info && info.state !== 'succeeded') {
    if (saveMediaId) await saveMediaId(String(mediaId));
    throw Object.assign(new Error(`x_media_processing:${info.state}:다음 실행에서 이어서 게시`), { code: 'media_processing' });
  }
  return String(mediaId);
}

async function setAltText(token: string, mediaId: string, alt: string) {
  const { r, j } = await xFetch(token, 'https://api.x.com/2/media/metadata', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: mediaId, metadata: { alt_text: { text: alt } } }),
  });
  if (!r.ok) throw xError('x_alt_failed', r.status, j);
}

async function createTweet(token: string, body: any): Promise<string> {
  const { r, j } = await xFetch(token, 'https://api.x.com/2/tweets', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!r.ok || !j?.data?.id) throw xError('x_publish_failed', r.status, j);
  return String(j.data.id);
}

/** 하트는 실패해도 게시를 되돌리지 않는다(like.write 스코프가 없으면 여기서만 실패). */
async function likeTweet(token: string, tweetId: string): Promise<boolean> {
  try {
    const me = await xFetch(token, 'https://api.x.com/2/users/me');
    const uid = me.j?.data?.id;
    if (!me.r.ok || !uid) return false;
    const { r } = await xFetch(token, `https://api.x.com/2/users/${uid}/likes`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tweet_id: tweetId }),
    });
    return r.ok;
  } catch { return false; }
}

async function postWithToken(token: string, row: any, db?: any) {
  let tags: string[] = [];
  try { tags = JSON.parse(row.tags_json || '[]'); } catch { tags = []; }
  const ageMs = Date.now() - new Date(`${String(row.created_at || '').replace(' ', 'T')}Z`).getTime();
  const video = await fetch(xVideoUrl(row.slug));
  let kind: 'video' | 'image' = 'video';
  let bytes: ArrayBuffer;
  if (video.ok) {
    bytes = await video.arrayBuffer();
  } else if (ageMs > 3 * 3600 * 1000) { // 영상 생성이 막혀도 3시간 뒤엔 카드뉴스로 게시한다
    const card = await fetch(cardNewsUrl(row.slug));
    if (!card.ok) throw Object.assign(new Error(`card_not_ready:${card.status}`), { code: 'card_not_ready' });
    kind = 'image'; bytes = await card.arrayBuffer();
  } else {
    throw Object.assign(new Error(`video_not_ready:${video.status}`), { code: 'video_not_ready' });
  }
  let mediaId = row.media_id ? String(row.media_id) : '';
  if (mediaId) {
    // 지난 실행에서 업로드까지 끝난 영상. 상태 1회만 확인한다.
    const st = await xFetch(token, `https://api.x.com/2/media/upload?command=STATUS&media_id=${mediaId}`);
    const info = st.j?.data?.processing_info || st.j?.processing_info;
    if (st.r.ok && info && info.state !== 'succeeded' && info.state !== 'failed') {
      throw Object.assign(new Error(`x_media_processing:${info.state}:다음 실행에서 이어서 게시`), { code: 'media_processing' });
    }
    if (!st.r.ok || info?.state === 'failed') mediaId = ''; // 만료·실패면 다시 업로드
  }
  if (!mediaId) {
    mediaId = await uploadMedia(token, bytes, kind, row.slug, db ? async (id: string) => {
      await db.prepare('UPDATE x_post_queue SET media_id=? WHERE article_id=?').bind(id, row.article_id).run();
    } : undefined);
  }
  await setAltText(token, mediaId, buildAltText(row.title, row.summary || '')).catch((e) => {
    if (e?.status === 401) throw e; // Alt 실패만으로 게시를 막지 않는다
  });
  const id = await createTweet(token, {
    text: buildXText(row.title, row.summary || '', tags),
    media: { media_ids: [mediaId] },
  });
  const likedMain = await likeTweet(token, id);
  let replyId: string | null = null; let likedReply = false;
  try {
    replyId = await createTweet(token, {
      text: `전체 분석은 여기서 확인하세요 👇\n${articleUrl(row.slug)}`,
      reply: { in_reply_to_tweet_id: id },
    });
    likedReply = await likeTweet(token, replyId);
  } catch { /* 셀프 댓글 실패는 게시 자체를 실패로 만들지 않는다 */ }
  return {
    id, url: `https://x.com/metaspecdaily/status/${id}`,
    replyId, liked: likedMain && (replyId ? likedReply : true), mediaKind: kind,
  };
}

async function postOne(env: any, db: any, row: any) {
  const token = await getXAccessToken(env, db);
  try {
    return await postWithToken(token, row, db);
  } catch (e: any) {
    if (e?.status !== 401) throw e;
    const fresh = await getXAccessToken(env, db, true);
    return postWithToken(fresh, row, db);
  }
}

/** 대기 중인 X 게시를 전부 시도한다. 실패는 큐에 남고 다음 호출(발행·크론·관리자 접속)에서 재시도한다. */
export async function flushXQueue(env: any, db: any, limit = 1) {
  if (!SNS_PUBLISHING_ENABLED) return [{ status: 'disabled', stopped: true, error: SNS_STOPPED_REASON }];
  await ensureXPostTable(db);
  /* Worker 서브리퀘스트 한도 때문에 한 실행에 기사 1건만 처리한다.
     나머지는 큐에 남아 다음 관리자 접속·크론 실행에서 이어진다. */
  const { results } = await db.prepare(
    "SELECT * FROM x_post_queue WHERE status IN ('pending','failed') AND attempts < 20 ORDER BY created_at LIMIT ?",
  ).bind(Math.max(1, Math.min(10, limit))).all();
  const out: any[] = [];
  for (const row of results || []) {
    try {
      const posted = await postOne(env, db, row);
      await db.prepare(`UPDATE x_post_queue SET status='posted', external_id=?, external_url=?,
        reply_id=?, liked=?, media_kind=?, posted_at=CURRENT_TIMESTAMP, last_error=NULL WHERE article_id=?`)
        .bind(posted.id, posted.url, posted.replyId, posted.liked ? 1 : 0, posted.mediaKind, row.article_id).run();
      out.push({ slug: row.slug, status: 'posted', url: posted.url, mediaKind: posted.mediaKind, liked: posted.liked });
    } catch (e: any) {
      const waiting = ['config_missing', 'card_not_ready', 'video_not_ready', 'x_auth', 'media_processing'].includes(e?.code);
      await db.prepare("UPDATE x_post_queue SET status=?, attempts=attempts+?, last_error=? WHERE article_id=?")
        .bind(waiting ? 'pending' : 'failed', waiting ? 0 : 1, String(e?.message || e).slice(0, 300), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? 'pending' : 'failed', error: String(e?.message || e) });
    }
  }
  return out;
}
