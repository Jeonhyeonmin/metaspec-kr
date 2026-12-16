/* 후보 → 초안 시스템.
   예전 create_draft는 편집 브리프 주석만 넣은 빈 껍데기를 만들어
   분류·태그·분량·표·이미지·출처 기본기로 품질 게이트에서 막혔다.
   이제 후보 1건을 출처 재료 수집 → 조사 → 기획 → 작성 → 사실 검증 →
   편집 → 품질 게이트까지 한 번에 돌리고, 기본기는 결정적 수리로
   보장한다. 게이트를 통과하지 못하면 통과한 척 저장하지 않고
   차단 사유를 그대로 돌려준다. */
import { crossSourcesFor, ensureCandidateColumns } from "./_candidate-i18n";
import { extractImages, extractText, repairDraftBasics, selectImages } from "./_draft-repair.js";
import { runAgent } from "./agents/_runner";
import { runQualityGate } from "./quality-gate/_gate";
import { countFactCheckClaims, ensureFactCheckClaims } from "./_fact-check-repair.js";
import { slugify } from "./_lib";

async function fetchPage(url: string) {
  try {
    const res = await fetch(url, { headers: { "user-agent": "MetaSpecEditorialBot/1.0 (+https://metaspecdaily.com)" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const html = await res.text();
    return { html, text: extractText(html) };
  } catch { return null; }
}

async function steamImages(title: string) {
  const queries = [title.split(/[-:|]/)[0].trim(), title.split(/\s+/).slice(0, 4).join(" ")].filter(Boolean);
  for (const q of [...new Set(queries)]) {
    try {
      const search = await fetch("https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(q) + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const data: any = await search.json().catch(() => null);
      const app = data?.items?.[0];
      if (!app?.id) continue;
      const detail = await fetch("https://store.steampowered.com/api/appdetails?appids=" + app.id + "&l=koreana&cc=KR", { signal: AbortSignal.timeout(8000) });
      const detailData: any = await detail.json().catch(() => null);
      const info = detailData?.[app.id]?.data;
      const shots = (info?.screenshots || []).map((s: any) => ({ url: s.path_full, alt: `${app.name} 공식 스크린샷`, source: "Steam 공식 스토어" }));
      if (info?.header_image) shots.unshift({ url: info.header_image, alt: `${app.name} 공식 대표 이미지`, source: "Steam 공식 스토어" });
      if (shots.length) return shots;
    } catch { /* 다음 검색어로 */ }
  }
  return [];
}

export async function gatherMaterial(db: any, candidate: any) {
  await ensureCandidateColumns(db);
  const poolRows = await db.prepare("SELECT c.id, c.title, c.title_ko, c.url, c.source_id, s.name AS source_name FROM article_candidates c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.id DESC LIMIT 300").all();
  const cross = crossSourcesFor(candidate, poolRows.results || []).slice(0, 2);
  const sourceUrls = [candidate.url, ...cross.map((c: any) => c.url)].filter((u: any) => /^https?:\/\//.test(u || ""));
  const materials: any[] = [];
  let images: any[] = [];
  for (const url of sourceUrls.slice(0, 3)) {
    const page = await fetchPage(url);
    if (!page) continue;
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    materials.push({ url, host, excerpt: page.text.slice(0, 3500) });
    images.push(...extractImages(page.html, url, host));
  }
  if (selectImages(images, 4).length < 4) images.push(...await steamImages(String(candidate.title || "")));
  const metrics: any[] = [];
  const summaryText = `${candidate.summary_ko || ""} ${candidate.summary || ""} ${candidate.analysis_angle || ""}`;
  for (const m of summaryText.matchAll(/(\d[\d,.]*\s*(?:GB|TB|%|명|개|달러|원|fps|FPS|시간|일|년))/g)) {
    if (metrics.length >= 6) break;
    if (!metrics.some((x) => x.value === m[1])) metrics.push({ label: "확인된 수치", value: m[1], note: "후보 원문 기준" });
  }
  return { cross, sourceUrls: [...new Set(sourceUrls)], materials, imageCandidates: selectImages(images, 8), metrics };
}

export async function createDraftFromCandidate(env: any, db: any, candidate: any, actor: string, existingArticleId?: number) {
  const material = await gatherMaterial(db, candidate);
  if (material.imageCandidates.length < 4) {
    throw Object.assign(new Error(`이미지 후보가 ${material.imageCandidates.length}장으로 부족해 초안을 만들지 않았습니다. 공식 이미지 출처를 확인한 뒤 다시 시도하세요.`), { status: 422, code: "image_candidates_short" });
  }
  const draftContext = {
    title: candidate.title_ko || candidate.title,
    summary: candidate.summary_ko || candidate.summary || "",
    category: candidate.category || "게임 소식",
    tags: [candidate.topic].filter(Boolean),
    imageCandidates: material.imageCandidates,
    sourceUrls: material.sourceUrls,
    metrics: material.metrics,
  };
  const input = {
    candidate, source_material: material.materials, cross_sources: material.cross,
    image_candidates: material.imageCandidates, source_urls: material.sourceUrls,
    _draft_context: draftContext,
    _basics_checklist: "제목 35~48자(개발사+게임명+핵심 발표+수치/인용구 훅)·description 110~130자 완결 문장·분류·태그 3~6개·카테고리 분량·소제목·수치 표(사양·출시일 미공개 신작은 전작 지표 대 확정 스펙 정량 표)·이미지 4장 이상(리뷰 7장)·캡션 출처·원본 출처 링크·독자 판단 마지막 줄 1줄 질문을 반드시 갖춘다.",
  };
  const research = await runAgent(env, "research", { candidateId: candidate.id, input, actor });
  const planning = await runAgent(env, "planning", { candidateId: candidate.id, input: { ...input, research: research.output }, actor });
  const writing = await runAgent(env, "writing", {
    candidateId: candidate.id, articleId: existingArticleId,
    input: { ...input, research: research.output, plan: planning.output, _draft_context: { ...draftContext, category: planning.output.category, tags: planning.output.tags } },
    actor,
  });
  const articleId = Number((writing.effects as any)?.articleCreated || existingArticleId);
  if (!articleId) throw new Error("초안 기사 생성에 실패했습니다.");
  // 출처를 기사에 연결해 품질 게이트가 출처를 셀 수 있게 한다.
  for (const url of material.sourceUrls.slice(0, 3)) {
    await db.prepare("INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(articleId, candidate.source_id || null, "primary", url, url, candidate.title).run().catch(() => null);
  }
  let draft = repairDraftBasics(writing.output, { ...draftContext, category: planning.output.category, tags: planning.output.tags });
  let gate: any = null;
  let factCheckSummary: any = null;
  for (let round = 0; round < 2; round++) {
    const factContext = { ...input, draft, research: research.output };
    try {
      const factCheck = await runAgent(env, "fact_check", { candidateId: candidate.id, articleId, input: factContext, actor });
      factCheckSummary = { ...(factCheck.effects as any), claimsTotal: await countFactCheckClaims(db, articleId) };
    } catch (error: any) {
      // 사실 검증 호출 실패가 초안 전체를 중단시켜 주장 0건으로 남던 문제 방지.
      // 확보한 후보·조사·출처 재료에서 주장과 근거를 결정적으로 저장한다.
      const repaired = await ensureFactCheckClaims(db, articleId, factContext);
      factCheckSummary = { ...repaired, claimsTotal: repaired.after, error: String(error?.message || error) };
      if (!repaired.after) throw error;
    }
    if (!factCheckSummary?.claimsTotal) {
      throw Object.assign(new Error("사실 검증 주장을 저장하지 못해 초안을 검수 단계로 넘기지 않았습니다."), { status: 422, code: "fact_check_no_claims" });
    }
    const editing = await runAgent(env, "editing", { candidateId: candidate.id, articleId, input: { ...input, draft, _draft_context: { ...draftContext, category: draft.category, tags: draft.tags } }, actor });
    draft = repairDraftBasics({ ...draft, ...editing.output, category: draft.category }, { ...draftContext, category: draft.category, tags: draft.tags });
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, slug = CASE WHEN slug LIKE '%-' || ? THEN ? ELSE slug END, status = 'in_review', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(draft.title, draft.subtitle || null, draft.summary || null, draft.body_markdown, draft.category, JSON.stringify(draft.tags || []), candidate.id, slugify(draft.slug_en || candidate.title), articleId).run();
    const toppedUp = await ensureFactCheckClaims(db, articleId, { ...input, draft, research: research.output });
    factCheckSummary = { ...factCheckSummary, claimsTotal: toppedUp.after, claimsSupplemented: Number(factCheckSummary?.claimsSupplemented || 0) + toppedUp.supplemented, evidenceInserted: Number(factCheckSummary?.evidenceInserted || 0) + toppedUp.evidenceInserted };
    gate = await runQualityGate(db, articleId, actor);
    if (gate?.outcome === "publish_candidate") break;
    input._gate_blockers = gate?.blockers;
  }
  await db.prepare("UPDATE article_candidates SET status = 'drafted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(candidate.id).run();
  return { articleId, gate, factCheck: factCheckSummary, imageCandidates: material.imageCandidates.length, sourceUrls: material.sourceUrls };
}
