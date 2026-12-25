/* Approved Article Publishing Pipeline (stage 6). Only approved + quality-gate-passed articles. */
import { slugify } from "../_lib";
import { articleContentHash, assertPublishable, runQualityGate } from "../quality-gate/_gate";
import { deterministicRepair } from "../_deterministic-repair";
import { frontmatterDataLines, parseArticleMetadata } from "../_data-features.js";
import { enqueueXPost, flushXQueue } from "./_x-post";
import { enqueueInstagramPost, flushInstagramQueue } from "./_instagram-post";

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

export function verifyApproval(article: any, reviews: any[]): { ok: boolean; reason?: string } {
  if (article?.status !== "approved") {
    return { ok: false, reason: "승인됨 상태의 기사만 발행할 수 있습니다. 현재 관리자 상태: " + article?.status + ". 상태를 승인됨으로 되돌린 뒤 발행하세요." };
  }
  const human = reviews.filter((r) => r.reviewer_type === "human");
  const latest = human[0];
  if (!latest || latest.decision !== "approved") {
    return { ok: false, reason: "최신 사람 검수 결정이 approved가 아닙니다." };
  }
  return { ok: true };
}

export async function ensurePublishTable(db: any) {
  await db.prepare("CREATE TABLE IF NOT EXISTS publish_records (id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL, slug TEXT NOT NULL, file_path TEXT NOT NULL, content_hash TEXT NOT NULL, github_commit_sha TEXT, github_commit_url TEXT, status TEXT NOT NULL DEFAULT \"published\", published_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(article_id, content_hash))").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS idx_publish_records_slug ON publish_records(slug)").run();
}

function githubHeaders(env: any) {
  return { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-editorial-admin" };
}

async function enqueueSocial(env: any, db: any, article: any, slug: string) {
  await enqueueXPost(db, article.id, slug, article.title, article.summary || article.subtitle || "", (() => { try { return JSON.parse(article.tags_json || "[]"); } catch { return []; } })()).catch(() => null);
  await enqueueInstagramPost(db, article, slug).catch(() => null);
  const xPost = await flushXQueue(env, db).catch(() => []);
  const instagramPost = await flushInstagramQueue(env, db).catch(() => []);
  return { xPost, instagramPost };
}

export async function publishArticle(env: any, db: any, articleId: number, actor: string, dryRun = false) {
  await ensurePublishTable(db);
  let article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) throw Object.assign(new Error("기사를 찾을 수 없습니다."), { status: 404, code: "not_found" });
  const reviewsRows = await db.prepare("SELECT * FROM editorial_reviews WHERE article_id = ? ORDER BY id DESC").bind(articleId).all();
  const approval = verifyApproval(article, reviewsRows.results || []);
  if (!approval.ok) throw Object.assign(new Error(approval.reason), { status: 409, code: "not_approved" });
  /* 발행 시점에도 결정적 수리 후 게이트를 다시 평가한다.
     승인 뒤 남은 기본기 차단(지표·출처·차트 등)은 수동 수정 없이
     시스템이 풀고, 사실 판정처럼 못 푸는 사유만 발행 오류로 남긴다.
     dryRun은 DB를 바꾸지 않는다. */
  if (!dryRun) {
    await deterministicRepair(db, articleId).catch(() => null);
    await runQualityGate(db, articleId, actor).catch(() => null);
    article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first() || article;
  }
  const gate = await assertPublishable(db, article);
  if (!gate.ok) throw Object.assign(new Error(gate.reason), { status: 409, code: "quality_gate_blocked" });
  const slug = slugify(article.slug || article.title);
  const duplicateSlug = await db.prepare("SELECT id FROM articles WHERE slug = ? AND id != ? AND status IN (\"published\", \"scheduled\") LIMIT 1").bind(slug, articleId).first();
  if (duplicateSlug) throw Object.assign(new Error("같은 슬러그의 발행·예약 기사가 이미 있습니다: " + slug), { status: 409, code: "duplicate_slug" });
  const contentHash = await articleContentHash(article);
  const duplicateContent = await db.prepare("SELECT article_id FROM publish_records WHERE content_hash = ? AND article_id != ? LIMIT 1").bind(contentHash, articleId).first();
  if (duplicateContent) throw Object.assign(new Error("같은 내용의 기사가 이미 발행되었습니다."), { status: 409, code: "duplicate_content" });
  const existingRecord = await db.prepare("SELECT * FROM publish_records WHERE article_id = ? AND content_hash = ? LIMIT 1").bind(articleId, contentHash).first();
  const filePath = "src/content/posts/" + slug + ".md";
  const markdown = buildMarkdown({ ...article, slug }, contentHash);
  if (dryRun) return { dryRun: true, articleId, slug, filePath, contentHash, markdown, qualityGate: gate.latest };
  if (existingRecord) {
    const social = await enqueueSocial(env, db, article, slug);
    return { alreadyPublished: true, articleId, slug, filePath, contentHash, record: existingRecord, ...social };
  }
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
      return { alreadyPublished: true, articleId, slug, filePath, contentHash, ...social };
    }
    throw Object.assign(new Error("GitHub에 같은 경로의 파일이 이미 있어 덮어쓰지 않습니다: " + filePath), { status: 409, code: "file_exists" });
  }
  if (existingFile.status !== 404) throw new Error("GitHub 파일 확인 실패: " + existingFile.status);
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
  return { published: true, ...social, articleId, slug, filePath, contentHash, githubCommitSha: commitSha, githubCommitUrl: commitUrl, deploy: "GitHub main 커밋으로 Cloudflare Pages 배포가 시작됩니다.", qualityGate: gate.latest };
}
