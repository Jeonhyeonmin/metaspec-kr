/* 기사 발행 시 Buffer로 X(@metaspecdaily) 예약 게시 (2026-12-28).
   X API 직접 게시는 크레딧·스코프 문제로 중단한 상태를 유지하고,
   Buffer GraphQL API(https://api.buffer.com)에 예약만 넣는다.
   카드뉴스 이미지만 Buffer 업로드 서비스에 URL로 가져가게 해 자산 id를 받고,
   스레드 첫 글에 카드뉴스 포스팅, 둘째 글(셀프 답글)에 기사 링크를 넣는다.
   영상은 X에 넣지 않는다. 영상은 인스타그램 캐러셀·릴스 전용이다.
   Buffer가 X 스레드를 지원하므로 링크 셀프답글이 그대로 된다.
   하트는 Buffer로 누를 수 없어 게시 뒤 따로 눌러야 한다.

   필요한 Cloudflare Pages 환경변수:
   - BUFFER_API_KEY: Buffer 개인 API 키 (posts·assets 스코프 포함)
   키가 없으면 config_missing으로 대기만 하고 예약한 것처럼 처리하지 않는다.
   중복 방지는 buffer_x_queue 상태로 한다. 예약이 들어가면
   status='scheduled'와 Buffer 게시물 id·dueAt을 남기고 다시 넣지 않는다. */
import { articleUrl, buildXText, cardNewsUrl } from "./_x-post";

export const BUFFER_X_USERNAME = "metaspecdaily";

export async function ensureBufferPostTable(db: any) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS buffer_x_queue (
    article_id INTEGER PRIMARY KEY, slug TEXT NOT NULL, title TEXT NOT NULL,
    summary TEXT, tags_json TEXT,
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT, buffer_post_id TEXT, buffer_channel_id TEXT,
    buffer_asset_id TEXT, media_kind TEXT, due_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, scheduled_at TEXT)`).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_buffer_x_queue_slug ON buffer_x_queue(slug)").run();
}

export async function enqueueBufferPost(db: any, articleId: number, slug: string, title: string, summary = "", tags: string[] = []) {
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
  const kind: "image" = "image"; // X는 카드뉴스 이미지 포스팅만, 영상은 인스타그램 전용
  if (row.media_kind === "video") row.buffer_asset_id = null; // 옛 영상 자산 재사용 금지
  if (!row.buffer_asset_id) {
    const card = await fetch(cardNewsUrl(row.slug), { method: "HEAD" }).catch(() => null);
    if (!card?.ok) throw Object.assign(new Error(`card_not_ready:${card?.status || 0}`), { code: "card_not_ready" });
  }
  const { organizationId, channelId } = await findBufferXChannel(env);
  let assetId = row.buffer_asset_id ? String(row.buffer_asset_id) : "";
  if (assetId) {
    const status = await assetStatus(env, organizationId, assetId);
    if (status === "processing") {
      throw Object.assign(new Error("buffer_asset_processing:다음 실행에서 이어서 예약"), { code: "buffer_asset_processing" });
    }
    if (status !== "ready") assetId = ""; // 실패·만료면 다시 가져온다
  }
  if (!assetId) {
    const url = cardNewsUrl(row.slug);
    const filename = `${row.slug}.png`;
    const asset = await uploadAssetFromUrl(env, organizationId, url, filename);
    assetId = asset.id;
    await db.prepare("UPDATE buffer_x_queue SET buffer_asset_id=?, media_kind=?, buffer_channel_id=? WHERE article_id=?")
      .bind(assetId, kind, channelId, row.article_id).run();
    if (asset.status === "processing") {
      throw Object.assign(new Error("buffer_asset_processing:다음 실행에서 이어서 예약"), { code: "buffer_asset_processing" });
    }
  }
  const text = buildXText(row.title, row.summary || "", tags);
  const assetInput = { image: { id: assetId } };
  const data = await bufferGraphql(env,
    `mutation CreatePost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id status dueAt } }
        ... on MutationError { message }
      }
    }`,
    {
      input: {
        text,
        channelId,
        schedulingType: "automatic",
        mode: "addToQueue",
        assets: [assetInput],
        metadata: {
          twitter: {
            thread: [
              { text, assets: [assetInput] },
              { text: `전체 분석은 여기서 확인하세요 👇\n${articleUrl(row.slug)}` },
            ],
          },
        },
      },
    });
  const result = data?.createPost;
  if (!result?.post?.id) {
    throw Object.assign(new Error(`buffer_create_failed:${String(result?.message || JSON.stringify(result)).slice(0, 240)}`),
      { code: "buffer_api" });
  }
  return {
    id: String(result.post.id), status: String(result.post.status || "scheduled"),
    dueAt: result.post.dueAt || null, channelId, mediaKind: kind,
  };
}

/** 대기 중인 Buffer 예약을 시도한다. 한 실행에 기사 1건만 처리해
 *  Worker 서브리퀘스트 한도를 넘기지 않는다. */
export async function flushBufferQueue(env: any, db: any, limit = 1) {
  await ensureBufferPostTable(db);
  // Buffer에서 삭제한 영상 예약(미래 due_at, 이미지 아님)은 큐 상태를 초기화해
  // 카드뉴스 이미지 포스팅으로 다시 예약한다. 이미 게시 시각이 지난 건은
  // 중복 게시를 막기 위해 건드리지 않는다. 재예약되면 media_kind='image'가 돼
  // 이 초기화가 다시 돌지 않는다.
  await db.prepare(`UPDATE buffer_x_queue SET status='pending', attempts=0,
      buffer_post_id=NULL, buffer_asset_id=NULL, media_kind=NULL,
      due_at=NULL, scheduled_at=NULL,
      last_error='buffer_video_reservation_deleted:이미지 포스팅으로 재예약'
    WHERE status='scheduled' AND COALESCE(media_kind, '') != 'image'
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
      const waiting = ["config_missing", "card_not_ready", "buffer_auth", "buffer_asset_processing", "buffer_channel_not_found"].includes(e?.code);
      await db.prepare("UPDATE buffer_x_queue SET status=?, attempts=attempts+?, last_error=? WHERE article_id=?")
        .bind(waiting ? "pending" : "failed", waiting ? 0 : 1, String(e?.message || e).slice(0, 300), row.article_id).run();
      out.push({ slug: row.slug, status: waiting ? "pending" : "failed", error: String(e?.message || e) });
    }
  }
  return out;
}
