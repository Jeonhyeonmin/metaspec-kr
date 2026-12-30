/* 비Steam 본문 이미지 폴백.
   임의 HTML img 크롤링과 임의 매체 이미지 검색은 제거했다.
   공식 플랫폼, 퍼블리셔, 프레스킷 허용 목록 도메인에서 찾은
   이미지만 후보로 남긴다. */
import { isUsableImageUrl, normalizedImageKey } from "./_draft-repair.js";
import { deriveSearchTopic, topicTokensOf } from "./_web-research.js";
import { creditNameFor } from "./_article-contract.js";
import { isNonSceneImage } from "./_image-fitness.js";
import { filterImageCandidates, isOfficialImageHost } from "./_image-pipeline.js";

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
  for (const m of text.matchAll(/"purl":"([^"]+)"[^{}]*?"murl":"([^"]+)"(?:[^{}]*?"t":"([^"]*)")?/g)) {
    out.push({ pageUrl: m[1], url: m[2], title: m[3] || "" });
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

/* 관련성: 주제 전체 구가 있거나 핵심 토큰 두 개 이상이 출처
   주소·이미지 주소·결과 제목에 겹쳐야 한다. 전체 구만 요구하면
   "Harry Potter HBO series"처럼 토큰이 넷인 주제는 주소에 그 구가
   그대로 있는 결과가 없어 후보 0건이 됐다(id=55). 토큰 하나만
   겹치는 동음이의(Resonance 쇼크업소버)는 여전히 걸러진다. */
export function relevantImageResults(results, tokens) {
  if (!tokens.length) return [];
  const phrase = tokens.join("-");
  const spaced = tokens.join(" ");
  const need = Math.min(2, tokens.length);
  return results.filter((r) => {
    const hay = `${r.pageUrl || ""} ${r.url || ""} ${r.title || ""}`.toLowerCase().replace(/_/g, "-");
    if (hay.includes(phrase) || hay.includes(spaced)) return true;
    return tokens.filter((t) => hay.includes(t)).length >= need;
  });
}

const OFFICIAL_SEARCH_DOMAINS = [
  "playstation.com", "xbox.com", "nintendo.com", "epicgames.com",
  "ea.com", "ubisoft.com", "square-enix.com", "bandainamcoent.com",
  "capcom.com", "sega.com", "krafton.com", "nexon.com", "netmarble.com",
  "ncsoft.com", "smilegate.com", "pearlabyss.com",
];

export async function searchBodyImagesWithDiagnostics(input, fetchFn = fetch, limit = 12) {
  const topic = deriveSearchTopic(input);
  const tokens = topicTokensOf(input);
  const diagnostics = { topic, tokens, queries: [], rawResults: 0, relevant: 0, rejected: { unusable: 0, nonScene: 0, duplicate: 0, notOfficial: 0 }, kept: 0 };
  if (!topic || topic.length < 3) {
    diagnostics.reason = "검색 주제를 만들지 못함";
    return { images: [], diagnostics };
  }
  const queries = [0, 5, 10].map((start) => {
    const sites = OFFICIAL_SEARCH_DOMAINS.slice(start, start + 5).map((d) => `site:${d}`).join(" OR ");
    return `(${sites}) "${topic}" screenshot OR "key art"`;
  });
  diagnostics.queries = queries;
  const pages = await Promise.all(queries.map(async (q) => {
    try {
      const res = await fetchFn("https://www.bing.com/images/search?q=" + encodeURIComponent(q) + "&count=12", {
        headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9,ko;q=0.8" },
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? parseBingImageResults(await res.text()) : [];
    } catch { return []; }
  }));
  const raw = pages.flat();
  diagnostics.rawResults = raw.length;
  const relevant = relevantImageResults(raw, tokens);
  diagnostics.relevant = relevant.length;
  const candidates = [];
  for (const r of relevant) {
    if (!isOfficialImageHost(r.pageUrl) && !isOfficialImageHost(r.url)) {
      diagnostics.rejected.notOfficial++;
      continue;
    }
    const img = {
      url: r.url,
      alt: altFromPageUrl(r.pageUrl, topic),
      source: sourceNameFromPageUrl(r.pageUrl),
      page_url: r.pageUrl,
      kind: "official",
      sourceKind: "official",
    };
    if (!isUsableImageUrl(img.url)) { diagnostics.rejected.unusable++; continue; }
    if (isNonSceneImage(img)) { diagnostics.rejected.nonScene++; continue; }
    candidates.push(img);
  }
  const { kept, rejected } = filterImageCandidates(candidates);
  diagnostics.rejected.duplicate = rejected.filter((r) => r.reason === "duplicate").length;
  diagnostics.rejected.unusable += rejected.filter((r) => r.reason !== "duplicate").length;
  const out = kept.slice(0, limit);
  diagnostics.kept = out.length;
  if (!out.length) {
    diagnostics.reason = `공식 허용 목록 이미지 0건(주제: ${topic}, 원본 ${raw.length}건, 비공식 탈락 ${diagnostics.rejected.notOfficial}건)`;
  }
  return { images: out, diagnostics };
}

export async function searchBodyImages(input, fetchFn = fetch, limit = 12) {
  return (await searchBodyImagesWithDiagnostics(input, fetchFn, limit)).images;
}
