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
    materials.push({ url, host, excerpt: page.text.slice(0, 2200) });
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

function draftInput(candidate: any, state: any) {
  const material = state.material;
  return {
    candidate, source_material: material.materials, cross_sources: material.cross,
    image_candidates: material.imageCandidates, source_urls: material.sourceUrls,
    _draft_context: state.draftContext,
    _basics_checklist: "제목 35~48자(개발사+게임명+핵심 발표+수치/인용구 훅)·description 110~130자 완결 문장·분류·태그 3~6개·카테고리 분량·소제목·수치 표(사양·출시일 미공개 신작은 전작 지표 대 확정 스펙 정량 표)·이미지 4장 이상(리뷰 7장)·캡션 출처·원본 출처 링크·독자 판단 마지막 줄 1줄 질문을 반드시 갖춘다.",
    ...(state.gateBlockers ? { _gate_blockers: state.gateBlockers } : {}),
  };
}

/* 한 단계만 실행하고 다음 상태(state)를 돌려준다. 던지면 호출자가
   draft_status를 failed로 되돌리고 state는 보존해 재시도 시 재개한다. */
export async function advanceDraftStage(env: any, db: any, candidate: any, actor: string, state: any) {
  const stage = state.stage || "material";
  if (stage === "material") {
    const material = await gatherMaterial(db, candidate);
    if (material.imageCandidates.length < 4) {
      throw Object.assign(new Error(`이미지 후보가 ${material.imageCandidates.length}장으로 부족해 초안을 만들지 않았습니다. 공식 이미지 출처를 확인한 뒤 다시 시도하세요.`), { status: 422, code: "image_candidates_short" });
    }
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
  const input = draftInput(candidate, state);
  if (stage === "research") {
    const research = await runAgent(env, "research", { candidateId: candidate.id, input, actor });
    state.research = research.output;
    state.stage = "planning";
    return state;
  }
  if (stage === "planning") {
    const planning = await runAgent(env, "planning", { candidateId: candidate.id, input: { ...input, research: state.research }, actor });
    state.planning = planning.output;
    state.stage = "writing";
    return state;
  }
  if (stage === "writing") {
    /* 이전 시도가 기사 INSERT 직후 끊겼으면 다시 쓰지 않고 그 기사를
       이어받는다. 빈 껍데기(편집 브리프·500자 미만)는 이어받지 않는다. */
    if (!state.articleId && !state.existingArticleId) {
      const existing = await db.prepare("SELECT * FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(candidate.id).first();
      if (existing && existing.category && String(existing.body_markdown || "").length >= 500 && !String(existing.body_markdown).includes("편집 브리프")) {
        state.articleId = existing.id;
        state.draft = repairDraftBasics({
          title: existing.title, subtitle: existing.subtitle, summary: existing.summary,
          body_markdown: existing.body_markdown, category: existing.category,
          tags: (() => { try { return JSON.parse(existing.tags_json || "[]"); } catch { return []; } })(),
        }, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
        state.stage = "fact_check";
        return state;
      }
    }
    const writing = await runAgent(env, "writing", {
      candidateId: candidate.id, articleId: state.existingArticleId || undefined,
      input: { ...input, research: state.research, plan: state.planning, _draft_context: { ...state.draftContext, category: state.planning.category, tags: state.planning.tags } },
      actor,
    });
    const articleId = Number((writing.effects as any)?.articleCreated || state.existingArticleId);
    if (!articleId) throw new Error("초안 기사 생성에 실패했습니다.");
    state.articleId = articleId;
    for (const url of state.material.sourceUrls.slice(0, 3)) {
      await db.prepare("INSERT OR IGNORE INTO article_sources (article_id, source_id, relation_type, source_url, canonical_url, citation_title) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(articleId, candidate.source_id || null, "primary", url, url, candidate.title).run().catch(() => null);
    }
    state.draft = repairDraftBasics(writing.output, { ...state.draftContext, category: state.planning.category, tags: state.planning.tags });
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
  if (stage === "editing") {
    const editing = await runAgent(env, "editing", { candidateId: candidate.id, articleId: state.articleId, input: { ...input, draft: state.draft, _draft_context: { ...state.draftContext, category: state.draft.category, tags: state.draft.tags } }, actor });
    state.draft = repairDraftBasics({ ...state.draft, ...editing.output, category: state.draft.category }, { ...state.draftContext, category: state.draft.category, tags: state.draft.tags });
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, slug = CASE WHEN slug LIKE '%-' || ? THEN ? ELSE slug END, status = 'in_review', updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(state.draft.title, state.draft.subtitle || null, state.draft.summary || null, state.draft.body_markdown, state.draft.category, JSON.stringify(state.draft.tags || []), candidate.id, slugify(state.draft.slug_en || candidate.title), state.articleId).run();
    const toppedUp = await ensureFactCheckClaims(db, state.articleId, { ...input, draft: state.draft, research: state.research });
    state.factCheck = { ...state.factCheck, claimsTotal: toppedUp.after, claimsSupplemented: Number(state.factCheck?.claimsSupplemented || 0) + toppedUp.supplemented, evidenceInserted: Number(state.factCheck?.evidenceInserted || 0) + toppedUp.evidenceInserted };
    const gate = await runQualityGate(db, state.articleId, actor);
    state.gate = gate;
    if (gate?.outcome === "publish_candidate" || (state.round || 0) >= 1) {
      await db.prepare("UPDATE article_candidates SET status = 'drafted', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(candidate.id).run();
      state.stage = "done";
    } else {
      state.gateBlockers = gate?.blockers;
      state.round = (state.round || 0) + 1;
      state.stage = "fact_check";
    }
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
