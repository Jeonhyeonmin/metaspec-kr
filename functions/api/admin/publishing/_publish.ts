/* 생 발행 (2026-12-27): AI 한 개가 작성하고 조건만 맞으면 바로 발행.
   남긴 조건은 SEO·글자수·이미지·팩트체크뿐이다(_raw-publish-check).
   사람 승인·품질 점수·형식 게이트·수리 단계는 제거했다. */
import { articleContentHash } from "../quality-gate/_gate";
import { checkRawPublish } from "../_raw-publish-check.js";
import { normalizeEntities, repairRequiredEntities, repairUnsupportedExpansion } from "../_checklist.js";
import { frontmatterDataLines, parseArticleMetadata } from "../_data-features.js";
import { enqueueInstagramPost, flushInstagramQueue } from "./_instagram-post";
import { enqueueBufferPost, flushBufferQueue } from "./_buffer-post";
import { ensureArticleVideo } from "./_video-dispatch";
import { SNS_PUBLISHING_ENABLED, SNS_STOPPED_REASON } from "./_social-stop.js";
import { indexNowKey, recordIndexNowPings } from "./_indexnow.js";

export const PUBLISH_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];

export function mapCategory(category: string | null | undefined): string {
  const value = String(category || "");
  if (PUBLISH_CATEGORIES.includes(value)) return value;
  if (value.includes("리뷰")) return "게임 리뷰";
  if (value.includes("트렌드")) return "트렌드";
  if (value.includes("유출")) return "유출 검증";
  return "게임 소식";
}

function yamlString(value: unknown): string { return JSON.stringify(String(value ?? "")); }

export function buildMarkdown(article: any, contentHash: string, publishedAt = new Date()): string {
  let tags: string[] = [];
  try { tags = JSON.parse(article.tags_json || "[]"); } catch (e) { tags = []; }
  if (!Array.isArray(tags)) tags = [];
  const metadata = parseArticleMetadata(article);
  const gameTitle = metadata.game || tags[0] || String(article.title || "").split(":")[0].trim() || "MetaSpec";
  const lines = [
    "---",
    "title: " + yamlString(article.title),
    "pubDate: " + publishedAt.toISOString(),
    "description: " + yamlString(article.summary || article.subtitle || article.title),
    "category: " + yamlString(mapCategory(article.category)),
    "status: \"published\"",
    "gameTitle: " + yamlString(gameTitle),
    "tags: " + JSON.stringify(tags),
    /* 데이터 기능 위젯 필드(metrics·appId·가격·긍정률·투표 등).
       예전에는 여기서 버려져 발행 글의 데이터 기능이 전부 비었다. */
    ...frontmatterDataLines(metadata),
    "editorialArticleId: " + Number(article.id),
    "editorialContentHash: " + yamlString(contentHash),
    "---",
    "",
    String(article.body_markdown || "").trim(),
    "",
  ];
  return lines.join("\n");
}


export async function ensurePublishTable(db: any) {
  await db.prepare("CREATE TABLE IF NOT EXISTS publish_records (id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL, slug TEXT NOT NULL, file_path TEXT NOT NULL, content_hash TEXT NOT NULL, github_commit_sha TEXT, github_commit_url TEXT, status TEXT NOT NULL DEFAULT \"published\", published_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(article_id, content_hash))").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_publish_records_slug ON publish_records(slug)").run();
}

