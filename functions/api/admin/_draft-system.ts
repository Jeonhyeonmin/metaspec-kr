/* 후보 → 초안 시스템.
   예전 create_draft는 편집 브리프 주석만 넣은 빈 껍데기를 만들어
   분류·태그·분량·표·이미지·출처 기본기로 품질 게이트에서 막혔다.
   이제 후보 1건을 출처 재료 수집 → 조사 → 기획 → 작성 → 사실 검증 →
   편집 → 품질 게이트까지 한 번에 돌리고, 기본기는 결정적 수리로
   보장한다. 게이트를 통과하지 못하면 통과한 척 저장하지 않고
   차단 사유를 그대로 돌려준다. */
import { ensureCandidateColumns, mergedCrossSources, normalizeCandidateAnalysisAngle } from "./_candidate-i18n";
import { isOwnDataCandidate } from "./operations/_ops";
import { extractImages, extractText, repairDraftBasics, selectImages } from "./_draft-repair.js";
import { runAgent } from "./agents/_runner";
import { runQualityGate } from "./quality-gate/_gate";
import { countFactCheckClaims, ensureFactCheckClaims } from "./_fact-check-repair.js";
import { slugify } from "./_lib";
import { assessResearchDossier, buildResearchDossier, editorialDecision, mergeResearchOutputs } from "./agents/_editorial-contract.js";
import { BODY_CHARS, proseChars } from "./_post-rules";
import { deriveDataFeatures, extractContextMetrics, mergeDataFeatures, saveReconciledArticleMetadata } from "./_data-features.js";
import { deterministicRepair } from "./_deterministic-repair";
import { resolveCandidateCategory } from "./_category-classifier.js";
import { findHeroImage } from "./_hero-image.js";
import { searchBodyImages } from "./_body-images.js";
import { fetchSteamDataByAppId, registerArticleSources as registerSourcesShared, steamAppIdsFromUrls } from "./_article-sources.js";
import { classifySourceKind, deriveSearchTopic, gatherWebMaterial, summarizeSearchDiagnostics } from "./_web-research.js";
import { acceptEditedProse, buildSourceMaterial, expandInstruction, mergeMaterial, shouldReresearch, STAGE_MATERIAL_CAPS, unusedMaterialFacts } from "./_length-expand.js";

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

