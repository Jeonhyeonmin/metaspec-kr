/* 기사 발행 시 인스타그램(@metaspec.daily) 캐러셀 자동 게시. 이미지 카드 뒤 마지막 장에 모션 영상을 넣는다.
   X 자동 게시와 같은 구조: 발행과 함께 큐에 넣고, 카드 이미지가 배포 후
   /sns/instagram/<slug>/<n>.png 로 뜨는 대로 게시한다. 실패하면 큐에 남아
   크론·관리자 접속 때 재시도한다.

   필요한 Cloudflare Pages 환경변수:
   - INSTAGRAM_ACCESS_TOKEN: Unified login(Business Integration System User) 토큰
     (instagram_business_basic, instagram_business_content_publish 권한)
     이 토큰은 graph.facebook.com으로 호출해야 한다. graph.instagram.com으로
     보내면 code 190 'Cannot parse access token'이 난다.
   - INSTAGRAM_USER_ID: 인스타그램 사용자 ID (없으면 metaspec.daily 기본값)
   - INSTAGRAM_GRAPH_HOST / INSTAGRAM_GRAPH_VERSION: 선택
   토큰이 없으면 config_missing으로 대기만 하고 게시한 것처럼 처리하지 않는다.
   Instagram Login 장기 토큰(INSTAGRAM_GRAPH_HOST=graph.instagram.com)일 때만
   60일 만료 갱신을 시도하고 회전 토큰을 D1에 저장한다. Unified login 토큰은
   그 갱신 엔드포인트를 쓰지 않는다.

   하트(좋아요)는 Instagram Graph API에 엔드포인트가 없어 서버에서 누를 수
   없다. 게시 후 like_status='unsupported_api'로 남겨 수동 확인 대상으로 표시한다. */

import { INSTAGRAM_PUBLISHING_ENABLED } from "./_social-stop.js";
export const INSTAGRAM_USERNAME = 'metaspec.daily';
const DEFAULT_USER_ID = '17841447057684785'; // metaspec.daily 공식 계정 내부 ID

export function instagramSlideUrl(slug: string, index: number): string {
  return `https://metaspecdaily.com/sns/instagram/${encodeURIComponent(slug)}/${index}.png`;
}
export function instagramVideoUrl(slug: string): string {
  return `https://metaspecdaily.com/sns-video/${encodeURIComponent(slug)}.mp4`;
}
export function instagramReelsUrl(slug: string): string {
  return `https://metaspecdaily.com/sns-video/${encodeURIComponent(slug)}-reels.mp4`;
}

/** 본문에서 서로 다른 배경 이미지 수 (src/lib/instagram-carousel.js와 같은 규칙). */
export function distinctImageCount(body = '', coverImage: string | null = null): number {
  const urls: string[] = [];
  const re = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)|<img[^>]+src=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(body || '')))) urls.push(m[1] || m[2]);
  if (coverImage) urls.unshift(coverImage);
  const seen = new Set<string>();
  for (const raw of urls) {
    const url = String(raw || '').trim();
    if (!/^https?:\/\//.test(url)) continue;
    seen.add(url.split('?')[0].replace(/\.\d+x\d+\./, '.'));
    if (seen.size >= 5) break;
  }
  return seen.size;
}

