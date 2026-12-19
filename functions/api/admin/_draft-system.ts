/* 후보 → 초안 시스템.
   예전 create_draft는 편집 브리프 주석만 넣은 빈 껍데기를 만들어
   분류·태그·분량·표·이미지·출처 기본기로 품질 게이트에서 막혔다.
   이제 후보 1건을 출처 재료 수집 → 조사 → 기획 → 작성 → 사실 검증 →
   편집 → 품질 게이트까지 한 번에 돌리고, 기본기는 결정적 수리로
   보장한다. 게이트를 통과하지 못하면 통과한 척 저장하지 않고
   차단 사유를 그대로 돌려준다. */
import { ensureCandidateColumns, mergedCrossSources } from "./_candidate-i18n";
import { extractImages, extractText, repairDraftBasics, selectImages } from "./_draft-repair.js";
import { runAgent } from "./agents/_runner";
import { runQualityGate } from "./quality-gate/_gate";
import { countFactCheckClaims, ensureFactCheckClaims } from "./_fact-check-repair.js";
import { slugify } from "./_lib";
import { editorialDecision } from "./agents/_editorial-contract.js";
import { BODY_CHARS, proseChars } from "./_post-rules";
import { deriveDataFeatures, extractContextMetrics, mergeDataFeatures, saveReconciledArticleMetadata } from "./_data-features.js";
import { deterministicRepair } from "./_deterministic-repair";
import { resolveCandidateCategory } from "./_category-classifier.js";

