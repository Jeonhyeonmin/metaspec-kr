/* 기사 발행 시 Buffer로 X(@metaspecdaily) 예약 게시 (2026-12-28).
   X API 직접 게시는 크레딧·스코프 문제로 중단한 상태를 유지하고,
   Buffer GraphQL API(https://api.buffer.com)에 예약만 넣는다.
   카드뉴스 썸네일 이미지와 모션 영상을 둘 다 Buffer 업로드 서비스에
   URL로 가져가게 해 자산 id를 받고, 스레드 첫 글에 영상+썸네일을
   같이 첨부한다 (처음 올린 아크 레이더스 게시물 형식).
   둘째 글(셀프 답글)에 기사 링크를 넣는다.
   Buffer/X가 영상+이미지 동시 첨부를 거절하면 영상만으로 재시도한다.
   영상 첫 프레임이 카드뉴스 썸네일이라 영상만으로도 썸네일이 보인다.
   Buffer가 X 스레드를 지원하므로 링크 셀프답글이 그대로 된다.
   하트는 Buffer로 누를 수 없어 게시 뒤 따로 눌러야 한다.

   필요한 Cloudflare Pages 환경변수:
   - BUFFER_API_KEY: Buffer 개인 API 키 (posts·assets 스코프 포함)
   키가 없으면 config_missing으로 대기만 하고 예약한 것처럼 처리하지 않는다.
   중복 방지는 buffer_x_queue 상태로 한다. 예약이 들어가면
   status='scheduled'와 Buffer 게시물 id·dueAt을 남기고 다시 넣지 않는다. */
import { articleUrl, buildXText, cardNewsUrl, xVideoUrl } from "./_x-post";
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from "./_social-stop.js";

export const BUFFER_X_USERNAME = "metaspecdaily";

/* X 자동 게시 중지 (2026-12-29 사용자 지시).
   인스타그램 자동화만 유지한다. 기존 Buffer 코드와 buffer_x_queue 데이터는
   보존하되 새 큐 등록과 예약 실행은 모두 막는다. 재개할 때만 true로 바꾼다. */
export const BUFFER_X_AUTOMATION_ENABLED = false;
// SNS 전체 중단 플래그가 켜져 있어도 X 자동화는 별도 복원 지시 전에는 false를 유지한다.

export async function ensureBufferPostTable(db: any) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS buffer_x_queue (
    article_id INTEGER PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL,
    summary TEXT, tags_json TEXT,
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT, buffer_post_id TEXT, buffer_channel_id TEXT,
    buffer_asset_id TEXT, media_kind TEXT, due_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, scheduled_at TEXT)`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_buffer_x_queue_slug ON buffer_x_queue(slug)").run();
  // 영상+썸네일 동시 첨부용 두 번째 자산 id
  try { await db.prepare("ALTER TABLE buffer_x_queue ADD COLUMN buffer_thumb_asset_id TEXT").run(); } catch {}
}

export async function enqueueBufferPost(db: any, articleId: number, slug: string, title: string, summary = "", tags: string[] = []) {
  if (!SNS_PUBLISHING_ENABLED || !BUFFER_X_AUTOMATION_ENABLED) return { disabled: true, stopped: true, status: "sns_publishing_stopped", reason: SNS_STOPPED_REASON };
  await ensureBufferPostTable(db);
  await db.prepare(`INSERT INTO buffer_x_queue(article_id, slug, title, summary, tags_json) VALUES(?,?,?,?,?)
    ON CONFLICT(article_id) DO UPDATE SET slug = excluded.slug, title = excluded.title,
      summary = COALESCE(excluded.summary, buffer_x_queue.summary),
      tags_json = COALESCE(excluded.tags_json, buffer_x_queue.tags_json)`)
    .bind(articleId, slug, title, summary || null, tags?.length ? JSON.stringify(tags) : null).run();
}

function bufferKey(env: any): string {
  const key = String(env.BUFFER_API_KEY || "").trim().replace(/^["']|["']$/g, "");
  if (!key) throw Object.assign(new Error("config_missing:BUFFER_API_KEY"), { code: "config_missing" });
  return key;
}

async function bufferGraphql(env: any, query: string, variables: any = {}) {
  const r = await fetch("https://api.buffer.com", {
    method: "POST",
    headers: { authorization: `Bearer ${bufferKey(env)}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j?.errors?.length) {
    const detail = JSON.stringify(j?.errors || j).slice(0, 240);
    const hint = r.status === 401 || r.status === 403
      ? ":Buffer API 키가 만료·무효이거나 스코프 부족. Buffer 설정에서 키를 재발급해 Cloudflare Production BUFFER_API_KEY 교체 후 재배포 필요"
      : "";
    throw Object.assign(new Error(`buffer_api_failed:${r.status}:${detail}${hint}`),
      { status: r.status, code: r.status === 401 || r.status === 403 ? "buffer_auth" : "buffer_api" });
  }
  return j.data;
}

