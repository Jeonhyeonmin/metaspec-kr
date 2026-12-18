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

export function titleTokenSet(title: string): Set<string> {
  return new Set(normalizeTitle(title).split(" ").filter(Boolean));
}

export function titleSimilaritySets(setA: Set<string>, setB: Set<string>): number {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

export function titleSimilarity(a: string, b: string): number {
  return titleSimilaritySets(titleTokenSet(a), titleTokenSet(b));
}

/* 주제 단위 중복 판정. 제목 유사도(Jaccard) 0.85만으로는
   "The Steam Winter Sale returns for 2026"와 "Steam Winter Sale 2026
   is live - here's our picks for under £10"처럼 표현만 다른 같은
   주제가 통과했고, 교차 출처 가산점까지 받아 겨울 할인 후보가
   연속으로 뽑혔다. 핵심 토큰만 남긴 뒤 작은 쪽 기준 포함률로
   같은 주제인지 본다. */
const TOPIC_STOPWORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "for", "of", "to", "in", "on", "at", "by", "with", "from", "and", "or", "as", "it", "its", "this", "that", "here", "heres", "our", "your", "you", "we", "now", "live", "returns", "return", "back", "new", "latest", "best", "top", "picks", "pick", "under", "over", "more", "than", "after", "before", "will", "has", "have", "had", "get", "gets", "got", "just", "all", "every", "how", "why", "what", "when",
  "시작", "개최", "공개", "발표", "추천", "모음", "이하", "이상", "올해", "이번", "최신", "새로운", "관련", "위한", "통해", "대해", "에서", "으로", "까지", "부터",
]);
const TOPIC_SYNONYMS: Record<string, string> = {
  "스팀": "steam", "겨울": "winter", "여름": "summer", "봄": "spring", "가을": "autumn", "할인": "sale", "세일": "sale", "출시": "release", "업데이트": "update", "패치": "patch", "판매": "sales", "매출": "revenue", "동접": "concurrent", "유출": "leak", "루머": "rumor", "가격": "price", "무료": "free", "닌텐도": "nintendo", "플레이스테이션": "playstation", "엑스박스": "xbox",
};

export function topicTokens(title: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of normalizeTitle(title).split(" ").filter(Boolean)) {
    const token = TOPIC_SYNONYMS[raw] || raw;
    if (TOPIC_STOPWORDS.has(raw) || TOPIC_STOPWORDS.has(token)) continue;
    if (/^(19|20)\d{2}$/.test(token)) continue; /* 연도는 주제를 가르지 않는다 */
    if (token.length < 2 && !/^\d$/.test(token)) continue;
    tokens.add(token);
  }
  return tokens;
}

export function isSameTopicSets(setA: Set<string>, setB: Set<string>): boolean {
  if (!setA.size || !setB.size) return false;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  if (intersection < 2) return false;
  const containment = intersection / Math.min(setA.size, setB.size);
  return containment >= 0.6 || (intersection >= 3 && containment >= 0.5);
}

