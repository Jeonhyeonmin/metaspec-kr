/* Automation Operations (stage 7): collection, dedupe, retry, cost, metrics. Publishing stays operator-only. */
import { classifyCandidateCategory, resolveCandidateCategory } from "../_category-classifier.js";
import { PUBLIC_DATA_FETCHERS, publicDataSourcesForHour } from "./_own-data.js";
import { steamHeaderImage } from "../_hero-image.js";
export { fetchEpicFreeGameEntries, fetchEdgarFinancialEntries, fetchWikipediaPageviewEntries, fetchPolymarketEntries, publicDataSourcesForHour, PUBLIC_DATA_SOURCES } from "./_own-data.js";
export { classifyCandidateCategory, resolveCandidateCategory };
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

/* Cloudflare 무료 플랜은 한 실행의 하위 요청이 50건까지다. 수집 한
   번에 피드 21곳(재시도 포함 최대 42건) + 스팀 실측 + 공개 데이터
   + 한글 번역까지 겹치면 한도를 넘어 마지막 단계가 죽었다. 외부
   조회는 예산 안에서만 하고, 한글 번역은 별도 실행으로 분리한다. */
export const COLLECT_FETCH_BUDGET = 30;
/* 수집 전체 마감. 화면 제한(90초)보다 먼저 끝나야 한다. 느린 출처가
   겹치면 순차 조회 합이 90초를 넘어 화면만 시간 초과로 실패하고
   서버 기록과 어긋났다. 마감 안에 못 끝낸 출처는 건너뛰고 모인
   재료로 후보를 확정한다. */
export const COLLECT_DEADLINE_MS = 45000;
export function withCollectDeadline(promise: Promise<any>, ms: number, label: string): Promise<any> {
  if (ms <= 0) return Promise.reject(new Error(label + " 수집 마감 초과로 건너뜀"));
  let timer: any;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " 수집 마감 초과로 건너뜀")), ms); }),
  ]).finally(() => clearTimeout(timer));
}
export function budgetedFetch(limit = COLLECT_FETCH_BUDGET, baseFetch: typeof fetch = fetch) {
  let used = 0;
  const fetchFn = (async (input: any, init?: any) => {
    if (used >= limit) throw Object.assign(new Error("수집 외부 조회 예산(" + limit + "건)을 다 써서 이 조회는 건너뜁니다."), { code: "fetch_budget" });
    used += 1;
    return baseFetch(input, init);
  }) as typeof fetch;
  return { fetchFn, used: () => used };
}