/** 조직을 돌며 @metaspecdaily X 채널을 찾는다. 이름이 정확히 맞는 채널만 쓴다. */
export async function findBufferXChannel(env: any) {
  const account = await bufferGraphql(env, "query { account { organizations { id name } } }");
  const orgs = account?.account?.organizations || [];
  for (const org of orgs) {
    const data = await bufferGraphql(env,
      "query GetChannels($organizationId: OrganizationId!) { channels(input: { organizationId: $organizationId }) { id name displayName service } }",
      { organizationId: org.id });
    const channel = (data?.channels || []).find((c: any) =>
      ["twitter", "x"].includes(String(c.service || "").toLowerCase()) &&
      String(c.name || "").replace(/^@/, "").toLowerCase() === BUFFER_X_USERNAME);
    if (channel) return { organizationId: org.id, channelId: channel.id };
  }
  throw Object.assign(new Error(`buffer_channel_not_found:@${BUFFER_X_USERNAME} X 채널이 Buffer에 연결돼 있지 않음`),
    { code: "buffer_channel_not_found" });
}

/** 공개 URL의 영상·카드를 Buffer 자산으로 가져온다. 처리 중이면 자산 id를
 *  큐에 남기고 다음 실행에서 상태만 확인해 이어간다. */
async function uploadAssetFromUrl(env: any, organizationId: string, url: string, filename: string) {
  const r = await fetch("https://uploads.buffer.com/uploads/url", {
    method: "POST",
    headers: { authorization: `Bearer ${bufferKey(env)}`, "content-type": "application/json", prefer: "wait=30" },
    body: JSON.stringify({ url, metadata: { filename, organizationId } }),
  });
  const j: any = await r.json().catch(() => ({}));
  if ((r.status === 200 || r.status === 202) && j?.id) return { id: String(j.id), status: String(j.status || "ready") };
  const hint = r.status === 403
    ? ":Buffer API 키에 assets:write 스코프가 없음. 스코프 포함해 키 재발급 필요"
    : "";
  throw Object.assign(new Error(`buffer_upload_failed:${r.status}:${JSON.stringify(j).slice(0, 200)}${hint}`),
    { status: r.status, code: r.status === 401 || r.status === 403 ? "buffer_auth" : "buffer_api" });
}

async function assetStatus(env: any, organizationId: string, assetId: string): Promise<string> {
  const data = await bufferGraphql(env,
    "query GetAssets($organizationId: OrganizationId!, $ids: [AssetId!]!) { assets(input: { organizationId: $organizationId, ids: $ids }) { edges { node { id status type } } } }",
    { organizationId, ids: [assetId] });
  return String(data?.assets?.edges?.[0]?.node?.status || "unknown");
}