async function fetchPage(url: string) {
  try {
    const res = await fetch(url, { headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const html = await res.text();
    return { html, text: extractText(html) };
  } catch { return null; }
}

/* 스팀 검색으로 이미지와 데이터 기능 실측값을 함께 가져온다.
   데이터(가격·긍정률·한국어 지원·출시일 등)는 게임명이 실제로
   맞는 경우에만 채운다. 제목 토큰이 겹치지 않는 첫 검색 결과를
   다른 게임 데이터로 붙이면 가상 수치와 다름없다. */
function steamNameMatches(query: string, appName: string) {
  const norm = (s: string) => String(s || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ").trim();
  const q = norm(query), a = norm(appName);
  if (!q || !a) return false;
  if (q.includes(a) || a.includes(q)) return true;
  const qTokens = new Set(q.split(" ").filter((t) => t.length > 2));
  const aTokens = a.split(" ").filter((t) => t.length > 2);
  return aTokens.length > 0 && aTokens.filter((t) => qTokens.has(t)).length >= Math.ceil(aTokens.length / 2);
}

async function steamLookup(title: string) {
  const queries = [...new Set([title.split(/[-:|]/)[0].trim(), title.split(/\s+/).slice(0, 4).join(" ")].filter(Boolean))];
  const results = await Promise.all(queries.map(async (q) => {
    try {
      const search = await fetch("https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(q) + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const data: any = await search.json().catch(() => null);
      const app = (data?.items || []).find((item: any) => steamNameMatches(title, item?.name || "")) || data?.items?.[0];
      if (!app?.id) return { images: [], data: null };
      const detail = await fetch("https://store.steampowered.com/api/appdetails?appids=" + app.id + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const detailData: any = await detail.json().catch(() => null);
      const info = detailData?.[app.id]?.data;
      const shots = (info?.screenshots || []).map((s: any) => ({ url: s.path_full, alt: `${app.name} 공식 스크린샷`, source: "Steam 공식 스토어" }));
      if (info?.header_image) shots.unshift({ url: info.header_image, alt: `${app.name} 공식 대표 이미지`, source: "Steam 공식 스토어" });
      let steamData: any = null;
      if (info && steamNameMatches(title, info.name || app.name || "")) {
        steamData = { game: info.name, appId: Number(app.id), steamAppId: Number(app.id) };
        if (info.developers?.[0]) steamData.developer = info.developers[0];
        if (info.publishers?.[0]) steamData.publisher = info.publishers[0];
        if (info.is_free) steamData.priceKrw = 0;
        else if (info.price_overview?.final) steamData.priceKrw = Math.round(info.price_overview.final / 100);
        if (info.release_date?.date) steamData.releaseDate = info.release_date.date;
        if (info.supported_languages) steamData.koreanSupport = /한국어/.test(info.supported_languages) ? "한국어 지원" : "한국어 미지원";
        if (info.controller_support) steamData.gamepad = info.controller_support === "full" ? "게임패드 완전 지원" : "게임패드 부분 지원";
        if (info.drm_notice) steamData.drm = String(info.drm_notice).replace(/<[^>]+>/g, "").slice(0, 80);
        try {
          const reviews = await fetch("https://store.steampowered.com/appreviews/" + app.id + "?json=1&language=all&purchase_type=all&num_per_page=0", { signal: AbortSignal.timeout(8000) });
          const reviewData: any = await reviews.json().catch(() => null);
          const summary = reviewData?.query_summary;
          if (summary?.total_reviews > 0) {
            const positive = Math.round((summary.total_positive / summary.total_reviews) * 100);
            steamData.steamPositiveRate = positive;
            steamData.steamReviewRadar = { overallPositive: positive, totalReviews: summary.total_reviews };
          }
        } catch {}
      }
      return { images: shots, data: steamData };
    } catch { return { images: [], data: null }; }
  }));
  return results.find((r) => r.data) || results.find((r) => r.images.length) || { images: [], data: null };
}

async function steamImages(title: string) {
  return (await steamLookup(title)).images;
}

export async function gatherMaterial(db: any, candidate: any) {
  await ensureCandidateColumns(db);
  const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
  const cross = mergedCrossSources(candidate, poolRows.results || []).slice(0, 4);
  const sourceUrls = [candidate.url, ...cross.map((c: any) => c.url)].filter((u: any) => /^https?:\/\//.test(u || ""));
  /* 출처 페이지를 병렬로 가져온다. 순차 fetch는 페이지마다 8초씩
     쌓여 재료 단계만으로 30초를 넘길 수 있었다. */
  const [pages, steam] = await Promise.all([
    Promise.all(sourceUrls.slice(0, 4).map(async (url) => ({ url, page: await fetchPage(url) }))),
    steamLookup(String(candidate.title || "")),
  ]);
  const materials: any[] = [];
  let images: any[] = [];
  for (const { url, page } of pages) {
    if (!page) continue;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    materials.push({ url, host, excerpt: page.text.slice(0, 3500) });
    images.push(...extractImages(page.html, url, host));
  }
  /* 이미지 장수만이 아니라 출처 다양성도 본다. 한 출처가 75%를
     넘으면 게이트에서 막히므로 스팀 공식 이미지를 추가로 섞는다. */
  const picked4 = selectImages(images, 4);
  const hostCounts: Record<string, number> = {};
  for (const img of picked4) { try { const h = new URL(img.url).host; hostCounts[h] = (hostCounts[h] || 0) + 1; } catch {} }
  const topShare = picked4.length ? Math.max(...Object.values(hostCounts)) / picked4.length : 1;
  if (picked4.length < 4 || topShare > 0.75) {
    images.push(...steam.images);
    /* 쇼케이스처럼 제목으로 스팀 검색이 안 되는 후보는 본문에
       인용된 게임명을 검색어로 쓴다. */
    if (selectImages(images, 4).length < 4 || new Set(selectImages(images, 4).map((i: any) => { try { return new URL(i.url).host; } catch { return ""; } })).size < 2) {
      const quoted = [...materials.map((m: any) => m.excerpt).join(" ").matchAll(/["“]([A-Z][A-Za-z0-9:' -]{3,40})["”]/g)].map((m: any) => m[1].trim());
      const foundSets = await Promise.all([...new Set(quoted)].slice(0, 3).map((q) => steamImages(q)));
      const found = foundSets.find((set) => set.length);
      if (found) images.push(...found.slice(0, 3));
    }
  }
  /* 재료 지표도 연도·기간 나열이 아니라 판매량·이용자·가격처럼
     판단에 쓰는 수치만 문맥 라벨과 함께 뽑는다. */
  const summaryText = `${candidate.summary_ko || ""} ${candidate.summary || ""} ${candidate.analysis_angle || ""} ${materials.map((m: any) => m.excerpt).join(" ")}`;
  const metrics: any[] = extractContextMetrics(summaryText, 6).map((m: any) => ({ ...m, note: "후보 원문 기준" }));
  return { cross, sourceUrls: [...new Set(sourceUrls)], materials, imageCandidates: selectImages(images, 8), metrics, steamData: steam.data };
}


/* 단계별 상태 머신.
   예전에는 조사→기획→작성→사실 검증→편집→게이트를 waitUntil 백그라운드
   한 번에 돌렸다. Pages Functions의 백그라운드 실행이 중간에 강제
   종료되면 catch조차 타지 않아 draft_started_at만 남아 영구히
   "생성 중"으로 굳었다(귀무자 후보 등). 이제 단계마다 결과를
   draft_state_json에 저장하고, 화면이 advance 요청으로 다음 단계를
   이어 실행한다. 어느 단계에서 끊겨도 마지막 완료 단계부터 재개된다. */
export function initialDraftState(existingArticleId?: number) {
  return { stage: "material", round: 0, existingArticleId: existingArticleId || null, articleId: null };
}


/* 재료 출처를 article_sources에 등록한다. 등록이 빠진 경로는 본문
   출처 링크가 전부 "원자료에 없는 링크"로 차단되고 게이트 재실행
   수리 컨텍스트에도 없어 차단이 사라지지 않았다. */
async function registerArticleSources(db: any, candidate: any, articleId: number, sourceUrls: string[]) {
  for (const url of sourceUrls || []) {
    await db.prepare("INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(articleId, candidate.source_id || null, "supporting", url, url, candidate.title).run().catch(() => null);
  }
}

function slimCandidate(candidate: any) {
  /* candidate 원본 행에는 draft_state_json(재료·조사·초안 전체)이
     들어 있다. 그대로 AI 입력에 넣으면 단계가 진행될수록 같은
     내용이 재귀적으로 중복돼 입력이 수만 자로 불어나고 응답이
     느려져 시간 초과가 났다. 필요한 필드만 넘긴다. */
  const { id, title, title_ko, url, summary, summary_ko, topic, category, analysis_angle } = candidate || {};
  return { id, title, title_ko, url, summary: String(summary || "").slice(0, 1200), summary_ko: String(summary_ko || "").slice(0, 1200), topic, category, analysis_angle: String(analysis_angle || "").slice(0, 800) };
}

function draftInput(candidate: any, state: any, stage = "research") {
  const material = state.material;
  const excerptLimit = stage === "research" ? 3500 : stage === "writing" || stage === "editing" || stage === "expand" ? 2200 : stage === "fact_check" ? 2500 : 0;
  return {
    candidate: slimCandidate(candidate),
    ...(excerptLimit ? { source_material: material.materials.map((m: any) => ({ ...m, excerpt: String(m.excerpt || "").slice(0, excerptLimit) })) } : {}),
    cross_sources: (material.cross || []).map((c: any) => ({ title: c.title, title_ko: c.title_ko, url: c.url, source_name: c.source_name })),
    ...(["writing", "editing", "expand"].includes(stage) ? { image_candidates: material.imageCandidates, _draft_context: state.draftContext } : {}),
    source_urls: material.sourceUrls,
    ...(material.steamData ? { steam_data: material.steamData } : {}),
    _basics_checklist: "제목 35~48자(개발사+게임명+핵심 발표+수치/인용구 훅)·description 110~130자 완결 문장·분류·태그 3~6개·카테고리 분량(게임 소식 산문 1,950~2,300자, 트렌드 2,000~3,000자, 게임 리뷰 3,000자 이상과 이미지 7장 이상, 섹션마다 산문 필수, 표만 있는 섹션 금지)·소제목·수치 표는 비교할 수치가 있을 때만(없으면 산문 분석만)·이미지 4장 이상(리뷰 7장)·캡션 출처·원본 출처 링크·독자 판단 마지막 줄 1줄 질문을 반드시 갖춘다. 데이터 기능(data_features)도 문맥에 맞게 골고루 채운다: metrics는 판단에 쓰는 수치가 있을 때만 최대 4개, poll 또는 reactions는 모든 글, 패치 글이면 patchHistory/patchDelta, 가격·할인이면 priceHistory/subscriptionInfo, 사양·성능이면 pcPortScorecard/fpsCheatSheet, 리뷰면 sentimentSplit/completionFunnel, 발표 검증이면 claimAudits. 값은 재료·steam_data에 있는 것만 쓰고 확인 안 된 값은 비워 둔다.",
    _category_instruction: candidate?.category
      ? "후보 카테고리는 '" + candidate.category + "'로 확정됐다. 기획·작성·편집 어느 단계에서도 다른 카테고리로 바꾸지 마라. " + (candidate.category === "게임 리뷰" ? "리뷰는 스팀 실측 긍정률·리뷰 수·한국 가격·공식 사양을 근거로 쓰고, 플레이 메모가 없으면 1인칭 플레이 경험을 만들지 않으며, '구매 가이드 및 종합 평가' 섹션으로 결론을 낸다." : candidate.category === "트렌드" ? "트렌드는 메타스펙이 직접 집계한 수치의 변화와 원인을 분석하고, 다른 웹진 목록을 옮기지 않는다." : "다른 웹진이 이미 낸 주제를 번역해 따라 내지 말고, 공식 발표와 수치 검증으로 독립 분석한다.")
      : undefined,
    ...(state.gateBlockers ? { _gate_blockers: state.gateBlockers } : {}),
  };
}

/* 한 단계만 실행하고 다음 상태(state)를 돌려준다. 던지면 호출자가
   draft_status를 failed로 되돌리고 state는 보존해 재시도 시 재개한다. */
export async function advanceDraftStage(env: any, db: any, candidate: any, actor: string, state: any) {
  /* 카테고리는 로테이션 목표가 아니라 주제 형식으로 정한다. 소식·
     트렌드 주제가 리뷰로 저장돼 있으면 초안 단계에서 바로잡고,
     저장된 상태의 기획·초안 카테고리도 같은 값으로 맞춘다. */
  candidate.category = resolveCandidateCategory(candidate);
  if (state.planning) state.planning.category = candidate.category;
  if (state.draft) state.draft.category = candidate.category;
  if (state.draftContext) state.draftContext.category = candidate.category;
  const stage = state.stage || "material";
  if (stage === "material") {
    const material = await gatherMaterial(db, candidate);
    /* 이미지 후보가 부족해도 초안 자체는 만든다. 부족분은 품질 게이트가
       표시하고 검수에서 채운다. 여기서 죽이면 단일 출처 후보는
       영원히 초안이 생기지 않는다. */
    state.material = material;
    state.draftContext = {
      title: candidate.title_ko || candidate.title,
      summary: candidate.summary_ko || candidate.summary || "",
      category: candidate.category || "게임 소식",
      tags: [candidate.topic].filter(Boolean),
      imageCandidates: material.imageCandidates,
      sourceUrls: material.sourceUrls,
      metrics: material.metrics,
    };
    state.stage = "research";
    return state;
  }
  /* 저장된 상태에 재료·초안이 없으면(중간 저장 유실 등) 죽지 않고
     해당 단계부터 다시 수집·작성한다. */
  if (!state.material) { state.stage = "material"; return state; }
  if ((stage === "fact_check" || stage === "editing" || stage === "expand") && !state.draft) {
    const existing = state.articleId ? await db.prepare("SELECT * FROM articles WHERE id = ?").bind(state.articleId).first().catch(() => null) : null;
    if (existing?.body_markdown) {
      state.draft = { title: existing.title, subtitle: existing.subtitle, summary: existing.summary, body_markdown: existing.body_markdown, category: candidate.category, tags: (() => { try { return JSON.parse(existing.tags_json || "[]"); } catch { return []; } })() };
    } else { state.stage = "writing"; return state; }
  }
  const input = draftInput(candidate, state, stage);
  if (stage === "research") {
    const research = await runAgent(env, "research", { candidateId: candidate.id, input, actor });
    state.research = research.output;
    state.stage = "planning";
    return state;
  }
  if (stage === "planning") {
    const planning = await runAgent(env, "planning", { candidateId: candidate.id, input: { ...input, research: state.research }, actor });
    state.planning = planning.output;
    /* 주제 형식으로 확정한 카테고리는 기획 AI가 바꾸지 못한다.
       로테이션은 맞는 형식의 후보를 고르는 가산점일 뿐, 소식
       주제를 리뷰로 바꾸는 근거가 아니다. */
    if (["게임 소식", "게임 리뷰", "트렌드", "유출 검증"].includes(candidate.category)) {
      state.planning.category = candidate.category;
      state.planning.article_type = candidate.category === "게임 리뷰" ? "review_buying_guide"
        : candidate.category === "트렌드" ? "data_analysis"
        : candidate.category === "유출 검증" ? "rumor_verification" : "breaking_news";
    }
    /* Editorial Agent 판단: 재료와 확인된 사실이 모두 없으면 길게
       쓰지 말고 보류 사유를 남기고 멈춘다. 그 외에는 판단 근거와
       기사 유형·파이프라인 깊이를 상태에 남겨 작성·검수가 이어받는다. */
    state.editorial = editorialDecision({ research: state.research, planning: state.planning, material: state.material });
    if (state.editorial.hard_hold) {
      throw Object.assign(new Error("기사 작성 보류: " + state.editorial.reasons.join(" ")), { status: 422, code: "editorial_hold" });
    }
    state.stage = "writing";
    return state;
  }
  if (stage === "writing") {
    /* 자동 재시도: 이전 시도가 기사 저장과 본문 확보까지 마치고 그
       뒤에서 끊겼으면 다시 쓰지 않고 사실 검증으로 넘긴다. 그대로
       재실행하면 같은 후보로 기사가 하나 더 생긴다. */
    if (state.articleId && state.draft?.body_markdown) {
      state.stage = "fact_check";
      return state;
    }
    /* 이전 시도가 기사 INSERT 직후 끊겼으면 다시 쓰지 않고 그 기사를
       이어받는다. 빈 껍데기(편집 브리프·500자 미만)는 이어받지 않는다. */
    if (!state.articleId && !state.existingArticleId) {
      const existing = await db.prepare("SELECT * FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidate.id).first();
      if (existing && existing.category && String(existing.body_markdown || "").length >= 500 && !String(existing.body_markdown).includes("편집 브리프")) {
        state.articleId = existing.id;
        state.draft = repairDraftBasics({
          title: existing.title, subtitle: existing.subtitle, summary: existing.summary,
          body_markdown: existing.body_markdown, category: candidate.category,
          tags: (() => { try { return JSON.parse(existing.tags_json || "[]"); } catch { return []; } })(),
        }, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
        await registerArticleSources(db, candidate, state.articleId, state.material.sourceUrls);
        state.stage = "fact_check";
        return state;
      }
    }
    const writing = await runAgent(env, "writing", {
      candidateId: candidate.id, articleId: state.existingArticleId || undefined,
      input: { ...input, research: state.research, plan: state.planning, article_type: state.planning?.article_type, editorial: state.editorial, _draft_context: { ...state.draftContext, category: state.planning.category, tags: state.planning.tags } },
      actor,
    });
    const articleId = Number((writing.effects as any)?.articleCreated || state.existingArticleId);
    if (!articleId) throw new Error("초안 기사 생성에 실패했습니다.");
    state.articleId = articleId;
    /* 수리가 본문 출처 목록에 넣는 링크(최대 4곳)가 전부 등록 출처여야
       게이트가 원자료에 없는 링크로 반려하지 않는다. 예전에는 3곳만
       등록해 네 번째 교차 출처 링크가 항상 차단됐다. */
    await registerArticleSources(db, candidate, articleId, state.material.sourceUrls);
    state.draft = repairDraftBasics({ ...writing.output, category: state.planning.category }, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
    state.stage = "fact_check";
    return state;
  }
  if (stage === "fact_check") {
    const factContext = { ...input, draft: state.draft, research: state.research };
    try {
      const factCheck = await runAgent(env, "fact_check", { candidateId: candidate.id, articleId: state.articleId, input: factContext, actor });
      state.factCheck = { ...(factCheck.effects as any), claimsTotal: await countFactCheckClaims(db, state.articleId) };
    } catch (error: any) {
      const repaired = await ensureFactCheckClaims(db, state.articleId, factContext);
      state.factCheck = { ...repaired, claimsTotal: repaired.after, error: String(error?.message || error) };
      if (!repaired.after) throw error;
    }
    if (!state.factCheck?.claimsTotal) {
      throw Object.assign(new Error("사실 검증 주장을 저장하지 못해 초안을 검수 단계로 넘기지 않았습니다."), { status: 422, code: "fact_check_no_claims" });
    }
    state.stage = "editing";
    return state;
  }
  if (stage === "editing" || stage === "expand") {
    const proseNow = proseChars(state.draft?.body_markdown || "");
    const proseMin = (BODY_CHARS[state.draft?.category] || BODY_CHARS["게임 소식"])[0];
    const editing = await runAgent(env, "editing", { candidateId: candidate.id, articleId: state.articleId, input: { ...input, draft: state.draft, research: { key_facts: state.research?.key_facts || [], unknowns: state.research?.unknowns || [] }, plan: { angle: state.planning?.angle, outline: state.planning?.outline }, _expand_instruction: stage === "expand" ? `품질 게이트를 통과하지 못했다. 아래 차단 사유를 전부 고쳐라. 이전 편집본 산문은 ${proseNow}자, 최소 ${proseMin}자다. 분량이 모자라면 source_material과 research.key_facts에 있는 사실만으로 각 소제목 섹션을 늘려 산문 ${proseMin + 150}~${proseMin + 450}자로 맞추고, 이미 충분하면 분량을 줄이지 마라. 같은 문장 반복, 없는 사실·수치·이미지·링크 생성, 표·캡션으로 분량 채우기는 금지한다. 차단 사유에 data_steam·data_poll이 있으면 poll 또는 reactions와 문맥에 맞는 데이터 기능을 재료·steam_data 값만으로 채워라. 지표·표·차트는 개수를 채우지 말고 판단에 쓰이지 않으면 지워라. 제목 길이·이미지 alt·캡션·금지 표현·출처 표기 같은 형식 사유는 본문 안에서 직접 고쳐라. 차단 사유: ${JSON.stringify(state.gateBlockers || [])}` : undefined, _draft_context: { ...state.draftContext, category: state.draft.category, tags: state.draft.tags } }, actor });
    state.draft = repairDraftBasics({ ...state.draft, ...editing.output, category: state.draft.category }, { ...state.draftContext, category: state.draft.category, tags: state.draft.tags });
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, slug = CASE WHEN slug LIKE '%-' || ? THEN ? ELSE slug END, status = 'in_review', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(state.draft.title, state.draft.subtitle || null, state.draft.summary || null, state.draft.body_markdown, state.draft.category, JSON.stringify(state.draft.tags || []), candidate.id, slugify(state.draft.slug_en || candidate.title), state.articleId).run();
    /* 데이터 기능 저장: 재료 실측(스팀·원문 수치·투표)을 바닥으로
       깔고 AI가 문맥에 맞게 고른 data_features를 얹는다. 발행 때
       frontmatter로 그대로 나가 위젯이 뜬다. */
    state.dataFeatures = await saveReconciledArticleMetadata(db, state.articleId,
      mergeDataFeatures(deriveDataFeatures({ material: state.material, draft: state.draft }), state.draft.data_features),
      state.draft.body_markdown);
    const toppedUp = await ensureFactCheckClaims(db, state.articleId, { ...input, draft: state.draft, research: state.research });
    state.factCheck = { ...state.factCheck, claimsTotal: toppedUp.after, claimsSupplemented: Number(state.factCheck?.claimsSupplemented || 0) + toppedUp.supplemented, evidenceInserted: Number(state.factCheck?.evidenceInserted || 0) + toppedUp.evidenceInserted };
    await registerArticleSources(db, candidate, state.articleId, state.material.sourceUrls);
    let gate = await runQualityGate(db, state.articleId, actor);
    /* 초안 완료 판정은 품질 게이트 통과와 같아야 한다. 결정적으로
       풀 수 있는 차단(지표·출처·차트·기본기)은 AI 보강으로 토큰을
       쓰기 전에 같은 수리 경로로 풀고 게이트를 다시 평가한다. */
    const unfixableEarly = new Set(["false_claim", "disputed_claim", "no_sources", "unverified_majority"]);
    if (gate?.outcome !== "publish_candidate" && !(gate?.blockers || []).some((b: any) => unfixableEarly.has(b.code))) {
      const repair = await deterministicRepair(db, state.articleId).catch(() => null);
      if (repair?.changed) {
        const repairedArticle = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(state.articleId).first().catch(() => null);
        if (repairedArticle?.body_markdown) {
          state.draft = { ...state.draft, title: repairedArticle.title, subtitle: repairedArticle.subtitle, summary: repairedArticle.summary, body_markdown: repairedArticle.body_markdown, category: repairedArticle.category, tags: (() => { try { return JSON.parse(repairedArticle.tags_json || "[]"); } catch { return state.draft.tags; } })() };
        }
        gate = await runQualityGate(db, state.articleId, actor) || gate;
      }
    }
    state.gate = gate;
    /* 게이트 결과와 무관하게 초안은 완성된 것으로 저장한다. 예전에는
       게이트 미통과 시 사실 검증과 편집을 한 번 더 돌려 할당량과
       시간을 소모하고 그 과정에서 실패하면 초안이 사라졌다. 발행
       차단은 품질 게이트와 사람 승인이 담당한다. */
    state.gateBlockers = gate?.blockers;
    /* 분량·빈 섹션·주장 누락은 여기서 끝내지 않는다. 보강을 별도
       단계로 돌리면 advance 요청마다 90초 예산이 새로 주어져, 한
       단계 안에서 재작성을 욱여넣다 시간 초과로 포기하던 문제가 없다.
       최대 1회까지만 보강하고, 그래도 모자라면 차단 사유를 남긴 채
       검수 대기로 저장한다(통과한 척하지 않는다). */
    /* 차단 코드 목록에 없는 사유(제목 길이·이미지 수·금지 표현 등)나
       차단 없이 점수만 30점 미만인 경우도 보강 단계를 타야 한다.
       목록 방식으로 거르면 그 초안은 needs_revision으로 굳어 발행이
       막힌다(id=22). 편집으로 못 고치는 사실 판정만 제외하고, 최대 1회로 제한한다. */
    const unfixable = new Set(["false_claim", "disputed_claim", "no_sources", "unverified_majority"]);
    const fixable = gate?.outcome !== "publish_candidate"
      && !(gate?.blockers || []).some((b: any) => unfixable.has(b.code));
    if (fixable && Number(state.round || 0) < 1) {
      state.round = Number(state.round || 0) + 1;
      state.stage = "expand";
      return state;
    }
    await db.prepare("UPDATE article_candidates SET status = 'drafted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(candidate.id).run();
    state.stage = "done";
    return state;
  }
  state.stage = "done";
  return state;
}

/* 동기 실행이 필요한 호출자용 래퍼. 단계 머신을 끝까지 돌린다. */
export async function createDraftFromCandidate(env: any, db: any, candidate: any, actor: string, existingArticleId?: number) {
  let state: any = initialDraftState(existingArticleId);
  for (let i = 0; i < 12 && state.stage !== "done"; i++) {
    state = await advanceDraftStage(env, db, candidate, actor, state);
  }
  return { articleId: state.articleId, gate: state.gate, factCheck: state.factCheck, imageCandidates: state.material?.imageCandidates?.length || 0, sourceUrls: state.material?.sourceUrls || [] };
}
