/* Automation Operations (stage 7): collection, dedupe, retry, cost, metrics. Publishing stays operator-only. */
export function canonicalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of Array.from(url.searchParams.keys())) {
      if (key.startsWith("utm_") || ["fbclid", "gclid", "ref"].includes(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase();
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch (e) { return String(raw || "").trim(); }
}

export function normalizeTitle(title: string): string {
  return String(title || "").toLowerCase().replace(/[^a-z0-9\uAC00-\uD7A3\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function titleSimilarity(a: string, b: string): number {
  const setA = new Set(normalizeTitle(a).split(" ").filter(Boolean));
  const setB = new Set(normalizeTitle(b).split(" ").filter(Boolean));
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function decodeXml(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, String.fromCharCode(34)).replace(/&#39;|&apos;/g, String.fromCharCode(39)).replace(/<[^>]+>/g, "").trim();
}

export interface FeedItem { title: string; url: string; summary: string; publishedAt: string | null; }

export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks.slice(0, 100)) {
    const pick = (tag: string) => {
      const match = block.match(new RegExp("<" + tag + "[^>]*>([\\s\\S]*?)</" + tag + ">", "i"));
      return match ? decodeXml(match[1]) : "";
    };
    let url = pick("link");
    if (!url) {
      const href = block.match(/<link[^>]+href=["]([^\"]+)["]/i);
      url = href ? href[1] : "";
    }
    const title = pick("title");
    if (!title || !/^https?:\/\//.test(url)) continue;
    items.push({ title: title.slice(0, 300), url, summary: (pick("description") || pick("summary") || pick("content")).slice(0, 2000), publishedAt: pick("pubDate") || pick("published") || pick("updated") || null });
  }
  return items;
}

export async function fetchWithRetry(url: string, attempts = 3, fetchFn: typeof fetch = fetch): Promise<{ response: Response; attemptsUsed: number }> {
  let lastError: any = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchFn(url, { headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspec-kr.pages.dev)" } });
      if (response.ok) return { response, attemptsUsed: attempt };
      lastError = new Error("HTTP " + response.status);
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) { lastError = error; }
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 300 * Math.pow(2, attempt - 1)));
  }
  throw lastError || new Error("fetch failed");
}

export async function ensureOpsTables(db: any) {
  await db.prepare("CREATE TABLE IF NOT EXISTS ops_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_type TEXT NOT NULL, status TEXT NOT NULL, idempotency_key TEXT UNIQUE, actor TEXT, collected INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER, metadata_json TEXT, error_message TEXT, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS cost_records (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_run_id INTEGER, agent_name TEXT, model TEXT, prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, estimated_cost_usd REAL NOT NULL DEFAULT 0, rate_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
}

export function estimateCostUsd(env: any, usage: any): { promptTokens: number; completionTokens: number; totalTokens: number; estimatedCostUsd: number; rateNote: string } {
  const promptTokens = Number(usage?.promptTokenCount || usage?.prompt_tokens || 0);
  const completionTokens = Number(usage?.candidatesTokenCount || usage?.completion_tokens || 0);
  const totalTokens = Number(usage?.totalTokenCount || promptTokens + completionTokens);
  const inputRate = Number(env?.GEMINI_INPUT_COST_PER_1M || 0);
  const outputRate = Number(env?.GEMINI_OUTPUT_COST_PER_1M || 0);
  const estimatedCostUsd = (promptTokens / 1000000) * inputRate + (completionTokens / 1000000) * outputRate;
  return { promptTokens, completionTokens, totalTokens, estimatedCostUsd, rateNote: inputRate || outputRate ? "env rates per 1M tokens" : "rates not configured; tokens only" };
}

export async function collectCandidates(db: any, actor: string, force = false) {
  await ensureOpsTables(db);
  const started = Date.now();
  const hourBucket = new Date().toISOString().slice(0, 13);
  const idempotencyKey = "collect:" + hourBucket;
  if (!force) {
    const recentFailures = await db.prepare("SELECT COUNT(*) AS count FROM ops_runs WHERE run_type = \"collect\" AND status = \"failed\" AND started_at >= datetime(\"now\", \"-1 hour\")").first();
    if ((recentFailures?.count || 0) >= 3) throw Object.assign(new Error("최근 1시간 내 수집 실패가 3회 이상이라 자동 수집을 잠시 중단합니다. force로 재시도할 수 있습니다."), { status: 503, code: "circuit_open" });
    const existing = await db.prepare("SELECT * FROM ops_runs WHERE idempotency_key = ? AND status = \"succeeded\"").bind(idempotencyKey).first();
    if (existing) return { skipped: true, reason: "같은 시간대 수집이 이미 완료되었습니다.", runId: existing.id };
  }
  const insertedRun = await db.prepare("INSERT OR IGNORE INTO ops_runs (run_type, status, idempotency_key, actor) VALUES (?, ?, ?, ?)").bind("collect", "running", force ? idempotencyKey + ":" + Date.now() : idempotencyKey, actor).run();
  const runId = insertedRun.meta?.last_row_id || null;
  let collected = 0; let duplicates = 0; let failures = 0;
  const sourceResults: any[] = [];
  try {
    const sourcesRows = await db.prepare("SELECT * FROM sources WHERE is_active = 1 AND feed_url IS NOT NULL AND feed_url != \"\"").all();
    const sources = sourcesRows.results || [];
    const existingRows = await db.prepare("SELECT id, source_id, title, canonical_url, content_hash FROM article_candidates ORDER BY id DESC LIMIT 500").all();
    const existing = existingRows.results || [];
    const seenCanonical = new Set(existing.map((r: any) => r.canonical_url));
    const seenHash = new Set(existing.map((r: any) => r.content_hash));
    for (const source of sources) {
      try {
        const fetched = await fetchWithRetry(source.feed_url, 3);
        const xml = await fetched.response.text();
        const items = parseFeed(xml);
        let sourceCollected = 0; let sourceDuplicates = 0;
        for (const item of items) {
          const canonical = canonicalizeUrl(item.url);
          const hash = await sha256Hex(normalizeTitle(item.title) + "|" + canonical);
          const similar = existing.some((r: any) => titleSimilarity(r.title, item.title) >= 0.85);
          if (seenCanonical.has(canonical) || seenHash.has(hash) || similar) { duplicates += 1; sourceDuplicates += 1; continue; }
          // 같은 주제를 다룬 다른 출처가 이미 있으면 교차 출처 후보로 높이고,
          // 단일 해외 기사뿐이면 번역 복사가 되지 않게 우선순위를 낮춘다.
          const cross = existing.filter((r: any) => r.source_id !== source.id && titleSimilarity(r.title, item.title) >= 0.3);
          const priority = cross.length ? Math.min(95, 55 + cross.length * 12) : 35;
          await db.prepare("INSERT INTO article_candidates (source_id, title, url, canonical_url, content_hash, summary, status, priority, source_published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(source.id, item.title, item.url, canonical, hash, item.summary || null, "discovered", priority, item.publishedAt).run();
          for (const other of cross) {
            if (other.id) await db.prepare("UPDATE article_candidates SET priority = MIN(95, MAX(priority, 67)), updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(other.id).run().catch(() => {});
          }
          seenCanonical.add(canonical); seenHash.add(hash); existing.push({ id: null, source_id: source.id, title: item.title, canonical_url: canonical, content_hash: hash });
          collected += 1; sourceCollected += 1;
        }
        sourceResults.push({ source: source.name, attempts: fetched.attemptsUsed, items: items.length, collected: sourceCollected, duplicates: sourceDuplicates });
      } catch (error: any) {
        failures += 1;
        sourceResults.push({ source: source.name, error: String(error?.message || error).slice(0, 300) });
      }
    }
    const status = failures && !collected && sources.length ? "failed" : "succeeded";
    if (runId) await db.prepare("UPDATE ops_runs SET status = ?, collected = ?, duplicates = ?, failures = ?, duration_ms = ?, metadata_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, collected, duplicates, failures, Date.now() - started, JSON.stringify({ sources: sourceResults }), runId).run();
    return { runId, status, collected, duplicates, failures, sources: sourceResults, durationMs: Date.now() - started, note: sources.length ? undefined : "활성 RSS 출처가 없습니다. Operations 화면에서 출처를 추가하세요." };
  } catch (error: any) {
    if (runId) await db.prepare("UPDATE ops_runs SET status = \"failed\", error_message = ?, duration_ms = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind(String(error?.message || error).slice(0, 1000), Date.now() - started, runId).run().catch(() => {});
    throw error;
  }
}

export async function dedupeScan(db: any) {
  const rows = await db.prepare("SELECT id, title, canonical_url, content_hash, status FROM article_candidates ORDER BY id DESC LIMIT 500").all();
  const candidates = rows.results || [];
  const groups: any[] = [];
  const used = new Set<number>();
  for (let i = 0; i < candidates.length; i += 1) {
    if (used.has(candidates[i].id)) continue;
    const group = [candidates[i]];
    for (let j = i + 1; j < candidates.length; j += 1) {
      const sameUrl = candidates[i].canonical_url && candidates[i].canonical_url === candidates[j].canonical_url;
      const sameHash = candidates[i].content_hash && candidates[i].content_hash === candidates[j].content_hash;
      if (sameUrl || sameHash || titleSimilarity(candidates[i].title, candidates[j].title) >= 0.85) { group.push(candidates[j]); used.add(candidates[j].id); }
    }
    if (group.length > 1) groups.push(group.map((c: any) => ({ id: c.id, title: c.title, status: c.status })));
  }
  return { scanned: candidates.length, duplicateGroups: groups };
}
