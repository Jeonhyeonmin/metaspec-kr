/* 결정적 수리 공유 경로.
   품질 게이트 실행, 초안 보강, 발행 시점이 모두 같은 수리를 쓴다.
   예전에는 게이트 화면에서만 수리하고 승인 상태에서는 건너뛰어,
   승인된 초안(id=22)이 지표 차단으로 발행에서 처음 막혔다.
   승인 상태도 결정적 기본기 수리는 허용한다. 발행·예약·보관된
   기사는 건드리지 않는다. 없는 사실·수치는 만들지 않는다. */
import { normalizeSourceUrl, repairDraftBasics } from "./_draft-repair.js";
import { searchBodyImagesWithDiagnostics } from "./_body-images.js";
import { assessImageFitness, chartImageBlockFromBody, enforceImageFitness, isNonSceneImage, stripUnfitImages } from "./_image-fitness.js";
import { storedCrossSources } from "./_candidate-i18n";
import { dataFeatureBlockers, deriveDataFeatures, parseArticleMetadata, saveReconciledArticleMetadata } from "./_data-features.js";
import { resolveCandidateCategory } from "./_category-classifier.js";
import { findHeroImage } from "./_hero-image.js";
import { humanizeFilenameAlt } from "./_article-contract.js";
import { deriveSearchTopic } from "./_web-research.js";
import { bodySourceLinks, fetchSteamDataByAppId, registerArticleSources, steamAppIdsFromUrls } from "./_article-sources.js";
import { isAllowedImageCandidate } from "./_image-pipeline.js";

export const REPAIRABLE_STATUSES = ["draft", "in_review", "rejected", "approved"];

export async function loadGateInputs(db: any, articleId: number) {
  const article = await db.prepare("SELECT * FROM articles WHERE id = ?").bind(articleId).first();
  if (!article) return null;
  const sourceRows = await db.prepare("SELECT a.*, s.name AS source_name, s.reliability_score FROM article_sources a LEFT JOIN sources s ON s.id = a.source_id WHERE a.article_id = ? ORDER BY a.created_at").bind(articleId).all();
  const claims = await db.prepare("SELECT * FROM claims WHERE article_id = ?").bind(articleId).all();
  const evidence = await db.prepare("SELECT e.* FROM claim_evidence e JOIN claims c ON c.id = e.claim_id WHERE c.article_id = ?").bind(articleId).all();
  const sources = sourceRows.results || [];
  return { article, sources, claims: claims.results || [], evidence: evidence.results || [] };
}