function githubHeaders(env: any) {
  return { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-editorial-admin" };
}

async function enqueueSocial(env: any, db: any, article: any, slug: string) {
  if (!SNS_PUBLISHING_ENABLED) {
    console.log(`[publish-social] article=${article.id} slug=${slug} ${SNS_STOPPED_REASON}`);
    return { socialStopped: true, socialStatus: "sns_publishing_stopped", socialReason: SNS_STOPPED_REASON, xQueued: false, instagramQueued: false, videoDispatch: "video_dispatch:disabled:sns_publishing_stopped", instagramPost: [], xPost: [] };
  }
  const tags = (() => { try { return JSON.parse(article.tags_json || "[]"); } catch { return []; } })();
  const social: any = {};
  try { await enqueueBufferPost(db, article.id, slug, article.title, article.summary || article.subtitle || "", tags); social.xQueued = true; social.xStatus = "buffer_pending"; }
  catch (err: any) { social.xQueued = false; social.xError = String(err?.message || err); console.warn(`[publish-social] Buffer 큐 등록 실패 article=${article.id} slug=${slug}: ${social.xError}`); }
  try { social.instagramQueued = await enqueueInstagramPost(db, article, slug); }
  catch (err: any) { social.instagramError = String(err?.message || err); console.warn(`[publish-social] 인스타그램 큐 등록 실패 article=${article.id} slug=${slug}: ${social.instagramError}`); }
  social.videoDispatch = await ensureArticleVideo(env, slug);
  social.instagramPost = await flushInstagramQueue(env, db, 1, slug).catch((err: any) => { console.warn(`[publish-social] 인스타그램 게시 실패 article=${article.id}: ${String(err?.message || err)}`); return []; });
  social.xPost = await flushBufferQueue(env, db).catch((err: any) => { console.warn(`[publish-social] Buffer 예약 실패 article=${article.id}: ${String(err?.message || err)}`); return []; });
  console.log(`[publish-social] article=${article.id} slug=${slug} instagram=${social.instagramError ? "실패:" + social.instagramError : "큐 등록"} video=${social.videoDispatch}`);
  return social;
}

/* 발행 뒤 검색엔진 알림. IndexNow는 Bing과 네이버가 함께 쓰는
   알림 규격이라 새 기사 URL을 보내면 두 검색엔진 크롤러가
   사이트맵 재수집보다 먼저 찾아온다. 구글은 IndexNow를 쓰지
   않으므로 사이트맵과 내부 링크로 발견된다.
   키는 _indexnow.js 공용 모듈에서 가져온다. 알림에 성공하면
   기록을 남겨 사이트맵 스윕이 같은 기사를 다시 알리지 않는다. */
export async function pingIndexNow(env: any, slug: string, category: string | null | undefined, db?: any) {
  const key = indexNowKey(env);
  const host = "metaspecdaily.com";
  const articleUrl = `https://${host}/posts/${slug}/`;
  /* 배포가 끝나기 전에 핑하면 크롤러가 404를 볼 수 있어
     라이브 응답을 짧게 기다린다. 기다려도 안 뜨면 그래도
     핑을 보내고 결과에 live:false로 남긴다. */
  let live = false;
  for (let attempt = 0; attempt < 12 && !live; attempt++) {
    try {
      const res = await fetch(articleUrl, { method: "HEAD", headers: { "user-agent": "metaspec-indexnow-check" } });
      live = res.ok;
    } catch { live = false; }
    if (!live && attempt < 11) await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  const categoryPath = mapCategory(category) === "게임 리뷰" ? "/category/reviews/" : "/category/news/";
  const urlList = [articleUrl, `https://${host}/`, `https://${host}${categoryPath}`];
  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/${key}.txt`, urlList }),
    });
    const ok = res.ok || res.status === 202;
    if (ok) await recordIndexNowPings(db, [articleUrl], res.status, "publish");
    console.log(`[indexnow] slug=${slug} live=${live} status=${res.status} urls=${urlList.length}`);
    return { ok, status: res.status, live, urls: urlList };
  } catch (err: any) {
    const error = String(err?.message || err).slice(0, 200);
    console.warn(`[indexnow] slug=${slug} live=${live} 실패: ${error}`);
    return { ok: false, status: null, live, urls: urlList, error };
  }
}

export async function publishArticle(env: any, db: any, articleId: number, actor: string, dryRun = false) {
  await ensurePublishTable(db);
  let article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) throw Object.assign(new Error("기사를 찾을 수 없습니다."), { status: 404, code: "not_found" });
  const claimsRows = await db.prepare("SELECT * FROM claims WHERE article_id = ?").bind(articleId).all().catch(() => ({ results: [] }));
  const candidate = article.candidate_id ? await db.prepare("SELECT topic, title, summary, summary_ko FROM article_candidates WHERE id = ?").bind(article.candidate_id).first().catch((err: any) => { console.warn(`[publish] 후보 조회 실패 article=${articleId}: ${String(err?.message || err)}`); return null; }) : null;
  const metadataForSlug = parseArticleMetadata(article);
  const entities = normalizeEntities({
    gameKo: metadataForSlug.gameKo,
    gameEn: metadataForSlug.gameEn || metadataForSlug.game,
    developer: metadataForSlug.developer,
    eventName: metadataForSlug.eventName,
    periodKst: metadataForSlug.eventPeriodKst,
  });
  const repaired = repairRequiredEntities(article, entities);
  if (repaired.repairs.length) {
    console.warn(`[publish-checklist] article=${articleId} ${repaired.repairs.join(" | ")}`);
    article = { ...repaired.article, tags_json: JSON.stringify(repaired.article.tags || []) };
    if (!dryRun) {
      await db.prepare("UPDATE articles SET title = ?, body_markdown = ?, tags_json = ?, slug = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(article.title, article.body_markdown, article.tags_json, article.slug || article.slug_en || null, articleId).run()
        .catch((err: any) => console.warn(`[publish-checklist] article=${articleId} 수리 저장 실패: ${String(err?.message || err)}`));
    }
  }
  const sourceText = [candidate?.title, candidate?.summary, candidate?.summary_ko].filter(Boolean).join("\n");
  /* 근거 없는 확장으로 막히면 사용자가 직접 고치지 않게 걸린
     문장만 결정적으로 제거하고 다시 검사한다. 최대 2회. */
  const expansionRepair = repairUnsupportedExpansion(article.body_markdown || "", sourceText);
  if (expansionRepair.repairs.length) {
    console.warn(`[publish-checklist] article=${articleId} ${expansionRepair.repairs.join(" | ")}`);
    article = { ...article, body_markdown: expansionRepair.body };
    if (!dryRun) {
      await db.prepare("UPDATE articles SET body_markdown = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(article.body_markdown, articleId).run()
        .catch((err: any) => console.warn(`[publish-checklist] article=${articleId} 확장 수리 저장 실패: ${String(err?.message || err)}`));
    }
  }
  const check = checkRawPublish(article, claimsRows.results || [], candidate?.topic || candidate?.title || "", [metadataForSlug.game || "", article.tags_json || ""].join(" "), {
    format: metadataForSlug.format,
    sourceWords: metadataForSlug.sourceWordCount,
    sourceText,
    entities,
  });
  if (!check.ok) {
    const reason = "발행 조건 미달: " + check.blockers.join(" ");
    console.warn(`[publish] article=${articleId} ${reason}`);
    throw Object.assign(new Error(reason), { status: 409, code: "raw_publish_blocked", blockers: check.blockers });
  }
  const slug = check.slug;
  if (slug !== article.slug) {
    console.warn(`[publish] article=${articleId} 슬러그 교정 ${article.slug} -> ${slug} (주제 불일치)`);
    if (!dryRun) await db.prepare("UPDATE articles SET slug = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(slug, articleId).run();
    article = { ...article, slug };
  }
  const duplicateSlug = await db.prepare("SELECT id FROM articles WHERE slug = ? AND id != ? AND status IN (\"published\", \"scheduled\") LIMIT 1").bind(slug, articleId).first();
  if (duplicateSlug) throw Object.assign(new Error("같은 슬러그의 발행·예약 기사가 이미 있습니다: " + slug), { status: 409, code: "duplicate_slug" });
  const contentHash = await articleContentHash(article);
  const duplicateContent = await db.prepare("SELECT article_id FROM publish_records WHERE content_hash = ? AND article_id != ? LIMIT 1").bind(contentHash, articleId).first();
  if (duplicateContent) throw Object.assign(new Error("같은 내용의 기사가 이미 발행되었습니다."), { status: 409, code: "duplicate_content" });
  const existingRecord = await db.prepare("SELECT * FROM publish_records WHERE article_id = ? AND content_hash = ? LIMIT 1").bind(articleId, contentHash).first();
  const filePath = "src/content/posts/" + slug + ".md";
  const markdown = buildMarkdown({ ...article, slug }, contentHash);
  if (dryRun) return { dryRun: true, articleId, slug, filePath, contentHash, markdown, rawCheck: check };
  if (!env.GITHUB_TOKEN) throw Object.assign(new Error("GITHUB_TOKEN 환경변수가 설정되지 않았습니다. contents 쓰기 권한이 있는 토큰을 Cloudflare Pages에 설정하세요."), { status: 503, code: "github_not_configured" });
  const repo = env.GITHUB_REPO || "Jeonhyeonmin/metaspec-kr";
  const branch = env.GITHUB_BRANCH || "main";
  const apiBase = "https://api.github.com/repos/" + repo + "/contents/" + filePath;
  const existingFile = await fetch(apiBase + "?ref=" + encodeURIComponent(branch), { headers: githubHeaders(env) });
  if (existingFile.status === 200) {
    const data: any = await existingFile.json().catch(() => ({}));
    const decoded = data?.content ? atob(String(data.content).replace(/\n/g, "")) : "";
    if (decoded.includes("editorialArticleId: " + articleId) && decoded.includes(contentHash)) {
      const social = await enqueueSocial(env, db, article, slug);
      const indexNow = await pingIndexNow(env, slug, article.category, db).catch((err: any) => ({ ok: false, error: String(err?.message || err) }));
      return { alreadyPublished: true, articleId, slug, filePath, contentHash, indexNow, ...social };
    }
    throw Object.assign(new Error("GitHub에 같은 경로의 파일이 이미 있어 덮어쓰지 않습니다: " + filePath), { status: 409, code: "file_exists" });
  }
  if (existingFile.status !== 404) throw new Error("GitHub 파일 확인 실패: " + existingFile.status);
  if (existingRecord) console.warn(`[publish] article=${articleId} 발행 기록은 있으나 GitHub 파일이 없어 다시 만듭니다: ${filePath}`);
  const bytes = new TextEncoder().encode(markdown); let binary = ""; for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192)); const encoded = btoa(binary);
  const created = await fetch(apiBase, {
    method: "PUT",
    headers: githubHeaders(env),
    body: JSON.stringify({ message: "publish: " + article.title, content: encoded, branch }),
  });
  const createdData: any = await created.json().catch(() => ({}));
  if (created.status === 422) throw Object.assign(new Error("GitHub 파일이 이미 존재해 덮어쓰지 않았습니다."), { status: 409, code: "file_exists" });
  if (!created.ok) throw new Error("GitHub 반영 실패 " + created.status + ": " + (createdData?.message || "unknown"));
  const commitSha = createdData?.commit?.sha || null;
  const commitUrl = createdData?.commit?.html_url || null;
  await db.prepare("INSERT OR IGNORE INTO publish_records (article_id, slug, file_path, content_hash, github_commit_sha, github_commit_url, status, published_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(articleId, slug, filePath, contentHash, commitSha, commitUrl, "published", actor).run();
  await db.prepare("UPDATE articles SET status = \"published\", published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(articleId).run();
  if (article.candidate_id) await db.prepare("UPDATE article_candidates SET status = \"published\", updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(article.candidate_id).run();
  /* 발행하면 무조건 X 모션 영상·인스타그램 게시 큐에 넣는다. 영상·카드는 배포 후
     생성되므로 지금 게시가 안 되면 큐가 남아 크론·관리자 접속 때 자동 게시된다. */
  const social = await enqueueSocial(env, db, article, slug);
  /* 검색엔진 알림 실패가 발행을 되돌리지는 않는다. 결과는
     응답과 로그에 남겨 다음 발행에서 확인할 수 있게 한다. */
  const indexNow = await pingIndexNow(env, slug, article.category, db).catch((err: any) => ({ ok: false, error: String(err?.message || err) }));
  return { published: true, ...social, indexNow, articleId, slug, filePath, contentHash, githubCommitSha: commitSha, githubCommitUrl: commitUrl, deploy: "GitHub main 커밋으로 Cloudflare Pages 배포가 시작됩니다.", rawCheck: check };
}
