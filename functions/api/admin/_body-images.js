/* 본문 이미지 검색 취합.
   예전에는 후보 기사 페이지에서 뽑은 이미지와 대표 이미지 1장만
   보장해, 본문이 글만으로 이어지는 기사가 많았다. 이제 주제를
   이미지 검색으로 직접 찾아 본문 곳곳에 섞는다. 검증되지 않은
   출처도 쓰되(2026-12-25 사용자 지시) 캡션·출처는 반드시 표기하고,
   주제 토큰이 출처 페이지 주소에 실제로 들어 있는 결과만 쓴다.
   따옴표 검색이 핵심이다: 따옴표 없이 "Final Fantasy Resonance"를
   던지면 Resonance 쇼크업소버 사진이 섞였다(2026-12-25 실측). */
import { isUsableImageUrl, normalizedImageKey } from "./_draft-repair.js";
import { deriveSearchTopic, topicTokensOf } from "./_web-research.js";
import { creditNameFor } from "./_article-contract.js";
import { isNonSceneImage } from "./_image-fitness.js";

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function decodeHtml(s) {
  return String(s || "")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/* Bing 이미지 검색 결과에서 원본 이미지(murl)와 출처 페이지(purl)
   쌍을 뽑는다. 결과 블록마다 purl이 murl보다 먼저 온다. */
export function parseBingImageResults(html) {
  const text = decodeHtml(html);
  const out = [];
  for (const m of text.matchAll(/"purl":"([^"]+)"[^{}]*?"murl":"([^"]+)"/g)) {
    out.push({ pageUrl: m[1], url: m[2] });
  }
  return out;
}

/* 출처 페이지 주소의 슬러그를 사람이 읽는 alt로 바꾼다. 장면을
   지어내지 않고, 그 이미지가 실린 글의 주제를 그대로 옮긴다.
   같은 캡션 반복(caption_duplicate)을 피하려고 페이지마다 다르게
   나온다. */
export function altFromPageUrl(pageUrl, topic) {
  let slug = "";
  try {
    const parts = new URL(pageUrl).pathname.split("/").filter(Boolean);
    slug = parts[parts.length - 1] || "";
  } catch { /* 주소가 깨지면 주제명으로 대체 */ }
  const words = slug.replace(/\.[a-z0-9]+$/i, "").split(/[-_]+/)
    .filter((w) => w && !/^\d+$/.test(w) && w.length > 1)
    .slice(0, 10);
  const human = words.map((w) => (/^[a-z]+$/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
  if (human.length >= 12) return human.slice(0, 110);
  return `${topic} 관련 보도 사진`.slice(0, 110);
}

/* 캡션 출처명. 알려진 매체는 계약 모듈 매핑이 바꾸고, 모르는
   호스트는 도메인이 아니라 사이트 이름 형태로 적는다. */
export function sourceNameFromPageUrl(pageUrl) {
  try {
    const host = new URL(pageUrl).host.toLowerCase().replace(/^www\./, "");
    const known = creditNameFor(host, pageUrl);
    if (known) return known;
    const label = host.split(".").slice(0, -1).join(" ") || host;
    return label.split(/[- ]+/).filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  } catch { return ""; }
}

/* 주제 토큰이 겹치는 것만으로는 의미가 없다. 출처 페이지 주소에
   주제 전체가 이어진 구(예: final-fantasy-resonance)로 들어 있는
   결과만 남긴다. 토큰 일부만 겹치는 동음이의·옆 주제 사진은
   넣지 않는다(2026-12-25 지시). */
export function relevantImageResults(results, tokens) {
  if (!tokens.length) return [];
  const phrase = tokens.join("-");
  const spaced = tokens.join(" ");
  return results.filter((r) => {
    const hay = `${r.pageUrl} ${r.url}`.toLowerCase().replace(/_/g, "-");
    return hay.includes(phrase) || hay.includes(spaced);
  });
}

export async function searchBodyImages(input, fetchFn = fetch, limit = 12) {
  const topic = deriveSearchTopic(input);
  if (!topic || topic.length < 3) return [];
  const tokens = topicTokensOf(input);
  /* 한 쿼리만 던지면 대표 썸네일 한 장으로 끝난다. 장면 종류별로
     나눠 던져 공식 스크린샷·전투·키아트·트레일러 장면을 골고루
     취합한다. 전부 따옴표 검색이라 동음이의 사진은 섞이지 않는다. */
  /* 따옴표+장면 단어는 빈 결과 페이지가 돌아온다(2026-12-25 실측).
     따옴표 없이 던지고, 주제 전체 구가 출처 주소에 있는 결과만
     relevantImageResults가 남기므로 동음이의는 걸러진다. */
  const queries = [
    `${topic} screenshot`,
    `${topic} gameplay`,
    `${topic} key art`,
    `${topic} trailer`,
  ];
  const pages = await Promise.all(queries.map(async (q) => {
    try {
      const res = await fetchFn("https://www.bing.com/images/search?q=" + encodeURIComponent(q) + "&count=24", {
        headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9,ko;q=0.8" },
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? parseBingImageResults(await res.text()) : [];
    } catch { return []; }
  }));
  const seen = new Set();
  const out = [];
  for (const r of relevantImageResults(pages.flat(), tokens)) {
    if (!isUsableImageUrl(r.url)) continue;
    if (isNonSceneImage({ url: r.url, page_url: r.pageUrl }) || /banner/i.test(r.url)) continue;
    const key = normalizedImageKey(r.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      url: r.url,
      alt: altFromPageUrl(r.pageUrl, topic),
      source: sourceNameFromPageUrl(r.pageUrl),
      page_url: r.pageUrl,
      kind: "search",
    });
    if (out.length >= limit) break;
  }
  return out;
}