export function isSameTopic(a: string, b: string): boolean {
  return isSameTopicSets(topicTokens(a), topicTokens(b));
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
  /* 큰 피드(수백 KB)를 통째로 정규식 파싱하면 CPU 한도에 걸린다.
     최신 항목은 앞에 있으므로 앞부분만 본다. */
  const blocks = String(xml || "").slice(0, 600000).match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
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

export async function fetchWithRetry(url: string, attempts = 2, fetchFn: typeof fetch = fetch, timeoutMs = 8000): Promise<{ response: Response; attemptsUsed: number }> {
  let lastError: any = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      /* 시간 제한이 없으면 느린 피드 하나가 수집 전체를 붙잡고,
         플랫폼이 요청을 죽이면 기록이 "실행 중"으로 굳는다. */
      const response = await fetchFn(url, { headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspec-kr.pages.dev)" }, signal: AbortSignal.timeout(timeoutMs) });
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

/* 플랫폼이 수집 요청을 중간에 죽이면(CPU·시간 한도) catch가 돌지 않아
   기록이 "실행 중"으로 영원히 남는다. 오래 멈춘 기록은 실패로 정리한다. */
export async function reapStaleCollectRuns(db: any) {
  await ensureOpsTables(db);
  await db.prepare("UPDATE ops_runs SET status = \"failed\", error_message = \"수집이 중단돼 자동 정리했습니다. 다시 수집해 주세요.\", finished_at = CURRENT_TIMESTAMP WHERE run_type = \"collect\" AND status = \"running\" AND started_at < datetime(\"now\", \"-3 minutes\")").run().catch(() => {});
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


/* 기본 수집 출처. 예전에는 운영 DB에 손으로 넣은 유로게이머 한 곳에
   사실상 의존해 후보가 단일 매체 번역으로 기울었다. 수집 때마다
   없는 출처만 채워 넣으므로(idempotent) 운영자가 끈 출처는 되살리지
   않는다. 공식 블로그(PlayStation·Xbox·Steam)는 1차 출처라 신뢰도를
   높게 둬, 같은 이슈면 2차 보도보다 공식 발표가 후보의 기준이 된다. */
export const DEFAULT_FEED_SOURCES = [
  { name: "Eurogamer", domain: "eurogamer.net", feedUrl: "https://www.eurogamer.net/feed", reliability: 0.85, language: "en" },
  { name: "IGN", domain: "ign.com", feedUrl: "https://feeds.ign.com/ign/all", reliability: 0.8, language: "en" },
  { name: "Polygon", domain: "polygon.com", feedUrl: "https://www.polygon.com/rss/index.xml", reliability: 0.8, language: "en" },
  { name: "GameSpot", domain: "gamespot.com", feedUrl: "https://www.gamespot.com/feeds/mashup/", reliability: 0.8, language: "en" },
  { name: "PC Gamer", domain: "pcgamer.com", feedUrl: "https://www.pcgamer.com/rss/", reliability: 0.85, language: "en" },
  { name: "Rock Paper Shotgun", domain: "rockpapershotgun.com", feedUrl: "https://www.rockpapershotgun.com/feed", reliability: 0.8, language: "en" },
  { name: "VG247", domain: "vg247.com", feedUrl: "https://www.vg247.com/feed", reliability: 0.75, language: "en" },
  { name: "GamesRadar+", domain: "gamesradar.com", feedUrl: "https://www.gamesradar.com/rss/", reliability: 0.75, language: "en" },
  { name: "Kotaku", domain: "kotaku.com", feedUrl: "https://kotaku.com/rss", reliability: 0.7, language: "en" },
  { name: "GamesIndustry.biz", domain: "gamesindustry.biz", feedUrl: "https://www.gamesindustry.biz/feed", reliability: 0.9, language: "en" },
  { name: "Gematsu", domain: "gematsu.com", feedUrl: "https://www.gematsu.com/feed", reliability: 0.85, language: "en" },
  { name: "Siliconera", domain: "siliconera.com", feedUrl: "https://www.siliconera.com/feed/", reliability: 0.75, language: "en" },
  { name: "Automaton", domain: "automaton-media.com", feedUrl: "https://automaton-media.com/en/feed/", reliability: 0.75, language: "en" },
  { name: "Nintendo Life", domain: "nintendolife.com", feedUrl: "https://www.nintendolife.com/feeds/latest", reliability: 0.8, language: "en" },
  { name: "Push Square", domain: "pushsquare.com", feedUrl: "https://www.pushsquare.com/feeds/latest", reliability: 0.8, language: "en" },
  { name: "Pure Xbox", domain: "purexbox.com", feedUrl: "https://www.purexbox.com/feeds/latest", reliability: 0.8, language: "en" },
  { name: "PlayStation Blog", domain: "blog.playstation.com", feedUrl: "https://blog.playstation.com/feed/", reliability: 0.95, language: "en" },
  { name: "Xbox Wire", domain: "news.xbox.com", feedUrl: "https://news.xbox.com/en-us/feed/", reliability: 0.95, language: "en" },
  { name: "Steam 공식 뉴스", domain: "store.steampowered.com", feedUrl: "https://store.steampowered.com/feeds/news/collection/featured/", reliability: 0.95, language: "ko" },
  { name: "인벤", domain: "inven.co.kr", feedUrl: "https://webzine.inven.co.kr/news/rss.php", reliability: 0.8, language: "ko" },
  { name: "디스이즈게임", domain: "thisisgame.com", feedUrl: "https://www.thisisgame.com/main/RSS.php", reliability: 0.8, language: "ko" },
];

export async function ensureDefaultSources(db: any) {
  let added = 0;
  const existingRows = await db.prepare("SELECT name, domain, feed_url, canonical_url FROM sources").all().catch(() => ({ results: [] }));
  const existing = existingRows.results || [];
  const known = new Set<string>();
  for (const row of existing) {
    for (const value of [row.feed_url, row.canonical_url]) if (value) known.add(String(value).replace(/\/+$/, ""));
    if (row.domain) known.add("domain:" + String(row.domain).replace(/^www\./, ""));
    if (row.name) known.add("name:" + String(row.name).toLowerCase());
  }
  for (const source of DEFAULT_FEED_SOURCES) {
    if (known.has(source.feedUrl.replace(/\/+$/, "")) || known.has("domain:" + source.domain) || known.has("name:" + source.name.toLowerCase())) continue;
    try {
      await db.prepare("INSERT OR IGNORE INTO sources (name, publisher, base_url, canonical_url, domain, feed_url, source_type, language, reliability_score, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)")
        .bind(source.name, source.name, "https://" + source.domain, source.feedUrl, source.domain, source.feedUrl, "rss", source.language, source.reliability).run();
      added += 1;
    } catch { /* 출처 하나가 막혀도 수집 전체를 죽이지 않는다. */ }
  }
  return added;
}

export async function collectCandidates(db: any, actor: string, force = false, options: { feedTimeoutMs?: number; concurrency?: number } = {}) {
  await reapStaleCollectRuns(db);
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
    await ensureDefaultSources(db);
    const sourcesRows = await db.prepare("SELECT * FROM sources WHERE is_active = 1 AND feed_url IS NOT NULL AND feed_url != \"\"").all();
    const sources = sourcesRows.results || [];
    let existingRows: any;
    try {
      existingRows = await db.prepare("SELECT id, source_id, title, title_ko, status, canonical_url, content_hash FROM article_candidates ORDER BY id DESC LIMIT 500").all();
    } catch {
      existingRows = await db.prepare("SELECT id, source_id, title, canonical_url, content_hash FROM article_candidates ORDER BY id DESC LIMIT 500").all();
    }
    const existing = existingRows.results || [];
    /* 최근 후보 30건과 같은 주제는 제목 표현이 달라도 중복으로 막는다.
       발행·초안·검토 중 어느 상태든 최근에 다룬 주제면 다음 수집은
       다른 주제를 골라야 한다. */
    const recentTopics = existing.slice(0, 30);
    let topicDuplicates = 0;
    const seenCanonical = new Set(existing.map((r: any) => r.canonical_url));
    const seenHash = new Set(existing.map((r: any) => r.content_hash));
    /* 수집 한 번에 후보는 1건만. 전체 피드를 모아 교차 출처·이슈성·
       데이터 각도·신뢰도로 점수를 매기고 가장 좋은 1건만 등록한다. */
    const pool: any[] = [];
    /* 기존 후보 토큰은 한 번만 만든다. 예전에는 피드 항목마다 기존
       후보 500건의 제목을 다시 토큰화해 CPU 한도에 걸렸고, 플랫폼이
       요청을 죽이면 화면에는 정체불명 "외부 서비스 오류"만 떴다. */
    const existingTitleSets = existing.map((r: any) => titleTokenSet(r.title));
    const recentTopicSets = recentTopics.flatMap((r: any) => [topicTokens(r.title), ...(r.title_ko ? [topicTokens(r.title_ko)] : [])]);
    /* 출처를 병렬로 받는다. 순차 수집은 21곳 기준 수십 초가 걸리고
       느린 피드 하나가 전체를 붙잡는다. 동시성은 하위 요청 한도를
       넘지 않게 제한한다. */
    const processSource = async (source: any) => {
      const entries: any[] = [];
      try {
        const fetched = await fetchWithRetry(source.feed_url, 2, fetch, options.feedTimeoutMs || 8000);
        const items = parseFeed(await fetched.response.text());
        let sourceDuplicates = 0; let sourceTopicDuplicates = 0;
        for (const item of items.slice(0, 25)) {
          const canonical = canonicalizeUrl(item.url);
          const hash = await sha256Hex(normalizeTitle(item.title) + "|" + canonical);
          const titleSet = titleTokenSet(item.title);
          const topicSet = topicTokens(item.title);
          const similar = existingTitleSets.some((set: Set<string>) => titleSimilaritySets(set, titleSet) >= 0.85);
          const sameTopic = !similar && recentTopicSets.some((set: Set<string>) => isSameTopicSets(set, topicSet));
          if (seenCanonical.has(canonical) || seenHash.has(hash) || similar || sameTopic) { sourceDuplicates += 1; if (sameTopic) sourceTopicDuplicates += 1; continue; }
          entries.push({ source, item, canonical, hash, titleSet, topicSet });
        }
        return { entries, duplicates: sourceDuplicates, topicDuplicates: sourceTopicDuplicates, result: { source: source.name, attempts: fetched.attemptsUsed, items: items.length, collected: 0, duplicates: sourceDuplicates } };
      } catch (error: any) {
        return { entries, duplicates: 0, topicDuplicates: 0, failed: true, result: { source: source.name, error: String(error?.message || error).slice(0, 300) } };
      }
    };
    const concurrency = Math.max(1, Math.min(10, options.concurrency || 7));
    for (let i = 0; i < sources.length; i += concurrency) {
      const batch = await Promise.all(sources.slice(i, i + concurrency).map(processSource));
      for (const part of batch) {
        pool.push(...part.entries);
        duplicates += part.duplicates;
        topicDuplicates += part.topicDuplicates;
        if ((part as any).failed) failures += 1;
        sourceResults.push(part.result);
      }
    }
    const dataWords = /(sales|sold|million|billion|concurrent|players|revenue|price|discount|%|record|chart|steam|review score|metacritic|fps|performance|benchmark|update|patch|release date|delay|leak|announc)/i;
    const scored = pool.map((entry) => {
      const crossSources = new Set<string>();
      /* 교차 출처는 이번 수집 풀 안에서만 센다. 이미 뽑힌 후보와
         비슷하다는 이유로 가산점을 주면 같은 주제가 계속 이긴다. */
      for (const other of pool) {
        if (other.source.id !== entry.source.id && (isSameTopicSets(other.topicSet, entry.topicSet) || titleSimilaritySets(other.titleSet, entry.titleSet) >= 0.3)) crossSources.add(String(other.source.id));
      }
      const cross = crossSources.size;
      const reliability = Number(entry.source.reliability_score ?? 0.5);
      const text = entry.item.title + " " + (entry.item.summary || "");
      const dataAngle = (text.match(/\d/g) || []).length >= 2 || dataWords.test(text) ? 1 : 0;
      const summaryScore = Math.min(1, String(entry.item.summary || "").length / 400);
      const published = entry.item.publishedAt ? Date.parse(entry.item.publishedAt) : NaN;
      const ageHours = Number.isFinite(published) ? Math.max(0, (Date.now() - published) / 3600000) : 72;
      const recency = Math.max(0, 1 - ageHours / 96);
      /* 교차 출처 가산점은 3곳까지만. 상한이 없으면 온 매체가
         다루는 한 주제(겨울 할인 등)가 점수를 독식한다. */
      const score = Math.min(cross, 3) * 12 + reliability * 25 + dataAngle * 15 + summaryScore * 10 + recency * 10;
      return { ...entry, cross, score };
    }).sort((a, b) => b.score - a.score);
    let selected: any = null;
    if (scored.length) {
      const best = scored[0];
      const priority = Math.min(95, Math.max(35, Math.round(best.score)));
      /* 교차 출처 원문을 후보에 함께 저장한다. 예전에는 수집 풀에서
         점수만 매기고 버려서, 초안 단계가 단일 매체 재료만 받았다.
         이제 같은 이슈를 다룬 다른 매체 링크·요약이 후보에 남아
         조사 단계가 보도 차이를 대조하는 메타스펙 독립 분석이 된다. */
      const crossItems: any[] = [];
      const crossSeen = new Set<string>();
      for (const other of pool) {
        if (other.source.id === best.source.id || crossSeen.has(String(other.source.id))) continue;
        if (!isSameTopicSets(other.topicSet, best.topicSet) && titleSimilaritySets(other.titleSet, best.titleSet) < 0.3) continue;
        crossSeen.add(String(other.source.id));
        crossItems.push({ title: other.item.title, url: other.item.url, source_name: other.source.name, summary: String(other.item.summary || "").slice(0, 600) });
        if (crossItems.length >= 4) break;
      }
      const independentAngle = crossItems.length
        ? "메타스펙 독립 분석: 같은 이슈를 다룬 출처 " + (crossItems.length + 1) + "곳(" + [best.source.name, ...crossItems.map((c) => c.source_name)].join(", ") + ")의 보도 차이를 대조하고, 교차 확인된 사실과 한쪽 주장만 있는 내용을 나눈 뒤 수치·일정·플랫폼 지표를 표로 검증해 한국 독자 판단으로 연결한다. 단일 매체 번역이 아니라 메타스펙이 직접 분석한 뉴스로 쓴다. 해외 통화·가격 기준(10파운드 이하 등)은 한국 독자 기준 원화 구간으로 바꿔 쓰고, 한국 스토어 가격과 한국 적용 여부를 우선 확인한다."
        : null;
      let inserted: any;
      try {
        inserted = await db.prepare("INSERT INTO article_candidates (source_id, title, url, canonical_url, content_hash, summary, status, priority, source_published_at, cross_source_count, cross_sources_json, analysis_angle) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(best.source.id, best.item.title, best.item.url, best.canonical, best.hash, best.item.summary || null, "discovered", priority, best.item.publishedAt, crossItems.length + 1, crossItems.length ? JSON.stringify(crossItems) : null, independentAngle).run();
      } catch {
        /* 교차 출처 컬럼이 아직 없는 DB에서는 기존 형태로 넣는다. */
        inserted = await db.prepare("INSERT INTO article_candidates (source_id, title, url, canonical_url, content_hash, summary, status, priority, source_published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(best.source.id, best.item.title, best.item.url, best.canonical, best.hash, best.item.summary || null, "discovered", priority, best.item.publishedAt).run();
      }
      collected = 1;
      selected = { id: inserted.meta?.last_row_id || null, title: best.item.title, source: best.source.name, score: Math.round(best.score), crossSources: crossItems.length, crossSourceNames: crossItems.map((c: any) => c.source_name), independentAnalysis: crossItems.length > 0, considered: scored.length };
      const row = sourceResults.find((r) => r.source === best.source.name);
      if (row) row.collected = 1;
    }
    const status = failures && !collected && sources.length ? "failed" : "succeeded";
    if (runId) await db.prepare("UPDATE ops_runs SET status = ?, collected = ?, duplicates = ?, failures = ?, duration_ms = ?, metadata_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, collected, duplicates, failures, Date.now() - started, JSON.stringify({ sources: sourceResults }), runId).run();
    return { runId, status, collected, duplicates, topicDuplicates, failures, selected, sources: sourceResults, durationMs: Date.now() - started, note: sources.length ? undefined : "활성 RSS 출처가 없습니다. Operations 화면에서 출처를 추가하세요." };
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
      if (sameUrl || sameHash || titleSimilarity(candidates[i].title, candidates[j].title) >= 0.85 || isSameTopic(candidates[i].title, candidates[j].title)) { group.push(candidates[j]); used.add(candidates[j].id); }
    }
    if (group.length > 1) groups.push(group.map((c: any) => ({ id: c.id, title: c.title, status: c.status })));
  }
  return { scanned: candidates.length, duplicateGroups: groups };
}
