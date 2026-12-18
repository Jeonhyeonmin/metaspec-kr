/* 홈페이지 발행 기사(src/content/posts/*.md) 관리.
   편집 DB 초안과 달리 실제 사이트 기사는 GitHub 파일이 원본이다.
   목록은 빌드 시점 컬렉션으로 보여주고, 수정·삭제·상태 변경은
   GitHub Contents API로 파일에 반영해 재배포로 사이트에 적용한다. */
import { authorize, cleanString, fail, isResponse, json, readJson, serverError } from "./_lib";

const CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"];
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

function gh(env: any) {
  if (!env.GITHUB_TOKEN) return null;
  const repo = env.GITHUB_REPO || "Jeonhyeonmin/metaspec-kr";
  const branch = env.GITHUB_BRANCH || "main";
  return {
    branch,
    base: "https://api.github.com/repos/" + repo + "/contents/",
    headers: { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-editorial-admin" },
  };
}
function decodeB64(b64: string): string {
  const bin = atob(String(b64).replace(/\n/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
function encodeB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
async function fetchFile(env: any, slug: string) {
  const g = gh(env);
  if (!g) throw Object.assign(new Error("GitHub 연동이 설정되지 않아 홈페이지 기사를 수정할 수 없습니다."), { status: 503 });
  const path = "src/content/posts/" + slug + ".md";
  const res = await fetch(g.base + path + "?ref=" + encodeURIComponent(g.branch), { headers: g.headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("GitHub 파일 조회 실패: " + res.status);
  const data: any = await res.json();
  return { g, path, sha: data.sha, text: decodeB64(data.content || "") };
}
function splitFrontmatter(text: string) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { fm: "", body: text };
  return { fm: m[1], body: m[2] };
}
function fmValue(fm: string, field: string): string {
  const m = fm.match(new RegExp("^" + field + ":\\s*(.+)$", "m"));
  if (!m) return "";
  let v = m[1].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    try { v = JSON.parse(v.replace(/^'/, '"').replace(/'$/, '"')); } catch { v = v.slice(1, -1); }
  }
  return v;
}
function setFm(fm: string, field: string, rawValue: string): string {
  const line = field + ": " + rawValue;
  const re = new RegExp("^" + field + ":.*$", "m");
  return re.test(fm) ? fm.replace(re, line) : (fm ? fm + "\n" + line : line);
}
function parsePost(slug: string, text: string) {
  const { fm, body } = splitFrontmatter(text);
  let tags: string[] = [];
  try { tags = JSON.parse(fmValue(fm, "tags") || "[]"); } catch { tags = fmValue(fm, "tags").replace(/^\[|\]$/g, "").split(",").map((t) => t.trim().replace(/^"|"$/g, "")).filter(Boolean); }
  return {
    slug, title: fmValue(fm, "title"), description: fmValue(fm, "description"),
    category: fmValue(fm, "category"), status: fmValue(fm, "status") || "published",
    pubDate: fmValue(fm, "pubDate"), tags, body: body.trim(),
  };
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const slug = cleanString(new URL(context.request.url).searchParams.get("slug"), 160);
    if (!SLUG_RE.test(slug)) return fail(400, "invalid_slug", "기사 주소가 올바르지 않습니다.");
    const file = await fetchFile(context.env, slug);
    if (!file) return fail(404, "not_found", "홈페이지에서 해당 기사를 찾을 수 없습니다.");
    return json({ ok: true, post: parsePost(slug, file.text) });
  } catch (error: any) { return error?.status ? fail(error.status, "site_post_error", error.message) : serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const body = await readJson(context.request);
    const action = cleanString(body?.action, 20);
    const session = await authorize(context, { minRole: action === "update" ? "editor" : "admin" });
    if (isResponse(session)) return session;
    const slug = cleanString(body?.slug, 160);
    if (!SLUG_RE.test(slug)) return fail(400, "invalid_slug", "기사 주소가 올바르지 않습니다.");
    const file = await fetchFile(context.env, slug);
    if (!file) return fail(404, "not_found", "홈페이지에서 해당 기사를 찾을 수 없습니다.");
    const { g, path, sha } = file;

    if (action === "delete") {
      if (body?.confirm !== true) return fail(400, "confirm_required", "삭제 확인이 필요합니다.");
      const res = await fetch(g.base + path, { method: "DELETE", headers: g.headers, body: JSON.stringify({ message: "admin: 홈페이지 기사 삭제 " + slug, sha, branch: g.branch }) });
      if (!res.ok) { const d: any = await res.json().catch(() => ({})); throw new Error("GitHub 삭제 실패 " + res.status + ": " + (d?.message || "")); }
      return json({ ok: true, deleted: slug, note: "삭제가 반영됐습니다. 재배포 후 홈페이지에서 사라집니다." });
    }

    let { fm, body: oldBody } = splitFrontmatter(file.text);
    let newBody = oldBody;
    if (action === "status") {
      const requested = cleanString(body?.status, 30);
      const status = requested === "unpublished" ? "pending_review" : requested;
      if (!["published", "pending_review"].includes(status)) return fail(400, "invalid_status", "상태는 발행됨 또는 비공개만 가능합니다.");
      fm = setFm(fm, "status", JSON.stringify(status));
    } else if (action === "update") {
      const oldTitle = fmValue(fm, "title");
      const title = cleanString(body?.title, 300);
      if (!title) return fail(400, "invalid_title", "제목이 필요합니다.");
      fm = setFm(fm, "title", JSON.stringify(title));
      if (body?.description !== undefined) fm = setFm(fm, "description", JSON.stringify(cleanString(body.description, 500)));
      if (body?.category !== undefined && CATEGORIES.includes(body.category)) fm = setFm(fm, "category", JSON.stringify(body.category));
      if (Array.isArray(body?.tags)) fm = setFm(fm, "tags", JSON.stringify(body.tags.map((t: unknown) => cleanString(t, 50)).filter(Boolean).slice(0, 10)));
      fm = setFm(fm, "updatedDate", new Date().toISOString());
      /* 발행 후 수정은 조용히 덮어쓰지 않는다. correctionLog에
         날짜·변경 전후·사유를 남겨 기사와 /corrections/에 공개한다. */
      {
        let log: any[] = [];
        try { log = JSON.parse(fmValue(fm, "correctionLog") || "[]"); } catch { log = []; }
        if (!Array.isArray(log)) log = [];
        const corr = body?.correction && typeof body.correction === "object" ? body.correction : {};
        log.push({
          date: new Date().toISOString().slice(0, 10),
          target: cleanString(corr.target, 120) || "기사 내용",
          before: cleanString(corr.before, 300) || oldTitle,
          after: cleanString(corr.after, 300) || title,
          reason: cleanString(corr.reason, 300) || "발행 후 내용 수정",
        });
        fm = setFm(fm, "correctionLog", JSON.stringify(log.slice(-20)));
      }
      if (typeof body?.body === "string" && body.body.trim()) newBody = "\n" + body.body.trim() + "\n";
    } else {
      return fail(400, "invalid_action", "알 수 없는 작업입니다.");
    }
    const text = "---\n" + fm + "\n---\n" + (newBody.startsWith("\n") ? newBody : "\n" + newBody);
    const res = await fetch(g.base + path, { method: "PUT", headers: g.headers, body: JSON.stringify({ message: "admin: 홈페이지 기사 " + (action === "status" ? "상태 변경 " : "수정 ") + slug, content: encodeB64(text), sha, branch: g.branch }) });
    if (!res.ok) { const d: any = await res.json().catch(() => ({})); throw new Error("GitHub 반영 실패 " + res.status + ": " + (d?.message || "")); }
    return json({ ok: true, slug, note: "반영됐습니다. 재배포 후 홈페이지에 적용됩니다." });
  } catch (error: any) { return error?.status ? fail(error.status, "site_post_error", error.message) : serverError(error); }
}
