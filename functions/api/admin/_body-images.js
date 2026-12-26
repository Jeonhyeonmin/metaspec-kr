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

/* 위키미디어 공용 파일 검색. 뉴스·공식 이미지가 검색에서 안 잡히는
   주제(드라마·영화)도 장면·촬영지·출연진 사진을 얻을 수 있다.
   파일 제목에 핵심 토큰이 겹치고 로고·아이콘이 아닌 것만 쓴다. */
export async function searchWikimediaImages(topic, tokens, fetchFn = fetch, limit = 6) {
  if (!topic) return { images: [], raw: 0 };
  const params = new URLSearchParams({
    action: "query", format: "json", generator: "search",
    gsrsearch: `${topic} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "20",
    prop: "imageinfo", iiprop: "url|size", iiurlwidth: "1280",
  });
  try {
    const res = await fetchFn("https://commons.wikimedia.org/w/api.php?" + params.toString(), {
      headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { images: [], raw: 0 };
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {}).sort((a, b) => (a.index || 99) - (b.index || 99));
    const need = Math.min(2, tokens.length || 1);
    const images = [];
    for (const page of pages) {
      const info = page?.imageinfo?.[0];
      const url = String(info?.thumburl || info?.url || "").split("?")[0];
      const fileTitle = String(page?.title || "").replace(/^File:/i, "").replace(/\.[a-z0-9]+$/i, "");
      if (!/^https?:\/\//.test(url) || /\.svg$/i.test(url)) continue;
      if ((info?.width || 0) < 600) continue;
      const hay = `${fileTitle} ${url}`.toLowerCase();
      if (tokens.length && tokens.filter((t) => hay.includes(t)).length < need) continue;
      const alt = fileTitle.replace(/_/g, " ").trim();
      if (alt.length < 12 || isNonSceneImage({ url, alt })) continue;
      images.push({ url, alt: alt.slice(0, 110), source: "Wikimedia Commons", page_url: String(info?.descriptionurl || ""), kind: "wikimedia" });
      if (images.length >= limit) break;
    }
    return { images, raw: pages.length };
  } catch { return { images: [], raw: 0 }; }
}

export async function searchBodyImagesWithDiagnostics(input, fetchFn = fetch, limit = 12) {
  const topic = deriveSearchTopic(input);
  const tokens = topicTokensOf(input);
  const diagnostics = { topic, tokens, queries: [], rawResults: 0, relevant: 0, wikimediaRaw: 0, rejected: { unusable: 0, nonScene: 0, duplicate: 0 }, kept: 0 };
  if (!topic || topic.length < 3) {
    diagnostics.reason = "검색 주제를 만들지 못함";
    return { images: [], diagnostics };
  }
  /* 게임 전용 장면 단어(screenshot·gameplay)만 던지면 드라마·영화
     주제는 결과가 거의 없었다(id=55: screenshot 쿼리 원본 2건).
     주제 자체와 출연진·공식 스틸·장면 단어를 함께 던진다. */
  const korean = /[가-힣]/.test(topic);
  const queries = [...new Set((korean
    ? [topic, `${topic} 스틸컷`, `${topic} 공식 사진`, `${topic} 출연진`]
    : [topic, `${topic} cast`, `${topic} official stills`, `${topic} screenshot`, `${topic} key art`, `${topic} trailer`]
  ).filter(Boolean))];
  diagnostics.queries = queries;
  const [pages, wikimedia] = await Promise.all([
    Promise.all(queries.map(async (q) => {
      try {
        const res = await fetchFn("https://www.bing.com/images/search?q=" + encodeURIComponent(q) + "&count=24", {
          headers: { "user-agent": BROWSER_UA, "accept-language": "en-US,en;q=0.9,ko;q=0.8" },
          signal: AbortSignal.timeout(8000),
        });
        return res.ok ? parseBingImageResults(await res.text()) : [];
      } catch { return []; }
    })),
    searchWikimediaImages(topic, tokens, fetchFn),
  ]);
  const raw = pages.flat();
  diagnostics.rawResults = raw.length;
  diagnostics.wikimediaRaw = wikimedia.raw;
  const relevant = relevantImageResults(raw, tokens);
  diagnostics.relevant = relevant.length;
  const seen = new Set();
  const out = [];
  const push = (img) => {
    if (!isUsableImageUrl(img.url)) { diagnostics.rejected.unusable++; return; }
    if (isNonSceneImage(img) || /banner/i.test(img.url)) { diagnostics.rejected.nonScene++; return; }
    const key = normalizedImageKey(img.url);
    if (seen.has(key)) { diagnostics.rejected.duplicate++; return; }
    seen.add(key);
    out.push(img);
  };
  for (const r of relevant) {
    if (out.length >= limit) break;
    push({
      url: r.url,
      alt: altFromPageUrl(r.pageUrl, topic),
      source: sourceNameFromPageUrl(r.pageUrl),
      page_url: r.pageUrl,
      kind: "search",
    });
  }
  for (const img of wikimedia.images) {
    if (out.length >= limit) break;
    push(img);
  }
  diagnostics.kept = out.length;
  if (!out.length) {
    diagnostics.reason = raw.length === 0 && wikimedia.raw === 0
      ? `검색 원본 0건(주제: ${topic})`
      : relevant.length === 0 && !wikimedia.images.length
        ? `검색 원본 ${raw.length}건·위키미디어 ${wikimedia.raw}건이 전부 주제 토큰(${tokens.join(", ")}) 불일치로 탈락`
        : `관련 후보 ${relevant.length + wikimedia.images.length}건이 전부 사용 불가 ${diagnostics.rejected.unusable}·비장면 ${diagnostics.rejected.nonScene}·중복 ${diagnostics.rejected.duplicate}으로 탈락`;
  }
  return { images: out, diagnostics };
}

export async function searchBodyImages(input, fetchFn = fetch, limit = 12) {
  return (await searchBodyImagesWithDiagnostics(input, fetchFn, limit)).images;
}