async function scheduleOne(env: any, db: any, row: any) {
  let tags: string[] = [];
  try { tags = JSON.parse(row.tags_json || "[]"); } catch { tags = []; }
  const kind = "video+image";
  // 썸네일 카드와 영상이 둘 다 준비돼야 예약한다. 없으면 대기.
  const [card, video] = await Promise.all([
    fetch(cardNewsUrl(row.slug), { method: "HEAD" }).catch(() => null),
    fetch(xVideoUrl(row.slug), { method: "HEAD" }).catch(() => null),
  ]);
  if (!card?.ok) throw Object.assign(new Error(`card_not_ready:${card?.status || 0}`), { code: "card_not_ready" });
  if (!video?.ok) throw Object.assign(new Error(`video_not_ready:${video?.status || 0}`), { code: "video_not_ready" });
  const { organizationId, channelId } = await findBufferXChannel(env);
  async function ensureAsset(existing: any, url: string, filename: string, column: string) {
    let assetId = existing ? String(existing) : "";
    if (assetId) {
      const status = await assetStatus(env, organizationId, assetId);
      if (status === "processing") throw Object.assign(new Error("buffer_asset_processing:다음 실행에서 이어서 예약"), { code: "buffer_asset_processing" });
      if (status !== "ready") assetId = "";
    }
    if (!assetId) {
      const asset = await uploadAssetFromUrl(env, organizationId, url, filename);
      assetId = asset.id;
      await db.prepare(`UPDATE buffer_x_queue SET ${column}=?, media_kind=?, buffer_channel_id=? WHERE article_id=?`)
        .bind(assetId, kind, channelId, row.article_id).run();
      if (asset.status === "processing") throw Object.assign(new Error("buffer_asset_processing:다음 실행에서 이어서 예약"), { code: "buffer_asset_processing" });
    }
    return assetId;
  }
  // 옛 이미지 전용 자산은 썸네일로 재사용, 영상 자산은 새로 가져온다
  const thumbAssetId = await ensureAsset(row.media_kind === "image" ? row.buffer_asset_id : row.buffer_thumb_asset_id,
    cardNewsUrl(row.slug), `${row.slug}.png`, "buffer_thumb_asset_id");
  const videoAssetId = await ensureAsset(row.media_kind === "video" || row.media_kind === "video+image" ? row.buffer_asset_id : null,
    xVideoUrl(row.slug), `${row.slug}.mp4`, "buffer_asset_id");
  const text = buildXText(row.title, row.summary || "", tags);
  async function create(assets: any[]) {
    const data = await bufferGraphql(env,
      `mutation CreatePost($input: CreatePostInput!) {
        createPost(input: $input) {
          ... on PostActionSuccess { post { id status dueAt } }
          ... on MutationError { message }
        }
      }`,
      { input: { text, channelId, schedulingType: "automatic", mode: "addToQueue", assets,
        metadata: { twitter: { thread: [
          { text, assets },
          { text: `전체 분석은 여기서 확인하세요 👇\n${articleUrl(row.slug)}` },
        ] } } } });
    return data?.createPost;
  }
  let result = await create([{ video: { id: videoAssetId } }, { image: { id: thumbAssetId } }]);
  let mediaKind = kind;
  if (!result?.post?.id) {
    // 영상+이미지 동시 첨부 거절 시 영상만 (첫 프레임이 썸네일)
    result = await create([{ video: { id: videoAssetId } }]);
    mediaKind = "video";
  }
  if (!result?.post?.id) {
    throw Object.assign(new Error(`buffer_create_failed:${String(result?.message || JSON.stringify(result)).slice(0, 240)}`),
      { code: "buffer_api" });
  }
  return {
    id: String(result.post.id), status: String(result.post.status || "scheduled"),
    dueAt: result.post.dueAt || null, channelId, mediaKind,
  };
}

/** 대기 중인 Buffer 예약을 시도한다. 한 실행에 기사 1건만 처리해
 *  Worker 서브리퀘스트 한도를 넘기지 않는다. */
