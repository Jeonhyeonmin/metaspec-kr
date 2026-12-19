/* 스팀 외 공개 데이터 기반 단독 후보.
   다른 웹진이 낸 주제를 인용해 따라 내는 후보와 달리, 아래 후보는
   메타스펙이 공개 API·공시를 직접 조회해 수치 자체를 주제로 만든다.
   출처가 없는 단독이 아니라 1차 데이터가 출처인 단독이다.
   - 에픽게임즈 스토어 무료 배포 (공식 스토어 데이터)
   - SEC EDGAR 재무 공시 (상장 게임사 분기 매출·순이익, 재무제표)
   - 위키피디아 조회수 (관심도 급증 신호)
   - 폴리마켓 예측시장 (시장이 매긴 확률·거래량)
   전부 API 키 없이 열리는 공개 데이터만 쓴다. 수치는 응답에 있는
   것만 쓰고, 집계가 없으면 후보를 만들지 않는다. */

import { fetchWikipediaHero, findHeroImage } from "../_hero-image.js";

export interface OwnDataSourceDef {
  key: string; name: string; domain: string; canonical_url: string;
  publisher: string; reliability_score: number;
}

export const PUBLIC_DATA_SOURCES: OwnDataSourceDef[] = [
  {
    key: "epic-free", name: "에픽게임즈 무료 배포 데이터", domain: "store.epicgames.com",
    canonical_url: "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=ko-KR&country=KR&allowCountries=KR",
    publisher: "Epic Games", reliability_score: 0.95,
  },
  {
    key: "sec-edgar", name: "SEC EDGAR 재무 공시 데이터", domain: "sec.gov",
    canonical_url: "https://www.sec.gov/edgar/search/",
    publisher: "U.S. SEC EDGAR", reliability_score: 0.95,
  },
  {
    key: "wikipedia-pageviews", name: "위키피디아 조회수 데이터", domain: "wikimedia.org",
    canonical_url: "https://wikimedia.org/api/rest_v1/metrics/pageviews/",
    publisher: "Wikimedia Foundation", reliability_score: 0.85,
  },
  {
    key: "polymarket", name: "폴리마켓 예측시장 데이터", domain: "polymarket.com",
    canonical_url: "https://gamma-api.polymarket.com/public-search",
    publisher: "Polymarket", reliability_score: 0.8,
  },
];

/* 수집 한 번에 공개 데이터 출처를 전부 돌리면 하위 요청 한도에
   걸린다. 시간대 기준으로 두 곳씩 번갈아 돌려, 하루 동안 네 곳이
   모두 후보 풀에 들어오게 한다. */
export function publicDataSourcesForHour(date = new Date()): OwnDataSourceDef[] {
  const hour = Math.floor(date.getTime() / 3600000);
  const start = (hour * 2) % PUBLIC_DATA_SOURCES.length;
  return [PUBLIC_DATA_SOURCES[start], PUBLIC_DATA_SOURCES[(start + 1) % PUBLIC_DATA_SOURCES.length]];
}

const UA = { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com; contact@metaspecdaily.com)" };