let opsTablesReady = false;
export async function ensureOpsTables(db: any) {
  if (opsTablesReady) return;
  const statements = [
    db.prepare("CREATE TABLE IF NOT EXISTS ops_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, run_type TEXT NOT NULL, status TEXT NOT NULL, idempotency_key TEXT UNIQUE, actor TEXT, collected INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER, metadata_json TEXT, error_message TEXT, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS cost_records (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_run_id INTEGER, agent_name TEXT, model TEXT, prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0, total_tokens INTEGER NOT NULL DEFAULT 0, estimated_cost_usd REAL NOT NULL DEFAULT 0, rate_note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"),
  ];
  if (typeof db.batch === "function") await db.batch(statements);
  else for (const statement of statements) await statement.run();
  opsTablesReady = true;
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

export async function ensureDefaultSources(db: any, existingInput?: any[]) {
  let added = 0;
  const existing = existingInput || (await db.prepare("SELECT name, domain, feed_url, canonical_url FROM sources").all().catch(() => ({ results: [] }))).results || [];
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

/* ------------------------------------------------------------------ */
/* 주제 선정. 예전 점수식은 교차 출처가 많을수록 최대 36점을
   줘서, 이미 여러 웹진이 다룬 주제가 항상 이겼다. 이제 교차 출처는
   사실 확인 가치(1~2곳)까지만 인정하고, 그 이상은 이미 포화된
   주제로 감점한다. 공식 1차 출처와 메타스펙이 직접 모은 데이터에서
   만든 후보가 가산점을 받는다.

   기사 기원(origin) 정의는 아래 classifyCandidateOrigin이 단일
   원천이다. "독자·단독"은 다른 매체 보도를 인용하지 않고
   메타스펙이 직접 집계·조회한 데이터에서 주제가 나온 경우에만 쓴다.
   공식 발표를 분석하거나 여러 매체 보도를 대조한 글은 분석이
   독창적이어도 독자 기사가 아니다. 데이터 원천은 독자 데이터
   기사에서도 출처로 밝힌다. */
export const OFFICIAL_SOURCE_DOMAINS = new Set([
  "blog.playstation.com", "news.xbox.com", "store.steampowered.com",
  "nintendo.com", "playstation.com", "xbox.com", "steampowered.com",
]);

export function isOfficialSource(source: any): boolean {
  const domain = String(source?.domain || "").replace(/^www\./, "").toLowerCase();
  if (OFFICIAL_SOURCE_DOMAINS.has(domain)) return true;
  const name = String(source?.name || "");
  return /공식|실측 데이터|PlayStation Blog|Xbox Wire/.test(name);
}

export type CandidateOriginType = "own_data" | "official" | "cited_media" | "single_media";

export function isOwnDataCandidate(candidate: any): boolean {
  if (!candidate) return false;
  if (candidate.ownData || candidate.own_data) return true;
  const sourceName = String(candidate.source_name || candidate.source?.name || "");
  if (/(실측 데이터|무료 배포 데이터|재무 공시 데이터|조회수 데이터|예측시장 데이터)$/.test(sourceName)) return true;
  const angle = String(candidate.analysis_angle || candidate.analysisAngle || "");
  const summary = String(candidate.summary_ko || candidate.summary || "");
  return /^(메타스펙 독자 데이터|메타스펙 자체 실측|메타스펙 단독 데이터)/.test(angle)
    || /메타스펙이[^.]{0,80}직접 (집계|조회)/.test(summary);
}

export function classifyCandidateOrigin(input: {
  ownData?: boolean; official?: boolean; crossCount?: number;
  candidate?: any; source?: any;
} = {}): { originType: CandidateOriginType; originLabel: string; isExclusiveOwnData: boolean } {
  const ownData = Boolean(input.ownData) || isOwnDataCandidate(input.candidate);
  const crossCount = Math.max(0, Number(input.crossCount || 0));
  if (ownData && crossCount === 0) {
    return { originType: "own_data", originLabel: "독자 데이터", isExclusiveOwnData: true };
  }
  if (crossCount > 0) {
    return { originType: "cited_media", originLabel: "보도 인용 분석", isExclusiveOwnData: false };
  }
  const official = Boolean(input.official) || isOfficialSource(input.source || input.candidate);
  if (official) {
    return { originType: "official", originLabel: "공식 발표 기반", isExclusiveOwnData: false };
  }
  return { originType: "single_media", originLabel: "단일 매체 인용", isExclusiveOwnData: false };
}

/* 후보에 저장할 분석 각도. 기원을 첫머리에 그대로 적어, 인용 기반
   후보가 화면·초안 단계에서 독자 기사로 둔갑하지 않게 한다. */
export function candidateAnalysisAngle(input: {
  ownData?: boolean; official?: boolean; sourceName?: string;
  crossItems?: any[]; presetAngle?: string | null;
}): string | null {
  if (input.presetAngle) return input.presetAngle;
  const crossItems = input.crossItems || [];
  const origin = classifyCandidateOrigin({
    ownData: input.ownData, official: input.official, crossCount: crossItems.length,
  });
  if (origin.originType === "cited_media") {
    const names = [input.sourceName, ...crossItems.map((c: any) => c.source_name)].filter(Boolean);
    return "보도 인용 분석(독자 기사 아님): 같은 이슈를 다룬 출처 " + (crossItems.length + 1) + "곳(" + names.join(", ") + ")의 보도 차이를 대조하고, 교차 확인된 사실과 한쪽 주장만 있는 내용을 나눈 뒤 수치·일정·플랫폼 지표를 검증해 한국 독자 판단으로 연결한다. 다른 매체 보도를 인용한 기사이므로 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 인용 매체를 밝힌다. 해외 통화·가격 기준(10파운드 이하 등)은 한국 독자 기준 원화 구간으로 바꿔 쓰고, 한국 스토어 가격과 한국 적용 여부를 우선 확인한다.";
  }
  if (origin.originType === "official") {
    return "공식 발표 기반 분석(독자 기사 아님): 공식 1차 발표를 기준으로 수치·일정·플랫폼 지표를 검증하고 한국 독자 판단으로 연결한다. 누구나 볼 수 있는 공식 발표이므로 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 발표 주체를 밝힌다.";
  }
  if (origin.originType === "single_media") {
    return "단일 매체 인용(독자 기사 아님): " + (input.sourceName || "한 매체") + " 보도를 인용해 사실을 확인하고 한국 독자 판단에 필요한 수치만 검증한다. 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 인용 매체를 밝힌다.";
  }
  return null;
}

export function crossSaturationScore(cross: number): number {
  if (cross <= 0) return 0;
  if (cross === 1) return 8;   /* 한 곳 교차 확인은 사실 검증 가치 */
  if (cross === 2) return 10;  /* 두 곳까지만 */
  return 10 - Math.min(24, (cross - 2) * 8); /* 포화: 이미 다들 낸 주제 */
}

export const CANDIDATE_CATEGORIES = ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"] as const;

/* 카테고리 로테이션. 최근 후보·기사 카테고리 이력에서 목표 비율
   (소식 40·리뷰 30·트렌드 30) 대비 가장 밀린 카테고리를 다음
   수집의 목표로 정한다. 이력이 비어 있으면 리뷰부터 돈다.
   리뷰가 2026-12-13 이후 멈춰 있던 것은 후보 흐름에 리뷰가
   올라올 길이 없었기 때문이다. */
export function desiredCategoryFromHistory(history: string[]): string {
  const targets: Record<string, number> = { "게임 소식": 0.4, "게임 리뷰": 0.3, "트렌드": 0.3 };
  const recent = history.filter((c) => c in targets).slice(0, 12);
  const counts: Record<string, number> = { "게임 소식": 0, "게임 리뷰": 0, "트렌드": 0 };
  for (const c of recent) counts[c] += 1;
  let best = "게임 리뷰"; let bestDeficit = -Infinity;
  for (const category of ["게임 리뷰", "트렌드", "게임 소식"]) {
    const deficit = targets[category] * (recent.length + 1) - counts[category]
      + (counts[category] === 0 ? (category === "게임 리뷰" ? 0.2 : category === "트렌드" ? 0.1 : 0) : 0);
    if (deficit > bestDeficit) { bestDeficit = deficit; best = category; }
  }
  return best;
}

export function scoreCandidate(input: {
  cross: number; reliability: number; dataAngle: number; summaryScore: number;
  recency: number; official: boolean; ownData: boolean;
  category: string; desiredCategory: string; followAlong: boolean;
}): number {
  return crossSaturationScore(input.cross)
    + input.reliability * 25
    + input.dataAngle * 15
    + input.summaryScore * 10
    + input.recency * 10
    + (input.official ? 18 : 0)
    + (input.ownData ? 16 : 0)
    + (input.category === input.desiredCategory ? 22 : 0)
    - (input.followAlong ? 12 : 0);
}

/* 다른 웹진의 목록형 기사를 그대로 따라 내는 형태는 감점한다. */
export function isFollowAlongListicle(title: string): boolean {
  return /\b(best|top \d+|deals? to grab|picks? for under|everything we know|what to expect)\b/i.test(title)
    || /추천 모음|할인 게임 모음|총정리/.test(title);
}

const STEAM_DATA_SOURCE = {
  name: "스팀 실측 데이터", domain: "store.steampowered.com", publisher: "Valve (Steam)",
  canonical_url: "https://store.steampowered.com/api/featuredcategories/?cc=KR&l=koreana",
  feed_url: null, reliability_score: 0.95, is_active: 1,
};

async function ensureOwnDataSource(db: any, def: any): Promise<any> {
  const existing = await db.prepare("SELECT * FROM sources WHERE canonical_url = ? OR name = ?").bind(def.canonical_url, def.name).first().catch(() => null);
  if (existing) return { ...def, ...existing, name: def.name, reliability_score: def.reliability_score };
  try {
    const inserted = await db.prepare("INSERT INTO sources (name, publisher, base_url, canonical_url, domain, feed_url, source_type, language, reliability_score, is_active) VALUES (?, ?, ?, ?, ?, NULL, 'api', 'ko', ?, 1)")
      .bind(def.name, def.publisher, "https://" + def.domain, def.canonical_url, def.domain, def.reliability_score).run();
    return { ...def, id: inserted.meta?.last_row_id || null };
  } catch {
    try {
      const inserted = await db.prepare("INSERT INTO sources (name, publisher, base_url, canonical_url, source_type, language, reliability_score, is_active) VALUES (?, ?, ?, ?, 'api', 'ko', ?, 1)")
        .bind(def.name, def.publisher, "https://" + def.domain, def.canonical_url, def.reliability_score).run();
      return { ...def, id: inserted.meta?.last_row_id || null };
    } catch { return { ...def, id: null }; }
  }
}

const won = (cents: any) => {
  const value = Number(cents);
  return Number.isFinite(value) && value > 0 ? Math.round(value / 100).toLocaleString("ko-KR") + "원" : null;
};

/* 메타스펙이 직접 모은 스팀 실측(한국 스토어 가격·할인·유저 평가·
   동접)에서 리뷰·트렌드 후보를 만든다. 다른 웹진이 낸 주제를
   따라가는 대신, 수치 자체가 주제가 되는 후보다. 수치는 API
   응답에 있는 것만 쓰고, 리뷰 집계가 없으면 후보를 만들지 않는다. */
export async function fetchSteamOwnDataEntries(source: any, fetchFn: typeof fetch = fetch): Promise<any[]> {
  const featuredRes = await fetchFn(STEAM_DATA_SOURCE.canonical_url, { headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)" }, signal: AbortSignal.timeout(6000) });
  if (!featuredRes.ok) throw new Error("Steam featured HTTP " + featuredRes.status);
  const featured: any = await featuredRes.json();
  const byId = new Map<number, any>();
  for (const key of ["top_sellers", "new_releases", "specials"]) {
    for (const item of featured?.[key]?.items || []) {
      if (item?.id && item?.name && !byId.has(item.id)) byId.set(item.id, { ...item, bucket: key });
    }
  }
  const games = [...byId.values()].slice(0, 4); /* 하위 요청 예산: 리뷰 조회는 게임당 1건 */
  const entries: any[] = [];
  /* 게임별 리뷰·동접 조회를 병렬로 한다. 순차면 게임 4개에
     최대 약 34초가 쌓인다. 동접 조회는 앞 2개 게임만 한다. */
  const perGame = await Promise.all(games.map(async (game, gameIndex) => {
    const gameEntries: any[] = [];
    let positivePercent: number | null = null;
    let totalReviews: number | null = null;
    let currentPlayers: number | null = null;
    try {
      const reviewRes = await fetchFn("https://store.steampowered.com/appreviews/" + game.id + "?json=1&language=all&purchase_type=all&num_per_page=0", { signal: AbortSignal.timeout(5000) });
      if (reviewRes.ok) {
        const reviewData: any = await reviewRes.json();
        const summary = reviewData?.query_summary;
        if (summary && Number(summary.total_reviews) > 0) {
          totalReviews = Number(summary.total_reviews);
          positivePercent = Math.round((Number(summary.total_positive) / totalReviews) * 100);
        }
      }
    } catch { /* 리뷰 집계가 없으면 이 게임은 건너뛴다 */ }
    if (positivePercent === null || !totalReviews || totalReviews < 500) return gameEntries;
    try {
      if (gameIndex >= 2) throw new Error("동접 조회 예산 소진");
      const playersRes = await fetchFn("https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=" + game.id, { signal: AbortSignal.timeout(4000) });
      if (playersRes.ok) {
        const playersData: any = await playersRes.json();
        const count = Number(playersData?.response?.player_count);
        if (Number.isFinite(count) && count > 0) currentPlayers = count;
      }
    } catch { /* 동접은 보조 지표라 없어도 된다 */ }
    const price = won(game.final_price);
    const discount = Number(game.discount_percent) > 0 ? Number(game.discount_percent) : 0;
    const facts = [
      "스팀 긍정률 " + positivePercent + "%",
      "리뷰 " + totalReviews.toLocaleString("ko-KR") + "건",
      price ? "한국 스토어 가격 " + price : null,
      discount ? "할인율 " + discount + "%" : null,
      currentPlayers ? "현재 동접 " + currentPlayers.toLocaleString("ko-KR") + "명" : null,
    ].filter(Boolean).join(", ");
    const url = "https://store.steampowered.com/app/" + game.id + "/";
    const base = {
      source, canonical: canonicalizeUrl(url), ownData: true, official: true,
      steamAppId: game.id,
    };
    gameEntries.push({
      ...base,
      category: "게임 리뷰",
      item: {
        image: steamHeaderImage(game.id, game.name + " 공식 키 아트"),
        title: game.name + " 스팀 실측 리뷰, 긍정률 " + positivePercent + "%와 한국 가격으로 본 구매 판단",
        url,
        summary: "메타스펙이 스팀 한국 스토어와 유저 평가를 직접 집계한 리뷰 후보다. " + facts + ". 호평과 비판 경향, 시스템 요구 사양, 시간당 비용을 근거로 지금 살 만한지 판단한다.",
        publishedAt: new Date().toISOString(),
      },
      analysisAngle: "메타스펙 독자 데이터(자체 실측 리뷰): 다른 웹진 리뷰를 따라 쓰지 않고 스팀 유저 평가(" + facts + ")와 공식 사양을 직접 집계해 구매 판단을 내린다. 플레이 메모가 없으면 1인칭 플레이 경험을 만들지 않는다.",
    });
    if (discount >= 30 || (currentPlayers && currentPlayers >= 10000)) {
      gameEntries.push({
        ...base,
        category: "트렌드",
        item: {
          image: steamHeaderImage(game.id, game.name + " 공식 키 아트"),
          title: game.name + ", 할인 " + discount + "%와 동접 수치로 본 스팀 트렌드",
          url: url + "?metaspec=trend",
          summary: "메타스펙이 스팀 실측 데이터를 직접 집계한 트렌드 후보다. " + facts + ". 가격과 동접, 긍정률이 함께 움직이는지 데이터로 검증한다.",
          publishedAt: new Date().toISOString(),
        },
        analysisAngle: "메타스펙 독자 데이터(자체 실측 트렌드): 스팀 할인·동접·긍정률(" + facts + ")을 직접 집계해 가격 방어력과 수요를 분석한다. 다른 웹진 할인 목록을 옮기지 않는다.",
      });
    }
    return gameEntries;
  }));
  for (const gameEntries of perGame) entries.push(...gameEntries);
  return entries.slice(0, 6);
}

/* 후보 대표 이미지 컬럼. 자체 데이터 후보는 수치만 있어 수집
   시점에 붙인 대표 이미지를 저장해 두지 않으면 초안 단계에서
   넣을 이미지가 없어 대표 이미지 차단이 수정 요청으로도 안 풀린다. */
let candidateImageColumnsReady = false;
async function ensureCandidateImageColumns(db: any) {
  if (candidateImageColumnsReady) return;
  try {
    const info = await db.prepare("PRAGMA table_info(article_candidates)").all();
    const have = new Set((info.results || []).map((r: any) => r.name));
    for (const name of ["image_url", "image_alt", "image_source"]) {
      if (!have.has(name)) await db.prepare("ALTER TABLE article_candidates ADD COLUMN " + name + " TEXT").run();
    }
    candidateImageColumnsReady = true;
  } catch { /* 컬럼 추가 실패 시 이미지 없는 기존 삽입으로 폴백한다 */ }
}

export async function collectCandidates(db: any, actor: string, force = false, options: { feedTimeoutMs?: number; concurrency?: number; deadlineMs?: number } = {}) {
  await ensureCandidateImageColumns(db);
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
  /* 이미 도는 수집이 있으면 새로 시작하지 않는다. 화면이 시간 초과로
     자동 재시도해도 후보가 중복 등록되지 않는다. */
  const running = await db.prepare("SELECT id FROM ops_runs WHERE run_type = \"collect\" AND status = \"running\" AND started_at >= datetime(\"now\", \"-3 minutes\") ORDER BY id DESC LIMIT 1").first().catch(() => null);
  if (running?.id) return { skipped: true, reason: "수집이 이미 진행 중입니다. 잠시 뒤 후보 화면에서 확인하세요.", runId: running.id };
  const insertedRun = await db.prepare("INSERT OR IGNORE INTO ops_runs (run_type, status, idempotency_key, actor) VALUES (?, ?, ?, ?)").bind("collect", "running", force ? idempotencyKey + ":" + Date.now() : idempotencyKey, actor).run();
  const runId = insertedRun.meta?.last_row_id || null;
  let collected = 0; let duplicates = 0; let failures = 0;
  const sourceResults: any[] = [];
  const budget = budgetedFetch();
  try {
    const allSourcesRows = await db.prepare("SELECT * FROM sources").all();
    const allSources = allSourcesRows.results || [];
    await ensureDefaultSources(db, allSources);
    const activeSources = allSources.filter((s: any) => s.is_active && s.feed_url);
    /* 출처가 늘어도 한 실행에 21곳까지만 본다. 시작점을 시간대마다
       돌려 모든 출처가 번갈아 수집되게 한다. */
    const rotateStart = activeSources.length ? Math.floor(Date.now() / 3600000) % activeSources.length : 0;
    const sources = [...activeSources.slice(rotateStart), ...activeSources.slice(0, rotateStart)].slice(0, 21);
    let existingRows: any;
    try {
      existingRows = await db.prepare("SELECT id, source_id, title, title_ko, status, category, canonical_url, content_hash FROM article_candidates ORDER BY id DESC LIMIT 500").all();
    } catch {
      existingRows = await db.prepare("SELECT id, source_id, title, canonical_url, content_hash FROM article_candidates ORDER BY id DESC LIMIT 500").all();
    }
    const existing = existingRows.results || [];
    /* 카테고리 로테이션 목표: 최근 후보와 기사 카테고리 이력에서
       가장 밀린 카테고리를 이번 수집 목표로 정한다. */
    let articleCategories: string[] = [];
    try {
      const articleRows = await db.prepare("SELECT title, summary, category FROM articles WHERE category IS NOT NULL ORDER BY id DESC LIMIT 12").all();
      articleCategories = (articleRows.results || []).map((r: any) => resolveCandidateCategory(r));
    } catch { /* 기사 테이블이 없어도 후보 이력만으로 돈다 */ }
    const desiredCategory = desiredCategoryFromHistory([
      ...existing.slice(0, 12).map((r: any) => resolveCandidateCategory(r)).filter(Boolean),
      ...articleCategories,
    ]);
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
        const fetched = await fetchWithRetry(source.feed_url, 1, budget.fetchFn, options.feedTimeoutMs || 5000); /* 재시도는 하위 요청을 두 배로 쓴다. 실패한 피드는 다음 수집에서 다시 본다. */
        const items = parseFeed(await fetched.response.text());
        let sourceDuplicates = 0; let sourceTopicDuplicates = 0;
        for (const item of items.slice(0, 15)) {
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
    const concurrency = Math.max(1, Math.min(12, options.concurrency || 10));
    const deadlineMs = options.deadlineMs || COLLECT_DEADLINE_MS;
    const remainingMs = () => deadlineMs - (Date.now() - started);
    for (let i = 0; i < sources.length; i += concurrency) {
      if (remainingMs() <= 3000) {
        for (const source of sources.slice(i)) { failures += 1; sourceResults.push({ source: source.name, error: "수집 마감 초과로 건너뜀" }); }
        break;
      }
      const batch = await Promise.all(sources.slice(i, i + concurrency).map(processSource));
      for (const part of batch) {
        pool.push(...part.entries);
        duplicates += part.duplicates;
        topicDuplicates += part.topicDuplicates;
        if ((part as any).failed) failures += 1;
        sourceResults.push(part.result);
      }
    }
    /* 자체 데이터 후보를 같은 풀에 넣는다. 스팀 실측에 더해 스팀 외
       공개 데이터(에픽 무료 배포·SEC 재무 공시·위키피디아 조회수·
       폴리마켓 예측시장)를 시간대별로 번갈아 조회한다. 다른 웹진이
       낸 주제를 인용하는 후보가 아니라, 1차 데이터를 직접 집계한
       단독 후보다. RSS가 전부 실패해도 자체 데이터로 후보를 만들
       수 있다. */
    const ownDataJobs: { def: any; fetchEntries: (source: any) => Promise<any[]> }[] = [
      { def: STEAM_DATA_SOURCE, fetchEntries: (source) => fetchSteamOwnDataEntries(source, budget.fetchFn) },
      ...publicDataSourcesForHour().map((def) => ({
        def,
        fetchEntries: (source: any) => PUBLIC_DATA_FETCHERS[def.key](source, budget.fetchFn),
      })),
    ];
    /* 자체 데이터는 서로 기다리지 않는다. 순차로 돌리면 스팀 실측
       최대 약 42초에 공개 데이터까지 쌓여 전체 마감을 넘긴다. */
    const ownParts = await Promise.all(ownDataJobs.map(async (job) => {
      try {
        const ownSource = await ensureOwnDataSource(db, job.def);
        const ownEntries = await withCollectDeadline(job.fetchEntries(ownSource), remainingMs() - 2000, job.def.name);
        return { job, ownSource, ownEntries };
      } catch (error: any) {
        return { job, error };
      }
    }));
    for (const part of ownParts) {
      const job = part.job;
      try {
        if (part.error) throw part.error;
        const ownSource = part.ownSource;
        const ownEntries = part.ownEntries;
        let ownCollected = 0;
        for (const entry of ownEntries) {
          const canonical = entry.canonical || canonicalizeUrl(entry.item.url);
          const hash = await sha256Hex(normalizeTitle(entry.item.title) + "|" + canonical);
          const titleSet = titleTokenSet(entry.item.title);
          const topicSet = topicTokens(entry.item.title);
          const similar = existingTitleSets.some((set: Set<string>) => titleSimilaritySets(set, titleSet) >= 0.85);
          const sameTopic = !similar && recentTopicSets.some((set: Set<string>) => isSameTopicSets(set, topicSet));
          if (seenCanonical.has(canonical) || seenHash.has(hash) || similar || sameTopic) { duplicates += 1; if (sameTopic) topicDuplicates += 1; continue; }
          pool.push({ ...entry, canonical, hash, titleSet, topicSet });
          ownCollected += 1;
        }
        sourceResults.push({ source: ownSource.name, items: ownEntries.length, collected: 0, duplicates: ownEntries.length - ownCollected, ownData: true });
      } catch (error: any) {
        sourceResults.push({ source: job.def.name, error: String(error?.message || error).slice(0, 300), ownData: true });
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
      const category = resolveCandidateCategory({ title: entry.item.title, summary: entry.item.summary || "", category: entry.category });
      const score = scoreCandidate({
        cross, reliability, dataAngle, summaryScore, recency,
        official: Boolean(entry.official) || isOfficialSource(entry.source),
        ownData: Boolean(entry.ownData),
        category, desiredCategory,
        followAlong: isFollowAlongListicle(entry.item.title),
      });
      return { ...entry, cross, score, category };
    }).sort((a, b) => b.score - a.score);
    let selected: any = null;
    if (scored.length) {
      const best = scored[0];
      const priority = Math.min(95, Math.max(35, Math.round(best.score)));
      /* 교차 출처 원문을 후보에 함께 저장한다. 다만 자체 집계에서
         나온 독자 데이터 후보에는 다른 매체 기사를 붙이지 않는다.
         붙이는 순간 인용 기반 기사가 되어 독자 표기가 거짓이 된다. */
      const crossItems: any[] = [];
      const crossSeen = new Set<string>();
      for (const other of pool) {
        if (best.ownData) break;
        if (other.source.id === best.source.id || crossSeen.has(String(other.source.id))) continue;
        if (!isSameTopicSets(other.topicSet, best.topicSet) && titleSimilaritySets(other.titleSet, best.titleSet) < 0.3) continue;
        crossSeen.add(String(other.source.id));
        crossItems.push({ title: other.item.title, url: other.item.url, source_name: other.source.name, summary: String(other.item.summary || "").slice(0, 600) });
        if (crossItems.length >= 4) break;
      }
      const origin = classifyCandidateOrigin({
        ownData: Boolean(best.ownData),
        official: Boolean(best.official) || isOfficialSource(best.source),
        crossCount: crossItems.length,
      });
      const analysisAngle = candidateAnalysisAngle({
        ownData: Boolean(best.ownData),
        official: Boolean(best.official) || isOfficialSource(best.source),
        sourceName: best.source.name,
        crossItems,
        presetAngle: best.analysisAngle || null,
      });
      let inserted: any;
      const heroImage = best.item.image && /^https?:\/\//.test(best.item.image.url || "") ? best.item.image : null;
      try {
        inserted = await db.prepare("INSERT INTO article_candidates (source_id, title, url, canonical_url, content_hash, summary, status, priority, source_published_at, cross_source_count, cross_sources_json, analysis_angle, image_url, image_alt, image_source, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(best.source.id, best.item.title, best.item.url, best.canonical, best.hash, best.item.summary || null, "discovered", priority, best.item.publishedAt, crossItems.length + 1, crossItems.length ? JSON.stringify(crossItems) : null, analysisAngle, heroImage?.url || null, heroImage?.alt || null, heroImage?.source || null, best.category).run();
      } catch {
        /* 교차 출처 컬럼이 아직 없는 DB에서는 기존 형태로 넣는다. */
        inserted = await db.prepare("INSERT INTO article_candidates (source_id, title, url, canonical_url, content_hash, summary, status, priority, source_published_at, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(best.source.id, best.item.title, best.item.url, best.canonical, best.hash, best.item.summary || null, "discovered", priority, best.item.publishedAt, best.category).run();
      }
      collected = 1;
      selected = { id: inserted.meta?.last_row_id || null, title: best.item.title, source: best.source.name, score: Math.round(best.score), crossSources: crossItems.length, crossSourceNames: crossItems.map((c: any) => c.source_name), independentAnalysis: origin.isExclusiveOwnData, originType: origin.originType, originLabel: origin.originLabel, isExclusiveOwnData: origin.isExclusiveOwnData, considered: scored.length, category: best.category, desiredCategory, ownData: Boolean(best.ownData), official: Boolean(best.official) || isOfficialSource(best.source) };
      const row = sourceResults.find((r) => r.source === best.source.name);
      if (row) row.collected = 1;
    }
    const status = failures && !collected && sources.length ? "failed" : "succeeded";
    if (runId) await db.prepare("UPDATE ops_runs SET status = ?, collected = ?, duplicates = ?, failures = ?, duration_ms = ?, metadata_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind(status, collected, duplicates, failures, Date.now() - started, JSON.stringify({ sources: sourceResults }), runId).run();
    return { runId, status, collected, duplicates, topicDuplicates, failures, selected, desiredCategory, sources: sourceResults, externalFetches: budget.used(), durationMs: Date.now() - started, note: sources.length ? undefined : "활성 RSS 출처가 없습니다. Operations 화면에서 출처를 추가하세요." };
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