export async function flushBufferQueue(env: any, db: any, limit = 1) {
  if (!SNS_PUBLISHING_ENABLED || !BUFFER_X_AUTOMATION_ENABLED) return [{ status: "disabled", stopped: true, error: SNS_STOPPED_REASON }];
  await ensureBufferPostTable(db);
  // 이미지 전용으로 예약된 미래 건은 영상+썸네일로 다시 예약한다.
  // 단 Buffer 큐에 남은 옛 예약은 사람이 지워야 중복이 없다. 게시 시각이
  // 지난 건은 중복 게시를 막기 위해 건드리지 않는다.
  await db.prepare(`UPDATE buffer_x_queue SET status='pending', attempts=0,
      buffer_post_id=NULL, due_at=NULL, scheduled_at=NULL,
      last_error='x_video_thumb_restored:영상+썸네일로 재예약'
    WHERE status='scheduled' AND COALESCE(media_kind, '') = 'image'
      AND due_at IS NOT NULL
      AND due_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run();
  const { results } = await db.prepare(
    "SELECT * FROM buffer_x_queue WHERE status IN ('pending','failed') AND attempts < 20 ORDER BY created_at LIMIT ?",
  ).bind(Math.max(1, Math.min(10, limit))).all();
  const out: any[] = [];
  for (const row of results || []) {
    try {
      const scheduled = await scheduleOne(env, db, row);
      await db.prepare(`UPDATE buffer_x_queue SET status='scheduled', buffer_post_id=?,
        buffer_channel_id=?, media_kind=?, due_at=?, scheduled_at=CURRENT_TIMESTAMP,
        last_error=NULL WHERE article_id=?`)
        .bind(scheduled.id, scheduled.channelId, scheduled.mediaKind, scheduled.dueAt, row.article_id).run();
      out.push({ slug: row.slug, status: "scheduled", bufferPostId: scheduled.id, dueAt: scheduled.dueAt, mediaKind: scheduled.mediaKind });
    } catch (e: any) {
      const waiting = ["config_missing", "card_not_ready", "buffer_auth", "buffer_asset_processing", "buffer_channel_not_found", "video_not_ready"].includes(e?.code);
      await db.prepare("UPDATE buffer_x_queue SET status=?, attempts=attempts+?, last_error=? WHERE article_id=?")
        .bind(waiting ? "pending" : "failed", waiting ? 0 : 1, String(e?.message || e).slice(0, 300), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? "pending" : "failed", error: String(e?.message || e) });
    }
  }
  return out;
}


/** SNS 중단 시 Buffer에 이미 들어간 미래 예약을 취소한다.
 *  Buffer 큐를 직접 조회해 X 채널 scheduled 게시물을 삭제하고,
 *  로컬 큐 행은 삭제하지 않고 cancelled 상태와 사유만 남긴다. */
export async function cancelScheduledBufferPosts(env: any, db: any) {
  await ensureBufferPostTable(db);
  const { organizationId, channelId } = await findBufferXChannel(env);
  const listed = await bufferGraphql(env,
    `query GetScheduledPosts($organizationId: OrganizationId!, $channelId: ChannelId!) {
      posts(first: 50, input: { organizationId: $organizationId, filter: { status: [scheduled], channelIds: [$channelId] } }) {
        edges { node { id text status dueAt channelId } }
        pageInfo { hasNextPage endCursor }
      }
    }`, { organizationId, channelId });
  const posts = (listed?.posts?.edges || []).map((e: any) => e?.node).filter(Boolean);
  const cancelled: any[] = [];
  const failed: any[] = [];
  for (const post of posts) {
    const title = String(post.text || "").split("\n")[0].slice(0, 160);
    try {
      let data: any = null;
      try {
        data = await bufferGraphql(env,
          `mutation DeletePost($input: DeletePostInput!) { deletePost(input: $input) { __typename } }`,
          { input: { id: post.id } });
      } catch (err: any) {
        if (!/postId|unknown field|not defined|invalid/i.test(String(err?.message || err))) throw err;
        data = await bufferGraphql(env,
          `mutation DeletePost($input: DeletePostInput!) { deletePost(input: $input) { __typename } }`,
          { input: { postId: post.id } });
      }
      const typename = String(data?.deletePost?.__typename || "");
      if (/Error/i.test(typename)) throw new Error(`buffer_delete_failed:${typename}`);
      await db.prepare("UPDATE buffer_x_queue SET status='cancelled', last_error=? WHERE buffer_post_id=?")
        .bind("sns_publishing_stopped:Buffer 예약 취소", post.id).run().catch(() => null);
      cancelled.push({ id: post.id, title, dueAt: post.dueAt || null });
    } catch (err: any) {
      failed.push({ id: post.id, title, dueAt: post.dueAt || null, error: String(err?.message || err).slice(0, 240) });
    }
  }
  // 로컬 큐에 scheduled로 남은 과거 예약은 Buffer 실제 상태와 대조한다.
  // 이미 발송된 건은 sent로, Buffer에서 찾을 수 없는 과거 건은 expired로 남긴다.
  const sentListed = await bufferGraphql(env,
    `query GetSentPosts($organizationId: OrganizationId!, $channelId: ChannelId!) {
      posts(first: 50, input: { organizationId: $organizationId, filter: { status: [sent], channelIds: [$channelId] } }) {
        edges { node { id text status dueAt channelId } }
      }
    }`, { organizationId, channelId }).catch(() => null);
  const sentIds = new Set((sentListed?.posts?.edges || []).map((e: any) => e?.node?.id).filter(Boolean));
  const local = await db.prepare("SELECT slug, title, buffer_post_id, due_at FROM buffer_x_queue WHERE status = 'scheduled'").all().catch(() => ({ results: [] }));
  const reconciled: any[] = [];
  for (const row of local.results || []) {
    const status = sentIds.has(row.buffer_post_id) ? "sent" : "expired";
    await db.prepare("UPDATE buffer_x_queue SET status=?, last_error=? WHERE buffer_post_id=?")
      .bind(status, status === "sent" ? "buffer_sent:예약 시각에 발송됨" : "buffer_not_scheduled:Buffer 예약 목록에 없음", row.buffer_post_id).run().catch(() => null);
    reconciled.push({ slug: row.slug, title: row.title, dueAt: row.due_at, status });
  }
  return { channelId, listed: posts.length, cancelled, failed, reconciled, hasNextPage: Boolean(listed?.posts?.pageInfo?.hasNextPage) };
}