function hashtags(article: any): string[] {
  let tags: string[] = [];
  try { tags = JSON.parse(article?.tags_json || '[]'); } catch { tags = []; }
  if (!Array.isArray(tags)) tags = [];
  const clean = tags.map((t) => '#' + String(t).replace(/[\s#]/g, '')).filter((t) => t.length > 1);
  const base = ['#게임소식', '#메타스펙'];
  return [...new Set([...clean, ...base])].slice(0, 5);
}

/** 알고리즘 방식 캡션: 첫 줄 훅, 짧은 줄, 정보·출처, 질문·저장·공유, 해시태그 5개. */
export function buildInstagramCaption(article: any, slug: string): string {
  const title = String(article?.title || '').trim();
  const summary = String(article?.summary || article?.subtitle || '').trim();
  const game = String(article?.game_title || article?.gameTitle || '').trim();
  const lines = [title, ''];
  if (summary) {
    for (const part of summary.split(/(?<=[.。!?])\s+/).filter(Boolean).slice(0, 3)) lines.push(part.trim());
    lines.push('');
  }
  lines.push('옆으로 넘기면서 핵심만 확인하세요. 마지막 장에 영상도 있습니다 👉', '');
  if (game) lines.push(`🎮 ${game}`);
  lines.push('📰 메타스펙', `🔗 metaspecdaily.com/posts/${slug}/`, '');
  lines.push('여러분은 어떻게 생각하세요? 댓글로 알려주세요.');
  lines.push('나중에 다시 보려면 저장, 함께 얘기할 친구에게 공유해 주세요.', '');
  lines.push(hashtags(article).join(' '));
  return lines.join('\n').slice(0, 2200);
}

export function instagramWaitReason(error: any): string {
  const e = String(error || '');
  if (!e) return '';
  if (e.startsWith('config_missing')) return '토큰 없음(INSTAGRAM_ACCESS_TOKEN 미설정)';
  if (e.includes('2207051') || e.includes('Application request limit')) return '인스타그램 스팸 의심·요청 한도 차단(쿨다운 뒤 자동 재시도)';
  if (e.includes('reauth_required') || e.includes('instagram_api_failed:401') || e.includes('Cannot parse')) return '토큰 거부(재발급·교체 필요)';
  if (e.startsWith('card_not_ready')) return '슬라이드 5장 대기(' + e + ')';
  if (e.startsWith('video_not_ready')) return '마지막 영상 대기(' + e + ')';
  if (e.startsWith('reels_not_ready')) return '릴스 영상 대기(' + e + ')';
  if (e.includes('container_timeout') || e.startsWith('container_processing')) return '인스타그램 미디어 처리 대기(다음 실행에서 이어서 게시)';
  if (e.startsWith('posting_in_progress')) return '게시 시도 중(중단되면 다음 실행에서 재시도)';
  return e.slice(0, 160);
}

export async function ensureInstagramPostTable(db: any) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS instagram_post_queue (
    article_id INTEGER PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL,
    caption TEXT NOT NULL, slide_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT, external_id TEXT, external_url TEXT,
    like_status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, posted_at TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS instagram_oauth_token (
    id INTEGER PRIMARY KEY CHECK (id = 1), access_token TEXT,
    expires_at INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  const tokCols = new Set(((await db.prepare('PRAGMA table_info(instagram_oauth_token)').all()).results || []).map((r: any) => r.name));
  if (!tokCols.has('seed_hash')) await db.prepare('ALTER TABLE instagram_oauth_token ADD COLUMN seed_hash TEXT').run();
  const { results } = await db.prepare('PRAGMA table_info(instagram_post_queue)').all();
  const cols = new Set((results || []).map((r: any) => r.name));
  for (const [name, type] of [['media_kind', 'TEXT'], ['reels_status', "TEXT NOT NULL DEFAULT 'pending'"], ['reels_id', 'TEXT'], ['reels_url', 'TEXT'], ['reels_error', 'TEXT'], ['ig_children', 'TEXT'], ['ig_container_id', 'TEXT'], ['reels_container_id', 'TEXT'], ['next_attempt_at', 'TEXT'], ['reels_next_attempt_at', 'TEXT']]) {
    if (!cols.has(name)) await db.prepare(`ALTER TABLE instagram_post_queue ADD COLUMN ${name} ${type}`).run();
  }
}

export async function enqueueInstagramPost(db: any, article: any, slug: string) {
  if (!INSTAGRAM_PUBLISHING_ENABLED) return false;
  await ensureInstagramPostTable(db);
  let metadata: any = {};
  try { metadata = JSON.parse(article?.metadata_json || '{}'); } catch { metadata = {}; }
  const bodyImages = distinctImageCount(article?.body_markdown || '', article?.cover_image || null);
  // 스팀 앱 ID가 있으면 빌드 때 공식 스크린샷으로 배경 5장을 채운다.
  const slideCount = Math.min(5, Math.max(bodyImages, metadata.appId || metadata.steamAppId ? 5 : 0));
  await db.prepare(
    'INSERT INTO instagram_post_queue(article_id, slug, title, caption, slide_count) VALUES(?,?,?,?,?) ON CONFLICT(article_id) DO UPDATE SET slug=excluded.slug, title=excluded.title, caption=excluded.caption, slide_count=excluded.slide_count',
  ).bind(article.id, slug, article.title, buildInstagramCaption(article, slug), slideCount).run();
}

function graphHost(env: any): string {
  return String(env.INSTAGRAM_GRAPH_HOST || 'graph.facebook.com').trim();
}
function graphBase(env: any): string {
  const host = graphHost(env);
  const version = env.INSTAGRAM_GRAPH_VERSION || 'v24.0';
  return `https://${host}/${version}`;
}

/** 장기 토큰 갱신. 실패하면 기존 토큰을 그대로 쓴다. */
export async function getInstagramToken(env: any, db: any): Promise<string> {
  await ensureInstagramPostTable(db);
  const row = await db.prepare('SELECT access_token, expires_at, seed_hash FROM instagram_oauth_token WHERE id = 1').first();
  const clean = (v:any)=>String(v||'').trim().replace(/^["']|["']$/g,'').replace(/\s+/g,'');
  const seed = clean(env.INSTAGRAM_ACCESS_TOKEN);
  /* 환경변수 씨앗이 바뀌면(토큰 재발급·교체) D1에 남은 옛 토큰이 새 값을
     가리지 않게 씨앗을 우선한다. 씨앗 해시로 교체 여부를 판정하며
     해시는 토큰 값 자체가 아니다. */
  const seedHash = seed ? await sha256Hex(seed) : '';
  const seedChanged = !!seed && seedHash !== String(row?.seed_hash || '');
  let token = seedChanged ? seed : (clean(row?.access_token) || seed);
  if (!token) {
    throw Object.assign(new Error('config_missing:INSTAGRAM_ACCESS_TOKEN'), { code: 'config_missing' });
  }
  const expiresAt = Number(row?.expires_at || 0);
  // Instagram Login 장기 토큰일 때만 갱신한다. Unified login 토큰은 대상이 아니다.
  const canRefresh = graphHost(env) === 'graph.instagram.com';
  if (canRefresh && (!expiresAt || expiresAt < Date.now() + 7 * 24 * 3600 * 1000)) {
    try {
      const r = await fetch(
        `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
      );
      const j: any = await r.json().catch(() => ({}));
      if (r.ok && j?.access_token) {
        const nextExpiry = Date.now() + Math.max(3600, Number(j.expires_in || 5184000)) * 1000;
        await db.prepare(`INSERT INTO instagram_oauth_token(id, access_token, expires_at, updated_at)
          VALUES(1, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(id) DO UPDATE SET access_token = excluded.access_token,
            expires_at = excluded.expires_at, updated_at = CURRENT_TIMESTAMP`)
          .bind(j.access_token, nextExpiry).run();
        if (seedHash) await db.prepare('UPDATE instagram_oauth_token SET seed_hash=? WHERE id=1').bind(seedHash).run();
        return j.access_token;
      }
      else if (row?.access_token && clean(env.INSTAGRAM_ACCESS_TOKEN) && clean(env.INSTAGRAM_ACCESS_TOKEN) !== token) {
        token = clean(env.INSTAGRAM_ACCESS_TOKEN);
      }
    } catch { /* 갱신 실패 시 기존 토큰으로 게시를 시도한다 */ }
  }
  if (seedChanged && token === seed) {
    await db.prepare(`INSERT INTO instagram_oauth_token(id, access_token, expires_at, seed_hash, updated_at)
      VALUES(1, ?, 0, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET access_token=excluded.access_token, expires_at=0,
        seed_hash=excluded.seed_hash, updated_at=CURRENT_TIMESTAMP`).bind(seed, seedHash).run();
  }
  return token;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function graphPost(env: any, token: string, path: string, params: Record<string, string>) {
  const r = await fetch(`${graphBase(env)}/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, access_token: token }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.id) {
    const raw = JSON.stringify(j);
    /* code 190 'Cannot parse access token'은 토큰 종류와 호출 호스트가
       안 맞을 때 난다. Unified login 토큰은 graph.facebook.com,
       Instagram Login 토큰은 graph.instagram.com으로 보내야 한다.
       값은 노출하지 않고 원인과 조치만 붙인다. */
    const hint = /cannot parse access token/i.test(raw)
      ? ':토큰 종류와 호출 호스트 불일치(code 190). Unified login 토큰이면 graph.facebook.com, Instagram Login 토큰이면 INSTAGRAM_GRAPH_HOST=graph.instagram.com 확인. 그래도 같으면 Meta 개발자 콘솔에서 metaspec.daily용 토큰 재발급해 Cloudflare Production INSTAGRAM_ACCESS_TOKEN 교체 후 재배포 필요:reauth_required'
      : (r.status === 401 ? ':토큰 만료·무효 가능. Meta 개발자 콘솔에서 metaspec.daily용 토큰 재발급해 INSTAGRAM_ACCESS_TOKEN 교체 후 재배포 필요:reauth_required' : '');
    throw Object.assign(
      new Error(`instagram_api_failed:${r.status}:${raw.slice(0, 180)}${hint}`),
      { status: r.status, code: /2207051|Application request limit|"code"\s*:\s*4\b/.test(raw) ? 'instagram_rate_limit' : (r.status === 401 || r.status === 403 ? 'instagram_auth' : 'instagram_api') },
    );
  }
  return String(j.id);
}

async function containerStatus(env: any, token: string, containerId: string): Promise<string> {
  const r = await fetch(`${graphBase(env)}/${containerId}?fields=status_code`, { headers: { authorization: `Bearer ${token}` } });
  const j: any = await r.json().catch(() => ({}));
  return String(j?.status_code || '');
}

/* 컨테이너 처리를 한 실행에서 오래 기다리면 관리자 요청 90초 제한에 걸려
   실행이 끊기고 last_error조차 안 남아 pending으로 고착된다. 짧게만 확인하고
   안 끝났으면 컨테이너 id를 큐에 남긴 채 다음 실행에서 이어간다. */
async function waitFinished(env: any, token: string, containerId: string) {
  for (let i = 0; i < 4; i++) {
    const status = await containerStatus(env, token, containerId);
    if (status === 'FINISHED') return;
    if (status === 'ERROR' || status === 'EXPIRED') {
      throw Object.assign(new Error(`instagram_container_${status.toLowerCase()}`), { code: 'instagram_api' });
    }
    if (i < 3) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw Object.assign(new Error('container_processing'), { code: 'container_processing' });
}

async function postOne(env: any, db: any, row: any): Promise<{ id: string; url: string }> {
  const token = await getInstagramToken(env, db);
  const expectedSlides = Math.min(5, Math.max(0, Number(row.slide_count || 0)));
  const ageMs = Date.now() - new Date(`${String(row.created_at || '').replace(' ', 'T')}Z`).getTime();
  /* 큐의 slide_count는 등록 시점 추정치라 실제 생성 장수와 어긋날 수 있다.
     백필은 기사 페이지의 모든 이미지를 세어 과대평가하고, 빌드는 본문의
     서로 다른 이미지 수만큼만 슬라이드를 만든다(예: 본문 이미지 1장인
     기사는 1장만 생성돼 2번이 404). 그래서 실제 슬라이드 URL을 순서대로
     확인해 존재하는 장수만큼만 게시한다. 배포 직후라 아직 안 뜬 경우와
     구분하기 위해, 기대 장수에 못 미치면 등록 후 20분까지는 기다린다. */
  // 슬라이드는 빌드 때 5장이 함께 생성되므로 5번만 확인하면 충분하다.
  // 장마다 HEAD를 돌리면 서브리퀘스트를 낭비해 게시 단계에서 한도에 걸린다.
  let slideHead = await fetch(instagramSlideUrl(row.slug, 5), { method: 'HEAD' }).catch(() => null);
  if (!slideHead?.ok) slideHead = await fetch(instagramSlideUrl(row.slug, 5)).catch(() => slideHead);
  const slideCount = slideHead?.ok ? 5 : 0;
  const firstMissingStatus = slideHead?.status || 0;
  // 기준 형식은 5장 고정이다. 장수가 모자란 캐러셀은 게시하지 않고 기다린다.
  if (slideCount < 5) {
    throw Object.assign(new Error(`card_not_ready:5:${firstMissingStatus}`), { code: 'card_not_ready' });
  }
  if (slideCount !== expectedSlides) {
    await db.prepare('UPDATE instagram_post_queue SET slide_count = ? WHERE article_id = ?')
      .bind(slideCount, row.article_id).run().catch(() => null);
  }
  let videoHead = await fetch(instagramVideoUrl(row.slug), { method: 'HEAD' }).catch(() => null);
  if (!videoHead?.ok) videoHead = await fetch(instagramVideoUrl(row.slug), { headers: { range: 'bytes=0-0' } }).catch(() => videoHead);
  const includeVideo = Boolean(videoHead?.ok);
  // 마지막 장 영상까지가 기준 형식이다. 영상이 없으면 게시하지 않고 기다린다.
  if (!includeVideo) {
    throw Object.assign(new Error(`video_not_ready:${videoHead?.status || 0}`), { code: 'video_not_ready' });
  }
  const userId = String(env.INSTAGRAM_USER_ID || DEFAULT_USER_ID);
  /* 단계별로 컨테이너 id를 큐에 남긴다. 한 실행에서 끝까지 기다리면
     관리자 요청 시간 제한에 걸려 흔적 없이 끊기고 pending으로 고착된다.
     다음 실행은 저장된 단계부터 이어간다. */
  let containerId = String(row.ig_container_id || '');
  if (!containerId) {
    let children: string[] = [];
    try { children = JSON.parse(row.ig_children || '[]'); } catch { children = []; }
    if (!Array.isArray(children) || children.length < 6) {
      children = [];
      for (let i = 1; i <= slideCount; i++) {
        children.push(await graphPost(env, token, `${userId}/media`, {
          image_url: instagramSlideUrl(row.slug, i),
          is_carousel_item: 'true',
        }));
      }
      children.push(await graphPost(env, token, `${userId}/media`, {
        media_type: 'VIDEO',
        video_url: instagramVideoUrl(row.slug),
        cover_url: instagramSlideUrl(row.slug, 1),
        is_carousel_item: 'true',
      }));
      await db.prepare("UPDATE instagram_post_queue SET ig_children=?, last_error='container_processing:video_child' WHERE article_id=?")
        .bind(JSON.stringify(children), row.article_id).run();
    }
    try {
      await waitFinished(env, token, children[children.length - 1]);
    } catch (e: any) {
      if (e?.code === 'instagram_api') {
        await db.prepare('UPDATE instagram_post_queue SET ig_children=NULL WHERE article_id=?').bind(row.article_id).run().catch(() => null);
      }
      throw e;
    }
    containerId = await graphPost(env, token, `${userId}/media`, {
      media_type: 'CAROUSEL',
      children: children.join(','),
      caption: row.caption,
    });
    await db.prepare("UPDATE instagram_post_queue SET ig_container_id=?, last_error='container_processing:carousel' WHERE article_id=?")
      .bind(containerId, row.article_id).run();
  }
  try {
    await waitFinished(env, token, containerId);
  } catch (e: any) {
    if (e?.code === 'instagram_api') {
      await db.prepare('UPDATE instagram_post_queue SET ig_children=NULL, ig_container_id=NULL WHERE article_id=?').bind(row.article_id).run().catch(() => null);
    }
    throw e;
  }
  const mediaId = await graphPost(env, token, `${userId}/media_publish`, { creation_id: containerId });
  let url = `https://www.instagram.com/${INSTAGRAM_USERNAME}/`;
  try {
    const r = await fetch(`${graphBase(env)}/${mediaId}?fields=permalink`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const j: any = await r.json().catch(() => ({}));
    if (j?.permalink) url = String(j.permalink);
  } catch { /* permalink 실패가 게시 실패는 아니다 */ }
  return { id: mediaId, url, mediaKind: 'carousel_video_last' };
}
/** 릴스 전용 영상(약 50초 9:16)을 REELS로 게시하고 메인 그리드에서는 뺀다. */
async function postReels(env: any, db: any, row: any): Promise<{ id: string; url: string }> {
  const head = await fetch(instagramReelsUrl(row.slug), { method: 'HEAD' }).catch(() => null);
  if (!head?.ok) throw Object.assign(new Error(`reels_not_ready:${head?.status || 0}`), { code: 'reels_not_ready' });
  const token = await getInstagramToken(env, db);
  const userId = String(env.INSTAGRAM_USER_ID || DEFAULT_USER_ID);
  let containerId = String(row.reels_container_id || '');
  if (!containerId) containerId = await graphPost(env, token, `${userId}/media`, {
    media_type: 'REELS',
    video_url: instagramReelsUrl(row.slug),
    cover_url: instagramSlideUrl(row.slug, 1),
    caption: row.caption,
    share_to_feed: 'false',
  });
  await db.prepare("UPDATE instagram_post_queue SET reels_container_id=?, reels_error='container_processing:reels' WHERE article_id=?")
    .bind(containerId, row.article_id).run();
  try {
    await waitFinished(env, token, containerId);
  } catch (e: any) {
    if (e?.code === 'instagram_api') {
      await db.prepare('UPDATE instagram_post_queue SET reels_container_id=NULL WHERE article_id=?').bind(row.article_id).run().catch(() => null);
    }
    throw e;
  }
  const mediaId = await graphPost(env, token, `${userId}/media_publish`, { creation_id: containerId });
  let url = `https://www.instagram.com/${INSTAGRAM_USERNAME}/reels/`;
  try {
    const r = await fetch(`${graphBase(env)}/${mediaId}?fields=permalink`, { headers: { authorization: `Bearer ${token}` } });
    const j: any = await r.json().catch(() => ({}));
    if (j?.permalink) url = String(j.permalink);
  } catch { /* permalink 실패가 게시 실패는 아니다 */ }
  return { id: mediaId, url };
}

/* 차단 중 반복 호출은 차단을 연장한다. 스팸·한도 차단은 12시간,
   토큰 거부는 2시간, 일반 API 실패는 30분, 컨테이너 처리는 3분 쉰다. */
function cooldownUntil(code: string): string | null {
  const minutes = code === 'instagram_rate_limit' ? 12 * 60
    : code === 'instagram_auth' ? 2 * 60
    : code === 'instagram_api' ? 30
    : code === 'container_processing' ? 3 : 0;
  return minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
}

/* 쿨다운은 기사별이 아니라 계정 전체다. 한 건이 스팸·한도 차단에 걸리면
   다른 대기 건을 시도해도 같은 차단만 반복 호출하므로, 쿨다운이 끝날 때까지
   인스타그램 API를 아예 호출하지 않는다. */
async function globalCooldownUntil(db: any): Promise<string | null> {
  const now = new Date().toISOString();
  const row = await db.prepare(
    `SELECT MAX(next_attempt_at) AS until FROM instagram_post_queue
     WHERE next_attempt_at > ? AND (last_error LIKE '%2207051%' OR last_error LIKE '%Application request limit%')
     UNION ALL
     SELECT MAX(reels_next_attempt_at) AS until FROM instagram_post_queue
     WHERE reels_next_attempt_at > ? AND (reels_error LIKE '%2207051%' OR reels_error LIKE '%Application request limit%')`,
  ).bind(now, now).all().catch(() => null);
  const until = (row?.results || []).map((r: any) => r.until).filter(Boolean).sort().pop();
  return until || null;
}

async function flushReels(env: any, db: any, row: any) {
  try {
    const posted = await postReels(env, db, row);
    await db.prepare("UPDATE instagram_post_queue SET reels_status='posted', reels_id=?, reels_url=?, reels_error=NULL, reels_container_id=NULL WHERE article_id=?")
      .bind(posted.id, posted.url, row.article_id).run();
    return { status: 'posted', url: posted.url };
  } catch (e: any) {
    const waiting = ['reels_not_ready', 'config_missing', 'instagram_auth', 'instagram_rate_limit', 'container_processing'].includes(e?.code);
    await db.prepare('UPDATE instagram_post_queue SET reels_status=?, reels_error=?, reels_next_attempt_at=? WHERE article_id=?')
      .bind(waiting ? 'pending' : 'failed', String(e?.message || e).slice(0, 300), cooldownUntil(e?.code), row.article_id).run();
    return { status: waiting ? 'pending' : 'failed', error: String(e?.message || e) };
  }
}

/* 게시 준비 확인은 인스타그램 API 호출이 아니다. 슬라이드 5번과
   마지막 영상만 HEAD로 확인해, 준비 안 된 오래된 대기 건이 앞을
   막아도 준비된 다음 건까지 건너뛰며 찾을 수 있게 한다. */
async function carouselReady(row: any): Promise<string | null> {
  const slide = await fetch(instagramSlideUrl(row.slug, 5), { method: 'HEAD' }).catch(() => null);
  if (!slide?.ok) return `card_not_ready:5:${slide?.status || 0}`;
  const video = await fetch(instagramVideoUrl(row.slug), { method: 'HEAD' }).catch(() => null);
  if (!video?.ok) return `video_not_ready:${video?.status || 0}`;
  return null;
}

/** 대기 중인 인스타그램 게시 중 준비된 1건만 시도한다. */
export async function flushInstagramQueue(env: any, db: any, limit = 1, slug = '') {
  if (!INSTAGRAM_PUBLISHING_ENABLED) return [{ slug: slug || 'all', status: 'disabled', error: 'instagram_publishing_stopped', waitReason: '인스타그램 발행 중단' }];
  await ensureInstagramPostTable(db);
  const cooling = await globalCooldownUntil(db);
  if (cooling) {
    return [{ slug: slug || 'all', status: 'pending', error: `instagram_global_cooldown:${cooling}`,
      waitReason: `인스타그램 스팸 의심·요청 한도 차단 쿨다운 중(${cooling} 이후 자동 재시도, 그전까지 API 호출 없음)` }];
  }
  /* 준비 안 된 건이 큐 앞을 막지 않게 넉넉히 훑는다. 다만 Worker
     서브리퀘스트 한도 때문에 한 실행에서 확인하는 건수는 25건까지고,
     실제 인스타그램 게시 시도는 한 실행에 1건만 한다.
     slug가 주어지면 그 기사만 처리한다(발행 직후 경로). */
  const { results } = await db.prepare(
    `SELECT * FROM instagram_post_queue
     WHERE (((status IN ('pending','failed'))
       AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
       OR (status = 'posted' AND reels_status IN ('pending','failed')
       AND (reels_next_attempt_at IS NULL OR reels_next_attempt_at <= ?)))
       AND (? = '' OR slug = ?)
     ORDER BY (status = 'posted') ASC,
       (COALESCE(last_error, '') LIKE 'card_not_ready%' OR COALESCE(last_error, '') LIKE 'video_not_ready%') ASC,
       attempts, created_at
     LIMIT ?`,
  ).bind(new Date().toISOString(), new Date().toISOString(), slug, slug, slug ? 1 : 25).all();
  const out: any[] = [];
  let attempted = 0;
  const maxAttempts = Math.max(1, Math.min(10, limit));
  for (const row of results || []) {
    if (attempted >= maxAttempts) break;
    if (row.status === 'posted') {
      const reelsHead = await fetch(instagramReelsUrl(row.slug), { method: 'HEAD' }).catch(() => null);
      if (!reelsHead?.ok) {
        const error = `reels_not_ready:${reelsHead?.status || 0}`;
        await db.prepare('UPDATE instagram_post_queue SET reels_error=?, reels_next_attempt_at=? WHERE article_id=?')
          .bind(error, new Date(Date.now() + 3 * 3600_000).toISOString(), row.article_id).run().catch(() => null);
        out.push({ slug: row.slug, status: 'pending', skipped: true, error, waitReason: instagramWaitReason(error) });
        continue;
      }
      attempted += 1;
      const reels = await flushReels(env, db, row);
      out.push({ slug: row.slug, status: 'posted', reels });
      continue;
    }
    /* 준비 안 된 건은 attempts를 올리지 않고 3시간 뒤로 미룬다.
       attempts는 실제 인스타그램 시도 횟수만 세야 순서가 왜곡되지 않고,
       미뤄 둔 건은 다음 실행 조회에서 빠져 준비된 건이 앞으로 온다. */
    const notReady = await carouselReady(row);
    if (notReady) {
      const ageMs = Date.now() - new Date(`${String(row.created_at || '').replace(' ', 'T')}Z`).getTime();
      const deferMs = ageMs < 3600_000 ? 10 * 60_000 : 3 * 3600_000;
      await db.prepare('UPDATE instagram_post_queue SET status=?, last_error=?, next_attempt_at=? WHERE article_id=?')
        .bind('pending', notReady, new Date(Date.now() + deferMs).toISOString(), row.article_id).run().catch(() => null);
      out.push({ slug: row.slug, status: 'pending', skipped: true, error: notReady, waitReason: instagramWaitReason(notReady) });
      continue;
    }
    /* 시도 전에 흔적을 남긴다. 실행이 시간 초과로 끊겨도 사유가 보인다. */
    await db.prepare("UPDATE instagram_post_queue SET attempts=attempts+1, last_error='posting_in_progress' WHERE article_id=?")
      .bind(row.article_id).run().catch(() => null);
    attempted += 1;
    try {
      const posted = await postOne(env, db, row);
      await db.prepare(`UPDATE instagram_post_queue
        SET status='posted', external_id=?, external_url=?, posted_at=CURRENT_TIMESTAMP,
            last_error=NULL, like_status='unsupported_api', media_kind=?, ig_children=NULL, ig_container_id=NULL
        WHERE article_id=?`).bind(posted.id, posted.url, posted.mediaKind, row.article_id).run();
      // 릴스까지 같은 실행에서 처리하면 컨테이너 대기 폴링이 겹쳐
      // 관리자 요청이 시간 초과하고 게시 결과가 안 보인다. 릴스는
      // 다음 실행(status='posted' 행)에서 이어서 게시한다.
      out.push({ slug: row.slug, status: 'posted', url: posted.url, like: 'unsupported_api', mediaKind: posted.mediaKind, reels: { status: 'pending', error: 'reels_next_run' } });
    } catch (e: any) {
      const waiting = ['config_missing', 'card_not_ready', 'video_not_ready', 'instagram_auth', 'instagram_rate_limit', 'container_processing'].includes(e?.code);
      await db.prepare('UPDATE instagram_post_queue SET status=?, last_error=?, next_attempt_at=? WHERE article_id=?')
        .bind(waiting ? 'pending' : 'failed', String(e?.message || e).slice(0, 300), cooldownUntil(e?.code), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? 'pending' : 'failed', error: String(e?.message || e), waitReason: instagramWaitReason(e?.message || e) });
      /* code 4, subcode 2207051 차단은 cooldownUntil이 12시간으로 잡고
         globalCooldownUntil이 계정 전체 호출을 멈춘다. 이 실행에서도
         다른 건을 이어서 시도하지 않는다. */
    }
  }
  return out;
}