export function draftContextFor(article: any, sources: any[]) {
  const sourceUrls = [...new Set(sources.map((s: any) => s.source_url || s.canonical_url).filter((u: any) => /^https?:\/\//.test(u || "")))];
  const sourceNames: Record<string, string> = {};
  for (const s of sources) {
    const url = s.source_url || s.canonical_url;
    if (url && s.source_name) sourceNames[url] = s.source_name;
  }
  const fallbackCredit = Object.values(sourceNames)[0] || "";
  const imageCandidates = [...String(article.body_markdown || "").matchAll(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"([^"]*)")?\)/g)]
    .map((m: any) => ({ url: m[2], alt: m[3] || m[1], source: fallbackCredit }));
  let tags: any[] = [];
  try { tags = JSON.parse(article.tags_json || "[]"); } catch { tags = []; }
  return { sourceUrls, sourceNames, imageCandidates, tags };
}

/* 결정적으로 고칠 수 있는 차단 사유(독자 판단 질문, 출처 매체명,
   제목·요약 길이, 금지 표현 등)는 평가만 하지 않고 같은 기사 id에
   직접 적용한 뒤 평가한다. "수정 필요"만 띄우고 끝나지 않는다. */
export async function deterministicRepair(db: any, articleId: number) {
  let inputs = await loadGateInputs(db, articleId);
  if (!inputs) return null;
  const { article } = inputs;
  if (!REPAIRABLE_STATUSES.includes(article.status)) return { changed: false, skipped: article.status };
  /* 후보 원본·교차 출처가 article_sources에 등록되지 않은 초안은
     본문 출처 링크가 전부 "원자료에 없는 링크"로 차단되고, 수리
     컨텍스트에도 없어 게이트를 다시 눌러도 사라지지 않았다.
     후보에 저장된 출처를 먼저 등록하고 그 목록으로 수리한다. */
  let sourcesRegistered = 0;
  let candidate: any = null;
  if (article.candidate_id) {
    candidate = await db.prepare("SELECT * FROM article_candidates WHERE id = ?").bind(article.candidate_id).first().catch(() => null);
    if (candidate) {
      const resolvedCandidateCategory = resolveCandidateCategory(candidate);
      if (resolvedCandidateCategory !== candidate.category) {
        await db.prepare("UPDATE article_candidates SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .bind(resolvedCandidateCategory, candidate.id).run().catch(() => null);
      }
      const known = new Set(inputs.sources.map((x: any) => normalizeSourceUrl(x.source_url || x.canonical_url || "")));
      const wanted = [
        ...(candidate.url ? [{ url: candidate.url, title: candidate.title, source_name: null }] : []),
        ...storedCrossSources(candidate),
      ].filter((item: any) => /^https?:\/\//.test(item.url || "") && !known.has(normalizeSourceUrl(item.url)));
      /* 직접 추가 후보는 source_id가 비어 있어 예전 등록이 NOT NULL
         위반으로 조용히 무시됐다. URL마다 sources 행을 확보한다. */
      sourcesRegistered = await registerArticleSources(db, articleId, wanted, candidate.title);
    }
  }
  /* 후보 연결이 끊겼거나 후보 교차 출처가 비어 있으면 위 등록만으로
     구조화 출처가 0건으로 남는다. 본문이 인용한 출처 링크에서도
     등록해 게이트 재실행이 실제로 수리하게 한다(id=43). */
  {
    const known = new Set((inputs.sources || []).map((x: any) => normalizeSourceUrl(x.source_url || x.canonical_url || "")));
    const wanted = bodySourceLinks(article.body_markdown)
      .filter((item: any) => !known.has(normalizeSourceUrl(item.url)));
    if (wanted.length) sourcesRegistered += await registerArticleSources(db, articleId, wanted, article.title);
  }
  if (sourcesRegistered) inputs = await loadGateInputs(db, articleId) || inputs;
  const { sources } = inputs;
  const ctx = draftContextFor(article, sources);
  /* 주장 근거(claim_evidence)에 AI가 지어 넣은 미등록 URL이 남으면
     fabricated_source 차단이 본문을 고쳐도 영원히 사라지지 않는다.
     등록 출처의 변형(www·추적 파라미터)은 등록 URL로 맞추고,
     등록 출처에 없는 근거는 제거한다. 주장은 남으므로 검수자는
     근거 없는 주장으로 확인할 수 있다. */
  let evidencePruned = 0; let evidenceCanonicalized = 0;
  const allowedByNormalized = new Map(ctx.sourceUrls.map((u: string) => [normalizeSourceUrl(u), u]));
  if (allowedByNormalized.size) {
    for (const row of inputs.evidence || []) {
      const url = row.evidence_url || row.canonical_url || row.url;
      if (!url || !row.id) continue;
      const canonical = allowedByNormalized.get(normalizeSourceUrl(url));
      if (!canonical) {
        await db.prepare("DELETE FROM claim_evidence WHERE id = ?").bind(row.id).run().catch(() => null);
        evidencePruned++;
      } else if (canonical !== url) {
        await db.prepare("UPDATE claim_evidence SET evidence_url = ?, canonical_url = ? WHERE id = ?").bind(canonical, canonical, row.id).run().catch(() => null);
        evidenceCanonicalized++;
      }
    }
  }
  const beforeMeta = parseArticleMetadata(article);
  /* 소식·트렌드 주제가 리뷰로 저장된 초안은 게이트 수리에서
     카테고리부터 바로잡는다. 리뷰 분량·이미지 기준을 억지로
     맞추는 방향으로 본문을 부풀리면 안 된다. */
  const resolvedCategory = resolveCandidateCategory(article);
  /* 대표 이미지 없음(image_count)은 AI 재작성으로 풀 수 없다.
     후보에 저장된 대표 이미지를 쓰거나 주제와 연결된 이미지를
     결정적으로 확보해 수리 후보로 넘긴다. 이 경로가 없으면
     수정 요청을 반복해도 같은 차단이 그대로 남는다. */
  /* 본문 이미지는 장수를 채우지 않는다. 부적절한 이미지를 걷어낸
     뒤 본문과 직접 맞는 후보만 찾고, 없으면 그래프만 넣거나
     비운다(2026-12-25 지시). */
  /* 이미지 적절성 판정: 본문 주제와 어긋나거나 캡션·출처가 없는
     이미지는 걷어내고, 인터넷 검색 이미지 삽입이나 실제 수치
     그래프 이미지 제작 중 하나를 반드시 한다(2026-12-25 지시). */
  /* 한국어 topic만으로 의미 판정하면 영어 alt·주소가 전부 탈락한다
     (id=55). 원제목 영어 고유명사를 검색 주제로 뽑아 판정·삽입·
     검색이 같은 토큰을 쓰게 한다. */
  const searchTopic = deriveSearchTopic({ title: candidate?.title || article.title, title_ko: candidate?.title_ko || article.title, summary: candidate?.summary || article.summary, topic: candidate?.topic });
  const fitness = assessImageFitness({ title: article.title, topic: searchTopic, body: article.body_markdown });
  let fitnessBody = article.body_markdown;
  if (fitness.unfit.length) {
    fitnessBody = stripUnfitImages(fitnessBody, fitness);
    const unfitUrls = new Set(fitness.unfit.map((i: any) => i.url));
    ctx.imageCandidates = ctx.imageCandidates.filter((c: any) => !unfitUrls.has(c.url));
  }
  let imageSearchDiagnostics: any = null;
  {
    if (fitness.needsAction || fitness.images.length < 3) {
      const input = { title: candidate?.title || article.title, title_ko: candidate?.title_ko || article.title, summary: article.summary, summary_ko: candidate?.summary_ko, topic: candidate?.topic };
      const repairSteamAppId = Number(beforeMeta.appId || beforeMeta.steamAppId
        || steamAppIdsFromUrls([candidate?.url, ...ctx.sourceUrls])[0] || 0);
      const [searchResult, hero, steamMedia] = await Promise.all([
        searchBodyImagesWithDiagnostics(input).catch((err: any) => { console.warn(`[image-repair] 이미지 검색 실패 article=${articleId}: ${String(err?.message || err).slice(0, 200)}`); return { images: [], diagnostics: { reason: `이미지 검색 오류: ${String(err?.message || err).slice(0, 160)}` } }; }),

        candidate?.image_url && isAllowedImageCandidate({ url: candidate.image_url })
          /* alt를 후보 제목으로 지어 채우면 주제와 무관한 이미지도
             의미 판정을 통과한다(id=55 로고). alt가 비면 파일명에서
             유도한 설명만 쓰고, 주소·출처의 주제 토큰으로 검증한다.
             topicVerified를 붙이지 않는 것이 핵심이다. */
          ? Promise.resolve({ url: candidate.image_url, alt: candidate.image_alt || humanizeFilenameAlt("", candidate.image_url), source: candidate.image_source || "", hero: true })
          : findHeroImage(input).catch((err: any) => { console.warn(`[image-repair] 대표 이미지 확보 실패 article=${articleId}: ${String(err?.message || err).slice(0, 200)}`); return null; }),
        repairSteamAppId ? fetchSteamDataByAppId(repairSteamAppId).catch(() => null) : Promise.resolve(null),
      ]);
      const searchedImages = searchResult.images || [];
      imageSearchDiagnostics = searchResult.diagnostics || null;
      const seen = new Set(ctx.imageCandidates.map((c: any) => c.url));
      /* 걷어낸 부적절 이미지와 로고·아이콘은 후보로 다시 넣지 않는다.
         후보 대표 이미지가 본문에서 걷어낸 바로 그 로고인 경우(id=55)
         후보 목록에 다시 들어가 진단 후보 수만 부풀렸다. */
      const unfitUrls = new Set(fitness.unfit.map((i: any) => i.url));
      for (const img of [...(steamMedia?.images || []), hero, ...(steamMedia?.images?.length ? [] : searchedImages)]) {
        if (img?.url && !seen.has(img.url) && !unfitUrls.has(img.url) && !isNonSceneImage(img)) { ctx.imageCandidates.push(img); seen.add(img.url); }
      }
    }
  }
  const repairCtx = { heroImage: beforeMeta.coverImage || "", trailer: beforeMeta.trailer || null, youtubeTrailerUrl: beforeMeta.youtubeTrailerUrl || "", title: article.title, candidateTitle: candidate?.title_ko || "", summary: article.summary || "", category: resolvedCategory, tags: ctx.tags, imageCandidates: ctx.imageCandidates, topic: searchTopic || "", sourceUrls: ctx.sourceUrls, sourceNames: ctx.sourceNames, metrics: [], pollQuestion: beforeMeta.poll?.question || "" };
  let repaired = repairDraftBasics({
    title: article.title, subtitle: article.subtitle, summary: article.summary,
    body_markdown: fitnessBody, category: resolvedCategory, tags: ctx.tags,
  }, repairCtx);
  repaired.category = resolvedCategory;
  /* 수리가 넣은 이미지가 게이트 판정에서 탈락하면 그대로 두지
     않는다. 게이트와 같은 입력(제목만)과 검색 주제로 함께 판정해
     탈락 이미지를 빼고 남은 후보로 교체한다(id=55 첫 이미지). */
  for (let attempt = 0; attempt < 2; attempt++) {
    const gateView = assessImageFitness({ title: article.title, body: repaired.body_markdown });
    const searchView = assessImageFitness({ title: article.title, topic: searchTopic, body: repaired.body_markdown });
    const unfitByUrl = new Map([...gateView.unfit, ...searchView.unfit].map((i: any) => [i.url, i]));
    if (!unfitByUrl.size) break;
    const stripped = stripUnfitImages(repaired.body_markdown, { unfit: [...unfitByUrl.values()] });
    const remaining = ctx.imageCandidates.filter((c: any) => !unfitByUrl.has(c.url));
    console.warn(`[image-repair] article=${articleId} 게이트 탈락 이미지 ${unfitByUrl.size}장 제거 후 후보 ${remaining.length}건으로 교체 시도`);
    repaired = repairDraftBasics({
      title: repaired.title, subtitle: repaired.subtitle, summary: repaired.summary,
      body_markdown: stripped, category: resolvedCategory, tags: ctx.tags,
    }, { ...repairCtx, imageCandidates: remaining });
    repaired.category = resolvedCategory;
    ctx.imageCandidates = remaining;
  }
  /* 교체 후보가 없으면 부적절한 이미지를 제거하는 것이 최종
     상태다. 루프 마지막 교체가 부적절한 이미지를 다시 넣었거나
     후보가 전부 본문에 있어 교체할 수 없으면(id=55) 여기서
     걷어내, 남은 이미지가 있으면 차단이 남지 않게 한다. */
  {
    const enforced = enforceImageFitness(repaired.body_markdown, { title: article.title, topic: searchTopic });
    if (enforced.removed.length) {
      console.warn(`[image-repair] article=${articleId} 교체 후보 없음, 부적절한 이미지 ${enforced.removed.length}장 제거, 남은 ${enforced.assessment.images.length}장`);
      repaired.body_markdown = enforced.body;
      const removedUrls = new Set(enforced.removed.map((i: any) => i.url));
      ctx.imageCandidates = ctx.imageCandidates.filter((c: any) => !removedUrls.has(c.url));
    }
  }
  /* 맞는 이미지가 하나도 없고 실제 수치 재료가 있으면 그래프
     이미지를 만들어 넣는다. 수치도 없으면 비워 둔다. */
  {
    const after = assessImageFitness({ title: article.title, topic: searchTopic, body: repaired.body_markdown });
    if (after.images.length === 0 && !after.hasChartImage) {
      const block = chartImageBlockFromBody(repaired.body_markdown, article.title);
      if (block) repaired.body_markdown = String(repaired.body_markdown).trimEnd() + "\n\n" + block + "\n";
    }
  }
  const changed = repaired.category !== article.category || repaired.title !== article.title || repaired.summary !== article.summary
    || repaired.body_markdown !== String(article.body_markdown || "").trimEnd() + "\n"
    || JSON.stringify(repaired.tags) !== JSON.stringify(ctx.tags);
  if (changed) {
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('draft', 'in_review', 'rejected', 'approved')")
      .bind(repaired.title, repaired.subtitle || null, repaired.summary || null, repaired.body_markdown, repaired.category, JSON.stringify(repaired.tags || []), articleId).run();
  }
  /* 데이터 기능도 결정적으로 채운다: 본문 수치 지표와 독자 판단
     질문 투표를 기존 메타데이터에 얹는다(없는 수치는 만들지 않음). */
  const derived = deriveDataFeatures({ draft: repaired });
  /* appId만 있고 긍정률·가격이 비면 스팀 실측으로 채운다. 재료
     단계 이름 대조에서 탈락한 한국어 제목 후보가 이 상태로 남아
     data_steam 차단이 수정 요청으로도 풀리지 않았다. 후보 교차
     출처의 스팀 앱 ID도 같은 경로로 쓴다. */
  const steamAppId = Number(beforeMeta.appId || beforeMeta.steamAppId || derived.appId || derived.steamAppId
    || steamAppIdsFromUrls([candidate?.url, ...storedCrossSources(candidate || {}).map((c: any) => c.url), ...ctx.sourceUrls, ...bodySourceLinks(article.body_markdown).map((c: any) => c.url)])[0] || 0);
  if (steamAppId && (beforeMeta.steamPositiveRate === undefined || beforeMeta.priceKrw === undefined)) {
    const steam = await fetchSteamDataByAppId(steamAppId).catch((err: any) => { console.warn(`[data-repair] 스팀 실측 실패 article=${articleId}: ${String(err?.message || err).slice(0, 200)}`); return null; });
    if (steam?.data) Object.assign(derived, steam.data);
  }
  /* 저장 실패를 조용히 삼키면 투표·반응이 안 채워진 채 차단
     사유만 남아 이유를 알 수 없다. 실패는 그대로 드러낸다. */
  const savedMeta = await saveReconciledArticleMetadata(db, articleId, derived, repaired.body_markdown);
  const dataChanged = Boolean(savedMeta) && JSON.stringify(savedMeta) !== JSON.stringify(beforeMeta);
  /* 이미지 0장이면 왜 못 채웠는지 사유를 남긴다(id=55). 후보가
     아예 없었는지, 후보는 있었지만 의미 판정에서 전부 탈락했는지
     구분돼야 다음 수리가 같은 검색을 반복하지 않는다. */
  const finalFitness = assessImageFitness({ title: article.title, body: repaired.body_markdown });
  const imageDiagnostics = {
    before: fitness.images.length,
    candidates: ctx.imageCandidates.length,
    after: finalFitness.images.length,
    search: imageSearchDiagnostics,
    ...(finalFitness.images.length === 0
      ? { reason: ctx.imageCandidates.length === 0
          ? `이미지 후보 0건: ${imageSearchDiagnostics?.reason || "후보 대표 이미지 없음, 이미지 검색·대표 이미지 확보 실패, 수치 그래프 재료 부족"}`
          : `이미지 후보 ${ctx.imageCandidates.length}건이 전부 의미 판정에서 탈락(주제: ${imageSearchDiagnostics?.topic || candidate?.topic || "없음"}, 검색 유지 ${imageSearchDiagnostics?.kept ?? "?"}건)` }
      : {}),
  };
  if (imageDiagnostics.after === 0) console.warn(`[image-repair] article=${articleId} ${imageDiagnostics.reason}`);
  /* 수리 결과는 게이트와 같은 규칙으로 재검사한다. 수리가 만든
     결과가 게이트에서 다시 막히는 자기 모순을 여기서 드러낸다. */
  const gateRecheck = {
    imageUnfit: finalFitness.unfit.map((i: any) => ({ url: i.url, reasons: i.reasons })),
    dataBlockers: savedMeta ? dataFeatureBlockers(savedMeta, { body_markdown: repaired.body_markdown }).map((b: any) => b.code) : [],
  };
  if (gateRecheck.imageUnfit.length || gateRecheck.dataBlockers.length) {
    console.warn(`[repair-recheck] article=${articleId} imageUnfit=${JSON.stringify(gateRecheck.imageUnfit)} dataBlockers=${gateRecheck.dataBlockers.join(",")}`);
  }
  return { gateRecheck, changed: changed || dataChanged || sourcesRegistered > 0 || evidencePruned > 0 || evidenceCanonicalized > 0, sourcesRegistered, evidencePruned, evidenceCanonicalized, imageDiagnostics, dataFeatures: savedMeta ? Object.keys(savedMeta) : [] };
}