async function fetchJson(fetchFn: typeof fetch, url: string, timeoutMs = 7000): Promise<any> {
  const res = await fetchFn(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error("HTTP " + res.status + " " + url.slice(0, 80));
  return res.json();
}

const num = (v: any) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const fmt = (n: number) => Math.round(n).toLocaleString("ko-KR");

/* ---------------- 에픽게임즈 무료 배포 ---------------- */

export async function fetchEpicFreeGameEntries(source: any, fetchFn: typeof fetch = fetch): Promise<any[]> {
  const def = PUBLIC_DATA_SOURCES[0];
  const data = await fetchJson(fetchFn, def.canonical_url);
  const elements = data?.data?.Catalog?.searchStore?.elements || [];
  const entries: any[] = [];
  for (const el of elements) {
    const offers = el?.promotions?.promotionalOffers?.[0]?.promotionalOffers || [];
    const free = offers.find((o: any) => Number(o?.discountSetting?.discountPercentage) === 0);
    if (!free || !el?.title) continue;
    const slug = el.productSlug || el.urlSlug;
    if (!slug) continue;
    const end = free.endDate ? new Date(free.endDate) : null;
    const endLabel = end && Number.isFinite(end.getTime())
      ? end.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric" })
      : null;
    const original = num(el?.price?.totalPrice?.originalPrice);
    const facts = [
      endLabel ? "무료 배포 종료 " + endLabel + "(한국 시간)" : null,
      original && original > 0 ? "정가 " + fmt(original) + "원" : null,
    ].filter(Boolean).join(", ");
    const url = "https://store.epicgames.com/ko/p/" + slug;
    /* 대표 이미지를 후보에 함께 붙인다. 수치만 있는 후보는 초안
       단계에서 넣을 이미지가 없어 대표 이미지 차단에 걸린다. */
    const keyImages = Array.isArray(el.keyImages) ? el.keyImages : [];
    const keyImage = ["DieselStoreFrontWide", "OfferImageWide", "Thumbnail", "DieselStoreFrontTall", "OfferImageTall"]
      .map((type) => keyImages.find((k: any) => k?.type === type && /^https?:\/\//.test(k?.url || "")))
      .find(Boolean) || keyImages.find((k: any) => /^https?:\/\//.test(k?.url || ""));
    entries.push({
      source, canonical: url, ownData: true, official: true, category: "게임 소식",
      item: {
        title: "에픽게임즈 스토어, " + el.title + " 무료 배포" + (endLabel ? " " + endLabel + "까지" : ""),
        url,
        image: keyImage ? { url: keyImage.url, alt: el.title + " 공식 키 아트", source: "에픽게임즈 스토어" } : null,
        summary: "메타스펙이 에픽게임즈 스토어 공식 배포 데이터를 직접 조회한 독자 데이터 후보다. " + el.title + "을 기간 한정 무료로 받을 수 있다" + (facts ? " (" + facts + ")" : "") + ". 라이브러리에 등록하면 배포 종료 뒤에도 보유할 수 있는지, 한국어 지원과 사양을 함께 확인한다.",
        publishedAt: free.startDate || new Date().toISOString(),
      },
      analysisAngle: "메타스펙 독자 데이터 후보: 에픽게임즈 스토어 공식 무료 배포 데이터를 직접 조회했다. 다른 웹진 기사를 인용하지 않고 배포 기간·정가·한국어 지원·사양을 스토어에서 직접 확인해 쓴다.",
    });
  }
  return entries.slice(0, 3);
}

/* ---------------- SEC EDGAR 재무 공시 ---------------- */

/* 미국 상장 게임사. CIK는 EDGAR 회사 식별자다. */
const EDGAR_COMPANIES = [
  { name: "일렉트로닉 아츠(EA)", cik: "0000712515" },
  { name: "테이크투 인터랙티브", cik: "0000946581" },
  { name: "로블록스", cik: "0001315098" },
  { name: "유니티", cik: "0001810806" },
];

function latestQuarter(rows: any[]): any | null {
  /* frame이 있는 행이 분기 단위 값이다. 누적(연초~분기말) 행은
     frame이 없어 여기서 걸러진다. */
  const quarters = (rows || []).filter((r) => r?.frame && /^CY\d{4}Q[1-4]$/.test(r.frame) && num(r.val) !== null);
  if (!quarters.length) return null;
  return quarters.sort((a, b) => String(b.end).localeCompare(String(a.end)))[0];
}

const usdEok = (v: number) => {
  const eok = v / 100000000;
  return (Math.abs(eok) >= 100 ? fmt(eok) : eok.toFixed(1)) + "억 달러";
};

export async function fetchEdgarFinancialEntries(source: any, fetchFn: typeof fetch = fetch): Promise<any[]> {
  const perCompany = await Promise.all(EDGAR_COMPANIES.map(async (company) => {
    try {
      const revenueData = await fetchJson(fetchFn,
        "https://data.sec.gov/api/xbrl/companyconcept/CIK" + company.cik + "/us-gaap/RevenueFromContractWithCustomerExcludingAssessedTax.json")
        .catch(() => fetchJson(fetchFn,
          "https://data.sec.gov/api/xbrl/companyconcept/CIK" + company.cik + "/us-gaap/Revenues.json"));
      const revenueRows = revenueData?.units?.USD || [];
      const latest = latestQuarter(revenueRows);
      if (!latest) return null;
      /* 전년 동기: 같은 분기(frame의 Q)이고 종료일이 약 1년 전인 행 */
      const quarter = String(latest.frame).slice(-2);
      const prior = revenueRows
        .filter((r: any) => r?.frame && String(r.frame).endsWith(quarter) && String(r.end) < String(latest.end))
        .sort((a: any, b: any) => String(b.end).localeCompare(String(a.end)))[0];
      let netIncome: number | null = null;
      try {
        const incomeData = await fetchJson(fetchFn,
          "https://data.sec.gov/api/xbrl/companyconcept/CIK" + company.cik + "/us-gaap/NetIncomeLoss.json");
        const match = (incomeData?.units?.USD || []).find((r: any) => r?.end === latest.end && r?.frame === latest.frame);
        netIncome = match ? num(match.val) : null;
      } catch { /* 순이익이 없어도 매출만으로 후보를 만든다 */ }
      const change = prior && num(prior.val) ? ((latest.val - prior.val) / Math.abs(prior.val)) * 100 : null;
      const accn = String(latest.accn || "");
      const url = "https://www.sec.gov/Archives/edgar/data/" + String(Number(company.cik)) + "/"
        + accn.replace(/-/g, "") + "/" + accn + "-index.html";
      const facts = [
        "분기 매출 " + usdEok(latest.val),
        change !== null ? "전년 동기 대비 " + (change >= 0 ? "+" : "") + change.toFixed(1) + "%" : null,
        netIncome !== null ? "순이익 " + usdEok(netIncome) : null,
        "공시일 " + latest.filed,
        "양식 " + latest.form,
      ].filter(Boolean).join(", ");
      /* 재무 공시에는 이미지가 없다. 회사 본사·대표작 이미지를
         후보에 붙여 두지 않으면 초안이 대표 이미지 없이 만들어져
         수정 요청으로도 풀리지 않는 차단에 걸린다. */
      const hero = await findHeroImage({ title: company.name }, fetchFn).catch(() => null);
      return {
        source, canonical: url, ownData: true, official: true, category: "트렌드",
        item: {
          image: hero,
          title: company.name + " 분기 매출 " + usdEok(latest.val)
            + (change !== null ? ", 전년 동기 대비 " + (change >= 0 ? "+" : "") + change.toFixed(1) + "%" : ""),
          url,
          summary: "메타스펙이 SEC EDGAR 재무 공시를 직접 조회한 독자 데이터 후보다. " + company.name + "의 " + latest.start + "~" + latest.end + " 분기 실적은 " + facts + "다. 재무제표 수치만으로 성장 동력과 리스크를 분석한다.",
          publishedAt: latest.filed ? latest.filed + "T00:00:00Z" : new Date().toISOString(),
        },
        analysisAngle: "메타스펙 독자 데이터 후보: SEC EDGAR 재무제표 공시(" + facts + ")를 직접 조회했다. 다른 웹진 실적 기사를 인용하지 않고 공시 수치와 전년 동기 비교만으로 쓴다. 수치는 달러 원본을 억 달러로 환산했고 환율 환산은 하지 않는다.",
        _filed: String(latest.filed || ""),
      };
    } catch { return null; }
  }));
  return perCompany.filter(Boolean)
    .sort((a: any, b: any) => b._filed.localeCompare(a._filed))
    .slice(0, 4)
    .map(({ _filed, ...entry }: any) => entry);
}

/* ---------------- 위키피디아 조회수 ---------------- */

const PAGEVIEW_WATCHLIST = [
  { article: "Grand_Theft_Auto_VI", name: "GTA 6" },
  { article: "Nintendo_Switch_2", name: "닌텐도 스위치 2" },
  { article: "Elden_Ring", name: "엘든 링" },
  { article: "Minecraft", name: "마인크래프트" },
  { article: "Fortnite", name: "포트나이트" },
  { article: "Roblox", name: "로블록스" },
  { article: "League_of_Legends", name: "리그 오브 레전드" },
  { article: "Valorant", name: "발로란트" },
  { article: "Genshin_Impact", name: "원신" },
  { article: "Call_of_Duty", name: "콜 오브 듀티" },
];

const yyyymmdd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");

export async function fetchWikipediaPageviewEntries(source: any, fetchFn: typeof fetch = fetch, now = new Date()): Promise<any[]> {
  const end = new Date(now.getTime() - 86400000);
  const start = new Date(now.getTime() - 15 * 86400000);
  const results = await Promise.all(PAGEVIEW_WATCHLIST.map(async (game) => {
    try {
      const data = await fetchJson(fetchFn,
        "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/all-agents/"
        + game.article + "/daily/" + yyyymmdd(start) + "/" + yyyymmdd(end));
      const views = (data?.items || []).map((i: any) => num(i.views) || 0);
      if (views.length < 14) return null;
      const recent = views.slice(-7).reduce((a: number, b: number) => a + b, 0);
      const prior = views.slice(-14, -7).reduce((a: number, b: number) => a + b, 0);
      if (!prior || recent < 50000) return null;
      const change = ((recent - prior) / prior) * 100;
      if (change < 40) return null; /* 급증 신호가 있을 때만 단독 후보가 된다 */
      const week = yyyymmdd(end).slice(0, 6);
      const url = "https://en.wikipedia.org/wiki/" + game.article;
      const hero = await findHeroImage({ title: game.name }, fetchFn).catch(() => null)
        || await fetchWikipediaHero(game.article, game.name, fetchFn).catch(() => null);
      return {
        source, canonical: url + "?metaspec=pageviews-" + week, ownData: true, official: false, category: "트렌드",
        item: {
          image: hero,
          title: game.name + " 위키피디아 조회수 " + change.toFixed(0) + "% 급증, 관심 지표로 본 트렌드",
          url,
          summary: "메타스펙이 위키피디아 조회수를 직접 집계한 독자 데이터 후보다. " + game.name + " 문서 조회수는 최근 7일 " + fmt(recent) + "회로, 그 전 7일 " + fmt(prior) + "회보다 " + change.toFixed(1) + "% 늘었다. 조회수 급증이 실제 관심인지, 어떤 사건과 겹치는지 데이터로 검증한다.",
          publishedAt: now.toISOString(),
        },
        analysisAngle: "메타스펙 독자 데이터 후보: 위키미디어 조회수 API를 직접 집계했다(최근 7일 " + fmt(recent) + "회, 전 7일 " + fmt(prior) + "회). 다른 웹진 기사를 인용하지 않고 조회수 변화 자체를 주제로 쓰며, 급증 원인은 확인된 사실만 연결한다.",
        _change: change,
      };
    } catch { return null; }
  }));
  return results.filter(Boolean)
    .sort((a: any, b: any) => b._change - a._change)
    .slice(0, 3)
    .map(({ _change, ...entry }: any) => entry);
}

/* ---------------- 폴리마켓 예측시장 ---------------- */

const POLYMARKET_QUERIES = ["GTA VI", "Nintendo Switch 2", "PlayStation", "Xbox"];

export async function fetchPolymarketEntries(source: any, fetchFn: typeof fetch = fetch): Promise<any[]> {
  const perQuery = await Promise.all(POLYMARKET_QUERIES.map(async (query) => {
    try {
      const data = await fetchJson(fetchFn,
        "https://gamma-api.polymarket.com/public-search?q=" + encodeURIComponent(query) + "&limit_per_type=5");
      const events = (data?.events || []).filter((e: any) => e?.active && !e?.closed && e?.slug && e?.title);
      let best: any = null;
      for (const event of events) {
        const volume = num(event.volume) || 0;
        if (!best || volume > best.volume) best = { event, volume };
      }
      if (!best || best.volume < 10000) return null;
      const market = (best.event.markets || []).find((m: any) => m?.outcomePrices);
      let yesPercent: number | null = null;
      let marketQuestion = "";
      if (market) {
        try {
          const prices = JSON.parse(market.outcomePrices);
          const yes = num(prices?.[0]);
          if (yes !== null) yesPercent = Math.round(yes * 100);
          marketQuestion = String(market.question || "");
        } catch { /* 확률을 못 읽으면 거래량만으로 쓴다 */ }
      }
      const url = "https://polymarket.com/event/" + best.event.slug;
      const facts = [
        yesPercent !== null ? "대표 시장 확률 " + yesPercent + "%" : null,
        "누적 거래량 " + fmt(best.volume) + "달러",
        best.event.endDate ? "종료 " + String(best.event.endDate).slice(0, 10) : null,
      ].filter(Boolean).join(", ");
      const eventImage = [best.event.image, best.event.icon].find((u: any) => /^https?:\/\//.test(u || ""));
      const hero = eventImage
        ? { url: eventImage, alt: best.event.title + " 예측시장 이벤트 이미지", source: "Polymarket" }
        : await findHeroImage({ title: best.event.title }, fetchFn).catch(() => null);
      return {
        source, canonical: url, ownData: true, official: false, category: "트렌드",
        item: {
          image: hero,
          title: best.event.title + ", 예측시장이 매긴 확률과 거래량으로 본 트렌드",
          url,
          summary: "메타스펙이 폴리마켓 예측시장 데이터를 직접 조회한 독자 데이터 후보다. " + facts + "." + (marketQuestion ? " 대표 시장은 \"" + marketQuestion + "\"이다." : "") + " 시장 확률이 실제 전망과 얼마나 벌어져 있는지 데이터로 검증한다.",
          publishedAt: new Date().toISOString(),
        },
        analysisAngle: "메타스펙 독자 데이터 후보: 폴리마켓 공개 API를 직접 조회했다(" + facts + "). 예측시장 확률은 사실이 아니라 시장 참여자의 베팅 가격임을 명시하고, 다른 웹진 전망 기사를 인용하지 않는다.",
        _volume: best.volume,
      };
    } catch { return null; }
  }));
  const seen = new Set<string>();
  return perQuery.filter(Boolean)
    .sort((a: any, b: any) => b._volume - a._volume)
    .filter((e: any) => (seen.has(e.canonical) ? false : (seen.add(e.canonical), true)))
    .slice(0, 3)
    .map(({ _volume, ...entry }: any) => entry);
}

export const PUBLIC_DATA_FETCHERS: Record<string, (source: any, fetchFn?: typeof fetch) => Promise<any[]>> = {
  "epic-free": fetchEpicFreeGameEntries,
  "sec-edgar": fetchEdgarFinancialEntries,
  "wikipedia-pageviews": fetchWikipediaPageviewEntries,
  "polymarket": fetchPolymarketEntries,
};