async function steamLookup(title: string, topic = "", sourceUrls: string[] = []) {
  /* 재료 출처에 스팀 앱 ID가 있으면 이름 대조 없이 그 앱을 쓴다.
     한국어 제목은 스팀 영문명과 토큰이 겹치지 않아 검색 대조에서
     탈락하고 appId만 남아 긍정률·가격이 비었다. */
  for (const appId of steamAppIdsFromUrls(sourceUrls)) {
    const found = await fetchSteamDataByAppId(appId);
    if (found?.data) return found;
  }
  const queries = [...new Set([topic, title.split(/[-:|]/)[0].trim(), title.split(/\s+/).slice(0, 4).join(" ")].filter(Boolean))];
  const results = await Promise.all(queries.map(async (q) => {
    try {
      const search = await fetch("https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(q) + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const data: any = await search.json().catch(() => null);
      const app = (data?.items || []).find((item: any) => steamNameMatches(title, item?.name || "") || steamNameMatches(topic, item?.name || ""));
      if (!app?.id) return { images: [], data: null };
      const detail = await fetch("https://store.steampowered.com/api/appdetails?appids=" + app.id + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const detailData: any = await detail.json().catch(() => null);
      const info = detailData?.[app.id]?.data;
      const shots = (info?.screenshots || []).map((s: any, i: number) => ({ url: s.path_full, alt: `${app.name} 공식 스크린샷 ${i + 1}`, source: "Steam 공식 스토어" }));
      if (info?.header_image) shots.unshift({ url: info.header_image, alt: `${app.name} 공식 대표 이미지`, source: "Steam 공식 스토어" });
      let steamData: any = null;
      if (info && (steamNameMatches(title, info.name || app.name || "") || steamNameMatches(topic, info.name || app.name || ""))) {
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

export async function gatherMaterial(db: any, candidate: any) {
  await ensureCandidateColumns(db);
  const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
  /* 독자 데이터 후보에 다른 매체 기사를 재료로 붙이면 인용 기반
     기사가 된다. 자체 집계 주제는 자체 데이터와 공식 자료만 쓴다. */
  const cross = isOwnDataCandidate(candidate) ? [] : mergedCrossSources(candidate, poolRows.results || []).slice(0, 4);
  const sourceUrls = [candidate.url, ...cross.map((c: any) => c.url)].filter((u: any) => /^https?:\/\//.test(u || ""));
  /* 출처 페이지를 병렬로 가져온다. 순차 fetch는 페이지마다 8초씩
     쌓여 재료 단계만으로 30초를 넘길 수 있었다. */
  /* 후보 기사 하나만 읽으면 쓸 사실이 모자라 본문이 짧게 멈춘다.
     주제를 직접 검색해 공식 발표·개발사 자료·뉴스·커뮤니티 글까지
     취합한다. 독자 데이터 후보는 다른 매체 인용이 되면 안 되므로
     공식·백과 출처만 검색으로 보강한다. */
  const ownData = isOwnDataCandidate(candidate);
  const [pages, steam, searched, searchedImages] = await Promise.all([
    Promise.all(sourceUrls.slice(0, 4).map(async (url) => ({ url, page: await fetchPage(url) }))),
    steamLookup(String(candidate.title || ""), String(candidate.topic || ""), sourceUrls),
    gatherWebMaterial(candidate, { excludeUrls: sourceUrls, officialOnly: ownData }).catch(() => []),
    /* 본문 이미지는 후보 기사에만 기대지 않고 주제를 이미지
       검색으로 직접 찾아 섞는다(검증되지 않은 출처도 캡션·출처
       표기와 함께 쓴다). 독자 데이터 후보는 다른 매체 이미지가
       인용처럼 보이지 않게 공식 이미지 경로만 쓴다. */
    ownData ? Promise.resolve([]) : searchBodyImages(candidate).catch(() => []),
  ]);
  const materials: any[] = [];
  let images: any[] = [];
  for (const { url, page } of pages) {
    if (!page) continue;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    materials.push({ url, host, kind: classifySourceKind(url, deriveSearchTopic(candidate)), excerpt: page.text.slice(0, 3500) });
    images.push(...extractImages(page.html, url, host, `${candidate.title || ""} ${candidate.topic || ""}`));
  }
  materials.push(...searched);
  for (const m of searched) images.push(...(m.images || []));
  images.push(...searchedImages);
  const allSourceUrls = [...new Set([...sourceUrls, ...searched.map((m: any) => m.url)])];
  /* 이미지 장수·출처 다양성을 채우려고 스팀 이미지를 섞지 않는다.
     그 보강이 무관한 게임 사진을 후보에 넣었다. 출처 페이지에서
     주제와 맞는 이미지가 하나도 없을 때만 대표 이미지 1장을 쓴다.
     수집 시점에 후보에 붙여 둔 대표 이미지(자체 데이터 후보)를
     먼저 쓰고, 그것도 없으면 주제와 연결된 이미지를 결정적으로
     확보한다. 이 보장이 없으면 재무 공시처럼 이미지 없는 후보는
     대표 이미지 차단에 걸려 수정 요청으로도 풀리지 않는다. */
  if (candidate.image_url) {
    images.unshift({ url: candidate.image_url, alt: candidate.image_alt || "", source: candidate.image_source || "" });
  }
  /* 스팀 공식 스크린샷도 본문 이미지 후보로 섞는다. 예전에는
     이미지가 0장일 때만 대표 1장을 써서 본문이 글만 이어졌다. */
  images.push(...steam.images.slice(0, 5));
  if (images.length < 3) {
    const hero = await findHeroImage(candidate).catch(() => null);
    if (hero) images.push(hero);
  }
  /* 재료 지표도 연도·기간 나열이 아니라 판매량·이용자·가격처럼
     판단에 쓰는 수치만 문맥 라벨과 함께 뽑는다. */
  const summaryText = `${candidate.summary_ko || ""} ${candidate.summary || ""} ${candidate.analysis_angle || ""} ${materials.map((m: any) => m.excerpt).join(" ")}`;
  const metrics: any[] = extractContextMetrics(summaryText, 6).map((m: any) => ({ ...m, note: "후보 원문 기준" }));
  /* 스팀 앱은 확인됐는데 긍정률·가격이 비면 작성 전에 실측으로
     채운다. appId만 넘기면 AI가 빈 필드를 그대로 두고
     data_steam 차단이 검수까지 따라온다. */
  let steamData = steam.data;
  const steamAppId = Number(steamData?.appId || steamData?.steamAppId || steamAppIdsFromUrls(sourceUrls)[0] || 0);
  if (steamAppId && (!steamData || steamData.steamPositiveRate === undefined || steamData.priceKrw === undefined)) {
    const filled = await fetchSteamDataByAppId(steamAppId).catch(() => null);
    if (filled?.data) steamData = { ...(steamData || {}), ...filled.data };
  }
  return { cross, sourceUrls: allSourceUrls, materials, searchedCount: searched.length, searchDiagnostics: searched.diagnostics || [], materialChars: materials.reduce((sum: number, m: any) => sum + String(m.excerpt || "").length, 0), imageCandidates: selectImages(images, 10), metrics, steamData };
}


/* 단계별 상태 머신.
   예전에는 조사→기획→작성→사실 검증→편집→게이트를 waitUntil 백그라운드
   한 번에 돌렸다. Pages Functions의 백그라운드 실행이 중간에 강제
   종료되면 catch조차 타지 않아 draft_started_at만 남아 영구히
   "생성 중"으로 굳었다(귀무자 후보 등). 이제 단계마다 결과를
   draft_state_json에 저장하고, 화면이 advance 요청으로 다음 단계를
   이어 실행한다. 어느 단계에서 끊겨도 마지막 완료 단계부터 재개된다. */
export function initialDraftState(existingArticleId?: number) {
  return { stage: "material", round: 0, reresearchRounds: 0, existingArticleId: existingArticleId || null, articleId: null };
}


/* 재료 출처를 article_sources에 등록한다. 등록이 빠진 경로는 본문
   출처 링크가 전부 "원자료에 없는 링크"로 차단되고 게이트 재실행
   수리 컨텍스트에도 없어 차단이 사라지지 않았다. */
async function registerArticleSources(db: any, candidate: any, articleId: number, sourceUrls: string[], cross: any[] = []) {
  /* source_id가 비어 있는 직접 추가 후보도 URL마다 sources 행을
     확보해 등록한다. 예전 INSERT OR IGNORE는 NOT NULL 위반을
     조용히 무시해 구조화 출처 목록이 비었다. */
  const byUrl = new Map((cross || []).map((c: any) => [c.url, c]));
  const items = (sourceUrls || []).map((url) => ({ url, title: byUrl.get(url)?.title || candidate.title, source_name: byUrl.get(url)?.source_name || null }));
  return registerSourcesShared(db, articleId, items, candidate.title);
}

function slimCandidate(candidate: any) {
  /* candidate 원본 행에는 draft_state_json(재료·조사·초안 전체)이
     들어 있다. 그대로 AI 입력에 넣으면 단계가 진행될수록 같은
     내용이 재귀적으로 중복돼 입력이 수만 자로 불어나고 응답이
     느려져 시간 초과가 났다. 필요한 필드만 넘긴다. */
  const { id, title, title_ko, url, summary, summary_ko, topic, category, analysis_angle } = candidate || {};
  return { id, title, title_ko, url, summary: String(summary || "").slice(0, 1200), summary_ko: String(summary_ko || "").slice(0, 1200), topic, category, analysis_angle: String(normalizeCandidateAnalysisAngle(candidate) || "").slice(0, 800) };
}

/* 단계 입력 중복 제거. 조사 결과 전체와 Research Dossier 전체를
   함께 넣으면 같은 사실과 원문 발췌(extracted_content)가
   source_material과 겹쳐 입력이 수만 자로 불어났고, 기획·작성
   호출이 시간 초과로 반복 실패했다. Dossier는 사실-출처 연결만
   남기고 원문은 source_material 한 곳으로만 보낸다. */
export function slimDossier(dossier: any) {
  if (!dossier) return dossier;
  return {
    article_topic: dossier.article_topic,
    sources: (dossier.sources || []).map((s: any) => ({
      source_id: s.source_id, source_name: s.source_name, source_url: s.source_url,
      published_at: s.published_at, source_type: s.source_type,
      source_reliability: s.source_reliability, extracted_chars: s.extracted_chars,
    })),
    verified_facts: dossier.verified_facts || [],
    community_reactions: dossier.community_reactions || [],
    direct_quotes: dossier.direct_quotes || [],
    statistics: dossier.statistics || [],
    contextual_information: dossier.contextual_information || [],
    uncertain_claims: dossier.uncertain_claims || [],
    contradictions: dossier.contradictions || [],
  };
}
export function slimResearch(research: any) {
  if (!research) return research;
  return {
    summary: research.summary,
    verified_facts: research.verified_facts || [],
    key_facts: (research.verified_facts?.length ? [] : research.key_facts || []),
    unknowns: research.unknowns || [],
    angles: research.angles || [],
    direct_quotes: research.direct_quotes || [],
    statistics: research.statistics || [],
    contextual_information: research.contextual_information || [],
    contradictions: research.contradictions || [],
    event_timeline: research.event_timeline || [],
    unverified_claims: research.unverified_claims || [],
    community_reactions: research.community_reactions || [],
  };
}

function draftInput(candidate: any, state: any, stage = "research") {
  const material = state.material;
  const excerptLimit = (STAGE_MATERIAL_CAPS as any)[stage]?.excerptLimit || 0;
  /* 검색 재료까지 합치면 출처가 15곳을 넘어 입력이 수만 자로
     불어난다. 다만 상한을 공식 출처부터 순서대로 채우면 상점
     내비게이션이 앞자리를 차지하고 백과·커뮤니티 재료가 통째로
     버려졌다. 모든 출처에 최소 몫을 먼저 주고 남은 상한을
     종류 순으로 나눈다(_length-expand.js). */
  const sourceMaterial = buildSourceMaterial(material.materials || [], stage);
  return {
    candidate: slimCandidate(candidate),
    ...(excerptLimit ? { source_material: sourceMaterial } : {}),
    cross_sources: (material.cross || []).map((c: any) => ({ title: c.title, title_ko: c.title_ko, url: c.url, source_name: c.source_name })),
    ...(["writing", "editing", "expand"].includes(stage) ? { image_candidates: material.imageCandidates, _draft_context: state.draftContext } : {}),
    source_urls: material.sourceUrls,
    ...(material.steamData ? { steam_data: material.steamData } : {}),
    _category_instruction: candidate?.category
      ? "후보 카테고리는 '" + candidate.category + "'로 확정됐다. 기획·작성·편집 어느 단계에서도 다른 카테고리로 바꾸지 마라. " + (candidate.category === "게임 리뷰" ? "리뷰는 스팀 실측 긍정률·리뷰 수·한국 가격·공식 사양을 근거로 쓰고, 플레이 메모가 없으면 1인칭 플레이 경험을 만들지 않으며, '구매 가이드 및 종합 평가' 섹션으로 결론을 낸다." : candidate.category === "트렌드" ? "트렌드는 메타스펙이 직접 집계한 수치의 변화와 원인을 분석하고, 다른 웹진 목록을 옮기지 않는다." : "공식 발표나 다른 매체 보도를 인용하면 인용 출처를 밝히고, 단독·독자·독립 기사라고 쓰지 않는다.")
      : undefined,
    _origin_instruction: isOwnDataCandidate(candidate)
      ? "이 후보는 메타스펙이 직접 집계한 데이터에서 나온 독자 데이터 기사다. 다른 매체 보도를 인용하지 말고, 데이터 원천(스팀 등)과 집계 시점을 밝혀라. 독자 표기는 이 경우에만 허용한다."
      : "이 후보는 독자·단독 기사가 아니다. 공식 발표나 다른 매체 보도를 인용하는 기사이므로 제목·본문·요약에 단독, 독자 보도, 독자 기사, 독립 분석이라고 쓰지 말고 인용 매체나 발표 주체를 밝혀라. 분석 관점이 독창적이어도 기사 기원은 인용 기반이다.",
    ...(state.gateBlockers ? { _gate_blockers: state.gateBlockers } : {}),
  };
}

/* 보강 입력은 작성 입력과 같은 재료 폭을 쓴다. 보강 단계 상한이
   작성보다 좁으면 수집한 재료가 정작 늘려야 할 때 버려진다. */
function buildExpandInput(candidate: any, state: any) {
  return draftInput(candidate, state, "expand");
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
    /* Research Dossier: 사실마다 source_id를 연결하고, 원문 추출
       재료가 부족하면 RSS 설명만으로 장문을 쓰지 않고 보류한다. */
    state.dossier = buildResearchDossier({ candidate, material: state.material, research: state.research });
    state.dossierAssessment = assessResearchDossier(state.dossier);
    /* 재료는 충분한데 확인 사실 연결만 모자라면 보류로 확정하지
       않고 조사만 한 번 다시 돌린다. 재료 부족과 사실 추출 부족을
       같은 보류로 처리하면 사람이 같은 실패를 반복해서 본다. */
    if (!state.dossierAssessment.sufficient && state.dossierAssessment.extracted_chars >= 3500 && state.dossierAssessment.linked_fact_count < 2) {
      const retry = await runAgent(env, "research", { candidateId: candidate.id, actor, input: { ...input, _research_retry_instruction: `이전 조사에서 source_id 연결 확인 사실이 ${state.dossierAssessment.linked_fact_count}건뿐이라 보류됐다. source_material 전체를 다시 읽고 verified_facts를 가능한 만큼 반환하라. 각 사실의 source_url은 source_material의 url을 글자 그대로 복사하고, official·news·reference 출처에서 골고루 뽑아라. community 내용은 community_reactions에만 넣어라.` } }).catch(() => null);
      if (retry?.output) {
        /* 재시도 결과로 교체하면 첫 조사에서 연결된 사실을 잃는다.
           합쳐서 연결 사실을 누적한다. */
        state.research = mergeResearchOutputs(state.research, retry.output);
        state.dossier = buildResearchDossier({ candidate, material: state.material, research: state.research });
        state.dossierAssessment = assessResearchDossier(state.dossier);
      }
    }
    if (!state.dossierAssessment.sufficient) {
      const reasons = state.dossierAssessment.reasons.join(" ");
      /* 보류 상태로 research 단계에 남으면 다시 만들기가 옛 재료를
         그대로 재사용해 검색 취합을 영원히 다시 하지 않는다.
         재료 단계로 되돌리고 옛 재료를 버려, 재시도 때 주제 검색부터
         다시 모으게 한다(2026-12-25 Invincible VS 3,500자 고정). */
      state.stage = "material";
      /* 문구는 재료 삭제 전에 캡처한다. 삭제 뒤에 읽으면 실제 검색
         결과와 무관하게 항상 "?자, 검색 재료 0곳, 검색 진단 없음"이
         돼 거짓 표시가 됐다(2026-12-25 FF Resonance). */
      const materialNote = ` (재료 ${state.material?.materialChars ?? state.dossierAssessment.extracted_chars ?? "?"}자, 검색 재료 ${state.material?.searchedCount ?? 0}곳, ${summarizeSearchDiagnostics(state.material?.searchDiagnostics || [])})`;
      delete state.material; delete state.research; delete state.dossier; delete state.dossierAssessment;
      throw Object.assign(new Error("자료 부족으로 기사 작성 보류: " + reasons + materialNote), { status: 422, code: "research_insufficient" });
    }
    /* 최소 파이프라인(2026-12-25): 기획 단계를 없애고 조사에서
       바로 작성으로 간다. 카테고리·유형만 결정적으로 정한다. */
    state.planning = { category: candidate.category, tags: [], article_type: candidate.category === "게임 리뷰" ? "review_buying_guide" : candidate.category === "트렌드" ? "data_analysis" : candidate.category === "유출 검증" ? "rumor_verification" : "breaking_news" };
    state.stage = "writing";
    return state;
  }
  if (stage === "planning") {
    const planning = await runAgent(env, "planning", { candidateId: candidate.id, input: { ...input, research: slimResearch(state.research), research_dossier: slimDossier(state.dossier) }, actor });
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
        await registerArticleSources(db, candidate, state.articleId, state.material.sourceUrls, state.material.cross);
        state.stage = "fact_check";
        return state;
      }
    }
    const writing = await runAgent(env, "writing", {
      candidateId: candidate.id, articleId: state.existingArticleId || undefined,
      input: { ...input, research: slimResearch(state.research), research_dossier: slimDossier(state.dossier), plan: state.planning, article_type: state.planning?.article_type, editorial: state.editorial, _draft_context: { ...state.draftContext, category: state.planning.category, tags: state.planning.tags } },
      actor,
    });
    const articleId = Number((writing.effects as any)?.articleCreated || state.existingArticleId);
    if (!articleId) throw new Error("초안 기사 생성에 실패했습니다.");
    state.articleId = articleId;
    /* 수리가 본문 출처 목록에 넣는 링크(최대 4곳)가 전부 등록 출처여야
       게이트가 원자료에 없는 링크로 반려하지 않는다. 예전에는 3곳만
       등록해 네 번째 교차 출처 링크가 항상 차단됐다. */
    await registerArticleSources(db, candidate, articleId, state.material.sourceUrls, state.material.cross);
    state.draft = repairDraftBasics({ ...writing.output, category: state.planning.category }, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
    if (state.material.steamData) state.draft.data_features = { ...(state.draft.data_features || {}), ...state.material.steamData };
    /* 최소 조건은 생성 단계에서 지킨다. 작성 결과가 3,000자
       미만이면 검수로 넘기지 않고 같은 재료로 보강을 최대 2회
       돌려 하한을 채운다. 1,173자 초안이 편집·게이트까지 가서
       차단 사유로 돌아오는 구조를 끊는다. 재료가 정말 부족하면
       늘어난 만큼만 유지하고 차단 사유를 남긴다(지어내지 않음). */
    for (let round = 0; round < 3 && proseChars(state.draft.body_markdown || "") < 3000; round++) {
      const before = proseChars(state.draft.body_markdown || "");
      const unused = unusedMaterialFacts(state.research, state.draft.body_markdown || "");
      const expand = await runAgent(env, "editing", {
        candidateId: candidate.id, articleId,
        input: { ...buildExpandInput(candidate, state), draft: state.draft, research: slimResearch(state.research), research_dossier: slimDossier(state.dossier), plan: state.planning,
          _unused_material_facts: unused,
          _expand_instruction: expandInstruction({ prose: before, unusedCount: unused.length }) + " steam_data의 appId·steamPositiveRate·priceKrw는 data_features에 그대로 유지하라.",
          _draft_context: { ...state.draftContext, category: state.planning.category, tags: state.planning.tags } },
        actor,
      }).catch(() => null);
      if (!expand?.output) break;
      const candidateDraft = repairDraftBasics({ ...state.draft, ...expand.output, category: state.planning.category }, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
      /* 한 번 안 늘었다고 포기하면 2,469자에서 멈춘다. 남은
         라운드에서 미사용 사실을 다시 지목해 한 번 더 보강한다. */
      if (proseChars(candidateDraft.body_markdown || "") <= before) continue;
      state.draft = candidateDraft;
      if (state.material.steamData) state.draft.data_features = { ...(state.draft.data_features || {}), ...state.material.steamData };
      await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(state.draft.title, state.draft.subtitle || null, state.draft.summary || null, state.draft.body_markdown, state.draft.category, JSON.stringify(state.draft.tags || []), articleId).run();
    }
    state.stage = "fact_check";
    return state;
  }
  if (stage === "fact_check") {
    const factContext = { ...input, draft: state.draft, research: slimResearch(state.research) };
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
  if (stage === "reresearch") {
    /* 본문이 모자라면 같은 재료로 보강만 반복하지 않는다. 인터넷
       검색 취합을 다시 돌려 새 재료를 기존 재료에 붙이고, 조사로
       본문에 없는 새 사실을 뽑은 뒤 보강으로 이어간다. 병행 푸시가
       이 단계를 덮어써 헬퍼만 남았던 것을 복원한다. */
    const fresh = await gatherMaterial(db, candidate);
    state.material = mergeMaterial(state.material, fresh);
    state.draftContext = { ...state.draftContext, imageCandidates: state.material.imageCandidates, sourceUrls: state.material.sourceUrls, metrics: state.material.metrics };
    const researchInput = draftInput(candidate, state, "research");
    const retry = await runAgent(env, "research", { candidateId: candidate.id, actor, input: { ...researchInput, _research_retry_instruction: "본문 분량이 모자라 재서치했다. 새로 붙은 source_material에서 본문에 아직 안 들어간 확인 사실을 가능한 만큼 반환하라. 각 사실의 source_url은 source_material의 url을 글자 그대로 복사하라." } }).catch(() => null);
    if (retry?.output) {
      state.research = mergeResearchOutputs(state.research, retry.output);
      state.dossier = buildResearchDossier({ candidate, material: state.material, research: state.research });
      state.dossierAssessment = assessResearchDossier(state.dossier);
    }
    state.round = 0;
    state.stage = "expand";
    return state;
  }
  if (stage === "editing" || stage === "expand") {
    const proseNow = proseChars(state.draft?.body_markdown || "");
    const proseMin = (BODY_CHARS[state.draft?.category] || BODY_CHARS["게임 소식"])[0];
    const unusedFacts = unusedMaterialFacts(state.research, state.draft?.body_markdown || "");
    const shortNow = proseNow < proseMin;
    /* 핵심 주장만 검증하면 된다. 편집 AI가 배경·맥락까지 잘라
       분량을 무너뜨리면 그 편집본을 받지 않고, 하한 미만이면
       검수 대기로 넘기지 않고 이 단계 안에서 자동으로 보강을
       반복한다. 사람이 AI 수정 버튼을 누르게 하지 않는다. */
    for (let attempt = 0; attempt < (stage === "editing" && !shortNow ? 0 : 3); attempt++) {
      const beforeProse = proseChars(state.draft?.body_markdown || "");
      const attemptUnused = unusedMaterialFacts(state.research, state.draft?.body_markdown || "");
      const attemptShort = beforeProse < proseMin;
      const editing = await runAgent(env, "editing", { candidateId: candidate.id, articleId: state.articleId, input: { ...input, draft: state.draft, research: slimResearch(state.research), research_dossier: slimDossier(state.dossier), plan: { angle: state.planning?.angle, outline: state.planning?.outline }, _unused_material_facts: attemptUnused, _expand_instruction: stage === "expand" ? `품질 게이트 차단 사유를 고쳐라. ${attemptShort ? expandInstruction({ prose: beforeProse, unusedCount: attemptUnused.length }) : "본문 분량은 이미 하한을 넘겼다. 길이를 줄여 하한 아래로 내리지 마라."} 사실 오류·근거 없는 수치·내부 표기·무관 이미지 같은 진짜 결함도 고치고, 판단 가치가 없는 지표·표·차트·질문은 지워라. 없는 사실·수치·이미지·링크를 만들지 마라. 차단 사유: ${JSON.stringify(state.gateBlockers || [])}` : (attemptShort ? expandInstruction({ prose: beforeProse, unusedCount: attemptUnused.length }) : undefined), _draft_context: { ...state.draftContext, category: state.draft.category, tags: state.draft.tags } }, actor });
      const editedDraft = repairDraftBasics({ ...state.draft, ...editing.output, category: state.draft.category }, { ...state.draftContext, category: state.draft.category, tags: state.draft.tags });
      const afterProse = proseChars(editedDraft.body_markdown || "");
      if (acceptEditedProse(beforeProse, afterProse, proseMin)) {
        state.draft = editedDraft;
      } else if (attempt === 2) {
        /* 마지막 시도에서도 잘라내면 편집 전 본문을 유지한다.
           제목·요약 같은 메타만 편집본을 받는다. */
        state.draft = { ...editedDraft, body_markdown: state.draft.body_markdown };
      }
      if (proseChars(state.draft?.body_markdown || "") >= proseMin) break;
      if (!attemptShort) break;
    }
    if (state.material.steamData) state.draft.data_features = { ...(state.draft.data_features || {}), ...state.material.steamData };
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, slug = CASE WHEN slug LIKE '%-' || ? THEN ? ELSE slug END, status = 'in_review', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(state.draft.title, state.draft.subtitle || null, state.draft.summary || null, state.draft.body_markdown, state.draft.category, JSON.stringify(state.draft.tags || []), candidate.id, slugify(state.draft.slug_en || candidate.title), state.articleId).run();
    /* 데이터 기능 저장: 재료 실측(스팀·원문 수치·투표)을 바닥으로
       깔고 AI가 문맥에 맞게 고른 data_features를 얹는다. 발행 때
       frontmatter로 그대로 나가 위젯이 뜬다. */
    state.dataFeatures = await saveReconciledArticleMetadata(db, state.articleId,
      mergeDataFeatures(deriveDataFeatures({ material: state.material, draft: state.draft }), state.draft.data_features),
      state.draft.body_markdown);
    /* 편집본 기준 사실 검증 재실행. 편집 전 주장만 남으면 편집이
       바꾼 문장이 검증 없이 게이트로 간다. 에이전트 실패 시에는
       결정적 보충으로 대체하고 오류를 상태에 남긴다. */
    const editedFactContext = { ...input, draft: state.draft, research: slimResearch(state.research) };
    if (stage === "editing" && !shortNow) { /* 편집을 건너뛰면 재검증도 건너뛴다 */ }
    else try {
      const rerun = await runAgent(env, "fact_check", { candidateId: candidate.id, articleId: state.articleId, input: editedFactContext, actor });
      state.factCheck = { ...state.factCheck, ...(rerun.effects as any), rerunAfterEditing: true, claimsTotal: await countFactCheckClaims(db, state.articleId) };
    } catch (error: any) {
      const toppedUp = await ensureFactCheckClaims(db, state.articleId, editedFactContext);
      state.factCheck = { ...state.factCheck, claimsTotal: toppedUp.after, claimsSupplemented: Number(state.factCheck?.claimsSupplemented || 0) + toppedUp.supplemented, evidenceInserted: Number(state.factCheck?.evidenceInserted || 0) + toppedUp.evidenceInserted, rerunAfterEditing: true, rerunError: String(error?.message || error) };
    }
    await registerArticleSources(db, candidate, state.articleId, state.material.sourceUrls, state.material.cross);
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
    const maxExpandRounds = (gate?.blockers || []).some((b: any) => b.code === "body_too_short") ? 3 : 1;
    if (fixable && Number(state.round || 0) < maxExpandRounds) {
      state.round = Number(state.round || 0) + 1;
      state.stage = "expand";
      return state;
    }
    /* 보강을 다 돌려도 분량 하한을 못 채우면 검수 대기에 차단
       상태로 남기지 않는다. 재료 부족 보류로 확정해 사람이 수정
       버튼을 반복하지 않게 하고, 기사는 검수 대기가 아닌 초안
       상태로 되돌린다. 재료를 보강한 뒤 다시 만들면 재개된다. */
    const shortBlocker = (gate?.blockers || []).find((b: any) => b.code === "body_too_short");
    const proseFinal = proseChars(state.draft?.body_markdown || "");
    if (shortBlocker && shouldReresearch(proseFinal, state.reresearchRounds, proseMin)) {
      /* 보강을 다 돌려도 짧으면 보류로 확정하기 전에 재서치로
         새 재료를 붙여 한 번 더 보강한다(최대 2회). */
      state.reresearchRounds = Number(state.reresearchRounds || 0) + 1;
      state.stage = "reresearch";
      return state;
    }
    if (shortBlocker) {
      await db.prepare("UPDATE articles SET status = 'draft', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(state.articleId).run().catch(() => null);
      state.holdReason = shortBlocker.message || "본문 분량이 최소 조건에 못 미칩니다.";
      /* 실제 수치를 재료 삭제 전에 캡처한다. 삭제 뒤에 읽으면
         거짓 표시가 된다(2026-12-25 FF Resonance). */
      const holdNote = ` (본문 산문 ${proseFinal}자, 재료 ${state.material?.materialChars ?? "?"}자, 검색 재료 ${state.material?.searchedCount ?? 0}곳, 재서치 ${Number(state.reresearchRounds || 0)}회, ${summarizeSearchDiagnostics(state.material?.searchDiagnostics || [])})`;
      /* 다시 만들 때 같은 재료·같은 초안으로 게이트만 반복하지 않게
         재료 단계부터 다시 모은다. 기존 기사 id는 유지한다. */
      state.stage = "material"; state.round = 0; state.reresearchRounds = 0;
      delete state.material; delete state.research; delete state.dossier; delete state.dossierAssessment;
      delete state.planning; delete state.draft; delete state.factCheck; delete state.gate; delete state.gateBlockers;
      throw Object.assign(new Error("자료 부족으로 기사 작성 보류: 작성·편집·보강·재서치를 거쳐도 " + state.holdReason + holdNote + " 검증된 재료를 더 확보한 뒤 다시 만드세요."), { status: 422, code: "research_insufficient" });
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
  for (let i = 0; i < 24 && state.stage !== "done"; i++) {
    state = await advanceDraftStage(env, db, candidate, actor, state);
  }
  return { articleId: state.articleId, gate: state.gate, factCheck: state.factCheck, imageCandidates: state.material?.imageCandidates?.length || 0, sourceUrls: state.material?.sourceUrls || [] };
}
