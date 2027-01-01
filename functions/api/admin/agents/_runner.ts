import { cleanString, slugify } from "../_lib";
import { estimateCostUsd, ensureOpsTables } from "../operations/_ops";
import { AGENTS, validateAgainstSchema } from "./_definitions";
import { validatePost } from "../_post-rules";
import { repairDraftBasics } from "../_draft-repair.js";
import { extractFactCheckClaims, MIN_FACT_CHECK_CLAIMS, persistFactCheckClaims } from "../_fact-check-repair.js";
import type { AgentName } from "./_definitions";
import { ARTICLE_TYPES, criticalReviewChecks, ensureEditorialColumns, inferArticleType, normalizeClaimRegistry, pipelineDepthFor } from "./_editorial-contract.js";
import { AGENT_TIME_BUDGETS, DRAFT_STAGE_DEADLINE_MS } from "../_draft-state.js";
import { saveReconciledArticleMetadata } from "../_data-features.js";
import { normalizeArticleOutput } from "../_article-contract.js";
import { quotaCooldownModels, recordAiUsage } from "../_ai-usage.js";

/* 기사 유형별 작성 모듈을 실제 호출 시스템 프롬프트에 주입한다.
   프롬프트 파일만 만들고 호출하지 않는 상태를 만들지 않기 위해서다.
   유형은 기획 결과(article_type)를 우선하고 없으면 카테고리·제목으로 추론한다. */
function effectiveDefinition(agent: AgentName, input: any) { return AGENTS[agent]; }

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ensureAgentTables(db: any) {
  await db.prepare("CREATE TABLE IF NOT EXISTS agent_prompt_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, agent_name TEXT NOT NULL, prompt_version TEXT NOT NULL, schema_version TEXT NOT NULL, prompt_hash TEXT NOT NULL, system_prompt TEXT NOT NULL, input_schema_json TEXT NOT NULL, output_schema_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(agent_name, prompt_version))").run();
}

async function recordPromptVersion(db: any, def: any) {
  await ensureAgentTables(db);
  await db.prepare("INSERT OR IGNORE INTO agent_prompt_versions (agent_name, prompt_version, schema_version, prompt_hash, system_prompt, input_schema_json, output_schema_json) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(def.name, def.promptVersion, def.schemaVersion, await sha256Hex(def.systemPrompt), def.systemPrompt, JSON.stringify(def.inputSchema), JSON.stringify(def.outputSchema)).run();
}

/* 초안 생성 전용 모델. 무료 등급 후속인 Gemini Helium을 먼저 쓰고,
   할당량·과부하에 걸리면 기존 무료 Flash 계열로 폴백한다. 후보 번역
   같은 단순 작업은 GEMINI_MODEL(경량)에 남겨 Helium 할당량을 초안에 아낀다. */
export const DRAFT_MODELS = ["gemini-helium", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
/* 본문 작성·편집만 헬륨 HIGH를 쓰고, 조사·팩트체크 같은 가벼운
   작업은 경량 모델로 고정한다. */
export const LIGHT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
export function modelsForAgent(env: any, agentName: string): string[] {
  if (agentName === "writing" || agentName === "editing") return draftModels(env);
  return [...LIGHT_MODELS];
}
export function draftModels(env: any): string[] {
  const models = [...new Set([env.GEMINI_DRAFT_MODEL || DRAFT_MODELS[0], ...DRAFT_MODELS])];
  /* 자동 재시도에서는 모델 순서를 돌린다. 예전에는 첫 모델을 아예
     건너뛰어, 앞 모델이 할당량·과부하로 죽고 Flash-Lite까지 503인
     상황에서는 정작 회복됐을 수 있는 모델을 빼고 같은 과부하
     모델들만 반복했다. 첫 모델이 단계 시간 예산의 가장 큰 몫을
     받으므로, 재시도마다 시작 모델을 바꿔 각 모델이 큰 몫을 한 번씩
     받게 한다. GEMINI_DRAFT_SKIP_FIRST는 옛 호출 호환용으로 회전
     1회와 같게 취급한다. */
  /* 재시도에서도 헬륨이 항상 첫 모델이다. 순서를 돌리면 시간 초과
     뒤 재시도가 3.8부터 시작해 "왜 헬륨 안 쓰냐"는 화면이 된다.
     폴백은 헬륨이 할당량·과부하로 빨리 실패할 때만 같은 호출
     안에서 일어난다. */
  /* 자동 재시도에서는 헬륨을 건너뛰고 폴백부터 시작한다. 첫 시도에서
     헬륨이 마감까지 갔다면 같은 순서 반복은 같은 시간 초과만
     재현된다. 재시도는 빠른 모델로 회복하는 경로다. */
  if (Number(env.GEMINI_DRAFT_RETRY_ATTEMPT || 0) > 0 && models.length > 1) return models.slice(1);
  return models;
}
/* Helium·Gemini 4와 3.6+는 temperature/topP/topK를 무시하고 향후
   오류로 바뀐다. 대신 thinkingLevel로 추론 깊이를 정한다.
   글쓰기·편집은 헬륨에서 사고 높음(HIGH)으로 둔다(2026-12-25
   사용자 지시). 시간 초과는 재료 축소와 예산 확대로 막고,
   폴백 모델은 낮게 유지해 Helium이 막혔을 때 빨리 회복한다. */
export function generationConfigFor(model: string, def: any, maxOutputTokens: number) {
  const base: any = { responseMimeType: "application/json", responseSchema: def.outputSchema, maxOutputTokens };
  if (/^gemini-(helium|4|3\.[6-9])/.test(model)) {
    const deep = def.name === "editing";
    const writing = def.name === "writing" && model === "gemini-helium";
    const deepHigh = deep && model === "gemini-helium";
    base.thinkingConfig = { thinkingLevel: def._thinkingLevel || (writing || deepHigh ? "HIGH" : "LOW"), includeThoughts: false };
    if (model === "gemini-helium" || model.startsWith("gemini-4")) base.maxOutputTokens = Math.min(Math.max(maxOutputTokens, 4096), 8192);
    return base;
  }
  base.temperature = 0.4;
  return base;
}

export function parseAiJson(text: string) {
  const cleaned = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try { return JSON.parse(cleaned); } catch {}
  const start = cleaned.indexOf("{"); const end = cleaned.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
  throw new Error("no json object");
}

/* _draft_context는 결정적 수리용 내부 상태(이미지 후보·출처가
   최상위 필드와 중복)라 AI에 보내지 않는다. _gate_blockers도
   보강 지시문에 이미 들어 있어 중복이다. */
export function aiVisibleInput(input: any) {
  if (!input || typeof input !== "object") return input;
  const { _draft_context, _gate_blockers, ...visible } = input;
  return visible;
}

async function callGemini(env: any, def: any, input: any, deadlineEpoch?: number, maxOutputTokens = 4096) {
  const cooldown = await quotaCooldownModels(env.EDITORIAL_DB);
  const models = modelsForAgent(env, def.name).filter((m) => !cooldown.has(m));
  if (!models.length) {
    throw Object.assign(new Error("AI 사용량 한도로 모델이 쿨다운 중입니다. 다음 슬롯에서 다시 시도하세요."), { status: 429, code: "ai_quota" });
  }
  let lastError: any = null;
  /* 모델별 실패를 전부 모은다. 마지막 모델 오류만 남기면 앞 모델이
     할당량으로 죽었는지 연결이 끊겼는지 알 수 없어 관리자 화면에
     뭉뚱그린 문구만 남는다. */
  const failures: string[] = [];
  const deadline = deadlineEpoch || Date.now() + 60000;

  /* 모델 한 개 시도. 성공하면 결과를, 실패하면 오류를 던진다.
     externalSignal은 경주에서 진 쪽을 정리할 때만 쓴다. 이긴 쪽이
     정해지기 전에는 어느 모델도 중간에 끊지 않는다. */
  async function attemptModel(model: string, externalSignal?: AbortSignal) {
    for (let variant = 0; variant < 2; variant++) {
      const remaining = deadline - Date.now();
      if (remaining < 8000) break;
      const fullConfig = generationConfigFor(model, def, maxOutputTokens);
      const config = variant === 0 ? fullConfig : {
        responseMimeType: "application/json",
        maxOutputTokens: fullConfig.maxOutputTokens,
        ...(fullConfig.thinkingConfig ? { thinkingConfig: fullConfig.thinkingConfig } : {}),
      };
      let response: Response;
      try {
        const timeoutSignal = AbortSignal.timeout(Math.floor(remaining));
        const signal = externalSignal && typeof (AbortSignal as any).any === "function"
          ? (AbortSignal as any).any([externalSignal, timeoutSignal])
          : timeoutSignal;
        response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: def.systemPrompt + (variant ? "\n반드시 JSON 객체 하나만 반환하라." : "") }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify(aiVisibleInput(input)) }] }],
            generationConfig: config,
          }),
        });
      } catch (error: any) {
        /* 경주에서 진 쪽을 정리한 중단이면 실패로 기록하지 않는다. */
        if (externalSignal?.aborted) throw error;
        const causeChain: string[] = [];
        let cause: any = error;
        for (let depth = 0; cause && depth < 4; depth++) {
          causeChain.push([cause?.name, cause?.code, cause?.message].filter(Boolean).join(" "));
          cause = cause?.cause;
        }
        const raw = causeChain.join(" ← ");
        await recordAiUsage(env.EDITORIAL_DB, { stage: def.name, model, ok: false, error: raw.slice(0, 300) });
        failures.push(`${model}: ${raw.slice(0, 220)}`);
        throw Object.assign(new Error((/timeout|timed out|aborted/i.test(raw)
          ? "AI 응답 시간이 초과됐습니다. 잠시 후 다시 시도하세요."
          : "AI 서비스 연결에 실패했습니다. 잠시 후 다시 시도하세요.") + ` [${model}: ${raw.slice(0, 220)}]`), { status: 502, code: "ai_unavailable" });
      }
      const data: any = await response.json().catch(() => ({}));
      if (response.ok) {
        const text = data?.candidates?.[0]?.content?.parts?.filter((part: any) => !part.thought).map((part: any) => part.text || "").join("") || "";
        const finishReason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "";
        try {
          const output = parseAiJson(text);
          if (output && typeof output === "object") {
            const required = new Set(def.outputSchema?.required || []);
            for (const [key, prop] of Object.entries<any>(def.outputSchema?.properties || {})) {
              if (required.has(key) || !(key in output)) continue;
              const v = output[key];
              const ok = prop.type === "string" ? typeof v === "string"
                : prop.type === "number" ? typeof v === "number"
                : prop.type === "array" ? Array.isArray(v)
                : prop.type === "object" ? Boolean(v) && typeof v === "object" && !Array.isArray(v)
                : true;
              if (!ok) delete output[key];
            }
          }
          const schemaErrors = validateAgainstSchema(output, def.outputSchema);
          if (schemaErrors.length) {
            await recordAiUsage(env.EDITORIAL_DB, { stage: def.name, model, ok: false, httpStatus: response.status, usage: data?.usageMetadata, error: "출력 스키마 검증 실패 " + schemaErrors.join("; ").slice(0, 200) });
            failures.push(`${model}: 출력 스키마 검증 실패 ${schemaErrors.join("; ").slice(0, 160)}`);
            throw Object.assign(new Error(`AI 출력 스키마 검증 실패: ${schemaErrors.join("; ")} [${model}]`), { status: 502, code: "ai_bad_output" });
          }
          await recordAiUsage(env.EDITORIAL_DB, { stage: def.name, model, ok: true, httpStatus: response.status, usage: data?.usageMetadata });
          return { output, model, usage: data?.usageMetadata || null };
        } catch (error: any) {
          if (error?.code === "ai_bad_output") throw error;
          await recordAiUsage(env.EDITORIAL_DB, { stage: def.name, model, ok: false, httpStatus: response.status, usage: data?.usageMetadata, error: `출력 JSON 파싱 실패 finishReason=${finishReason || "unknown"}` });
          failures.push(`${model}: 출력 JSON 파싱 실패 finishReason=${finishReason || "unknown"} textLength=${text.length}`);
          throw Object.assign(new Error(`AI 출력 형식이 올바르지 않습니다. 다시 시도하세요. [${model} finishReason=${finishReason || "unknown"} textLength=${text.length}]`), { status: 502, code: "ai_bad_output" });
        }
      }
      const raw = String(data?.error?.message || data?.error?.status || "");
      const quota = response.status === 429 || /quota|rate.?limit|resource.?exhausted/i.test(raw);
      const overloaded = response.status === 503 || /high demand|overloaded|temporarily unavailable/i.test(raw);
      const httpError = Object.assign(new Error(
        (quota
          ? "AI 사용량 한도를 초과했습니다. 잠시 후 다시 시도하세요."
          : overloaded
            ? "AI 모델 과부하로 실패했습니다. 잠시 후 다시 시도하세요."
            : response.status === 404
              ? "AI 모델을 찾을 수 없습니다. 모델 설정을 확인하세요."
              : "AI 서비스 오류로 실패했습니다. 잠시 후 다시 시도하세요.") + ` [${model} HTTP ${response.status}: ${raw.slice(0, 240)}]`),
        { status: quota ? 429 : overloaded ? 503 : 502, code: quota ? "ai_quota" : overloaded ? "ai_overloaded" : "ai_unavailable" });
      await recordAiUsage(env.EDITORIAL_DB, { stage: def.name, model, ok: false, httpStatus: response.status, usage: data?.usageMetadata, error: raw.slice(0, 300) || `HTTP ${response.status}` });
      failures.push(`${model}: HTTP ${response.status} ${raw.slice(0, 180)}`);
      /* 400은 스키마·설정 비호환일 수 있어 단순 설정으로 한 번 더. */
      if (!(response.status === 400 && variant === 0 && deadline - Date.now() > 12000)) throw httpError;
    }
    throw lastError || Object.assign(new Error("AI 응답 시간이 초과됐습니다. 잠시 후 다시 시도하세요."), { status: 502, code: "ai_unavailable" });
  }

  /* 백그라운드 실행이라 모델을 순서대로 시도한다. 헬륨을 중간에
     끊어 폴백과 경주시키지 않는다. 헬륨이 빨리 실패하면 남은
     시간을 폴백이 이어받고, 마감까지 가면 단계 재시도가 폴백부터
     시작한다. */
  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    if (deadline - Date.now() < 8000) break;
    try {
      return await attemptModel(models[modelIndex]);
    } catch (error: any) {
      lastError = error;
    }
  }
  if (lastError && failures.length > 1) {
    lastError = Object.assign(new Error(lastError.message + " (모델별 실패: " + failures.join(" / ").slice(0, 700) + ")"), { status: lastError.status, code: lastError.code });
  }
  throw lastError || new Error("AI 호출에 실패했습니다. 잠시 후 다시 시도하세요.");
}

async function saveOutputDataFeatures(db: any, articleId: number, output: any, effects: Record<string, unknown>, input: any = {}) {
  if (!articleId) return;
  /* 스팀 실측은 AI 출력보다 재료 실측값이 우선이다. AI가 appId만
     채우고 긍정률·가격을 비우면 data_steam 차단이 남았다. */
  if (input?.steam_data) output.data_features = { ...(output.data_features || {}), ...input.steam_data };
  if (!output.data_features) return;
  try {
    effects.dataFeatures = await saveReconciledArticleMetadata(db, articleId, output.data_features, output.body_markdown || "");
  } catch (error: any) {
    /* 저장 실패를 null로 삼키면 본문은 고쳐졌는데 옛 지표가 남아
       같은 차단이 반복되고 이유도 보이지 않는다. */
    effects.dataFeaturesError = String(error?.message || error);
  }
}

async function applySideEffects(db: any, agent: AgentName, output: any, opts: any, runId: number | null, input: any = {}) {
  const effects: Record<string, unknown> = {};
  if (opts.dryRun || opts.mock) return effects;
  if (agent === "research" && opts.candidateId) {
    await db.prepare("UPDATE article_candidates SET summary = COALESCE(?, summary), status = CASE WHEN status = \"discovered\" THEN \"reviewing\" ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(cleanString(output.summary, 2000) || null, opts.candidateId).run();
    effects.candidateUpdated = opts.candidateId;
  }
  if (agent === "writing") {
    if (opts.articleId) {
      await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN (\"draft\", \"rejected\")").bind(output.title, output.subtitle || null, output.summary || null, output.body_markdown || "", output.category || null, JSON.stringify(output.tags || []), opts.articleId).run();
      effects.articleUpdated = opts.articleId;
      await saveOutputDataFeatures(db, opts.articleId, output, effects, input);
    } else {
      await ensureEditorialColumns(db);
      /* 후보에 이미 초안이 있으면 새 기사를 만들지 않고 같은
         기사를 고친다. 후보당 초안 1건이 불변식이다. 예전에는
         candidate_id 유일 제약이 없는 환경에서 중복 초안이
         생겼고, 제약이 있으면 슬러그 오류로 오인됐다. */
      if (opts.candidateId) {
        const existing = await db.prepare("SELECT id, status FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(opts.candidateId).first().catch(() => null);
        if (existing?.id && ["draft", "rejected", "in_review"].includes(existing.status)) {
          await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(output.title, output.subtitle || null, output.summary || null, output.body_markdown || "", output.category || null, JSON.stringify(output.tags || []), existing.id).run();
          effects.articleCreated = existing.id;
          effects.articleReused = existing.id;
          await saveOutputDataFeatures(db, existing.id, output, effects, input);
          return effects;
        }
      }
      const baseSlug = englishSlug(output.slug_en);
      let inserted: any = null;
      for (const slug of [baseSlug, baseSlug + "-update", baseSlug + "-analysis", baseSlug + "-report", baseSlug + "-briefing", baseSlug + "-overview", baseSlug + "-details", ...(opts.candidateId ? [baseSlug + "-" + opts.candidateId, baseSlug + "-update-" + opts.candidateId] : [])]) {
        try {
          inserted = await db.prepare("INSERT INTO articles (candidate_id, created_by_run_id, slug, title, subtitle, summary, body_markdown, category, tags_json, author_name, status, article_type, editorial_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(opts.candidateId || null, runId, slug, output.title, output.subtitle || null, output.summary || null, output.body_markdown || "", output.category || null, JSON.stringify(output.tags || []), "ai-writing", "draft", output.article_type || inferArticleType(input), "EDITING").run();
          break;
        } catch (error: any) {
          if (!/UNIQUE constraint/i.test(String(error?.message || error))) throw error;
        }
      }
      if (!inserted) throw new Error("같은 슬러그의 기사가 있어 초안을 저장하지 못했습니다.");
      effects.articleCreated = inserted.meta?.last_row_id || (await db.prepare("SELECT id FROM articles WHERE candidate_id = ? ORDER BY id DESC LIMIT 1").bind(opts.candidateId || null).first().catch(() => null))?.id;
      await saveOutputDataFeatures(db, effects.articleCreated, output, effects, input);
      /* 작성만 끝난 상태는 완료가 아니다. 후보를 drafted로 바꾸면
         사실 검증·게이트 전에 끊겨도 복구 경로가 완성으로 오인해
         짧은 본문·빈 주장 목록인 채로 끝난다. drafted 전환은
         품질 게이트를 마친 draft-system만 한다. */
    }
  }
  if (agent === "fact_check" && opts.articleId) {
    // AI가 claims를 비우거나 적게 줘도 사실 검증 기록 자체가 사라지면 안 된다.
    // 먼저 AI 주장을 저장하고, 최소 건수에 못 미치면 후보·조사·출처 재료에서
    // 검증 가능한 문장을 결정적으로 보충한다.
    const allowedUrls = new Set([...(input?.source_urls || []), ...(input?.sources || []).map((s: any) => s?.source_url || s?.canonical_url || s?.url)].filter(Boolean));
    const aiClaims = normalizeClaimRegistry(Array.isArray(output.claims) ? output.claims : [], allowedUrls.size ? allowedUrls : null);
    const aiPersisted = await persistFactCheckClaims(db, opts.articleId, aiClaims, runId, allowedUrls.size ? allowedUrls : null);
    let supplemented = { claimsInserted: 0, evidenceInserted: 0 };
    if (aiPersisted.claimsInserted < MIN_FACT_CHECK_CLAIMS) {
      const extra = extractFactCheckClaims(input || opts.input || {}, {
        limit: Math.max(MIN_FACT_CHECK_CLAIMS, 5),
        excludeTexts: aiClaims.map((claim: any) => claim?.claim_text),
      });
      supplemented = await persistFactCheckClaims(db, opts.articleId, extra, runId, allowedUrls.size ? allowedUrls : null);
    }
    effects.claimsInserted = aiPersisted.claimsInserted + supplemented.claimsInserted;
    effects.claimsFromAi = aiPersisted.claimsInserted;
    effects.claimsSupplemented = supplemented.claimsInserted;
    effects.evidenceInserted = aiPersisted.evidenceInserted + supplemented.evidenceInserted;
  }
  if (agent === "editing" && opts.articleId) {
    await db.prepare("UPDATE articles SET title = ?, subtitle = ?, summary = ?, body_markdown = ?, category = COALESCE(?, category), tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN (\"draft\", \"in_review\", \"rejected\")").bind(output.title, output.subtitle || null, output.summary || null, output.body_markdown || "", output.category || null, JSON.stringify(output.tags || output.seo?.tags || []), opts.articleId).run();
    effects.articleUpdated = opts.articleId;
    await saveOutputDataFeatures(db, opts.articleId, output, effects, input);
  }
  return effects;
}

function englishSlug(value: unknown): string {
  // URL 슬러그는 영단어 하이픈 형태만 허용한다. 숫자·해시·타임스탬프 슬러그 금지.
  const slug = slugify(String(value || ""));
  if (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(slug)) return slug;
  return "metaspec-article-update";
}

/* 구조화 섹션을 계약대로 조립한다. 허용 목록 밖 이미지·출처, 내부
   표기, 채우기 캡션, 쓸모없는 표·차트는 여기서 버려지고, 남은
   계약 오류는 게이트 위반으로 합쳐 재작성 대상이 된다. */
function normalizeOutput(agent: AgentName, output: any, input: any) {
  if (agent !== "writing" && agent !== "editing") return { output, contractErrors: [] as any[] };
  const imageCandidates = Array.isArray(input?.image_candidates) ? input.image_candidates
    : Array.isArray(input?._draft_context?.imageCandidates) ? input._draft_context.imageCandidates : null;
  const sourceUrls = Array.isArray(input?.source_urls) ? input.source_urls
    : Array.isArray(input?._draft_context?.sourceUrls) ? input._draft_context.sourceUrls : null;
  const result = normalizeArticleOutput(output, {
    allowedImageUrls: imageCandidates ? new Set(imageCandidates.map((c: any) => c?.url).filter(Boolean)) : null,
    allowedSourceUrls: sourceUrls ? new Set(sourceUrls) : null,
    imageCandidates: imageCandidates || [],
  });
  return { output: result.output, contractErrors: result.errors.map((e: any) => ({ ...e, severity: "revise" })) };
}

function gateForOutput(agent: AgentName, output: any, input: any) {
  if (agent !== "writing" && agent !== "editing") return null;
  const category = output.category || input?.article?.category || input?.draft?.category || input?.plan?.category;
  const imageCandidates = Array.isArray(input?.image_candidates) ? input.image_candidates : null;
  const sourceUrls = Array.isArray(input?.source_urls) ? input.source_urls : null;
  return validatePost({
    category,
    title: output.title,
    body: output.body_markdown,
    description: output.summary,
    tags: output.tags || output.seo?.tags || [],
    playMemo: Boolean(input?.play_memo),
    allowedImageUrls: imageCandidates ? new Set(imageCandidates.map((c: any) => c?.url).filter(Boolean)) : null,
    allowedSourceUrls: sourceUrls ? new Set(sourceUrls) : null,
    rumor: category === "유출 검증" ? output : null,
  });
}

export interface RunOptions { candidateId?: number; articleId?: number; input?: any; dryRun?: boolean; mock?: boolean; actor?: string; budgetOverride?: { initialMs: number; rewriteMs: number; maxOutputTokens: number }; thinkingLevel?: string; firstModelMs?: number; }

export async function runAgent(env: any, agent: AgentName, opts: RunOptions) {
  let def: any = AGENTS[agent];
  const db = env.EDITORIAL_DB || null;
  let input = opts.input && typeof opts.input === "object" ? { ...opts.input } : {};
  if (db && opts.candidateId && !input.candidate) {
    input.candidate = await db.prepare("SELECT id, title, title_ko, url, summary, summary_ko, topic, category, analysis_angle FROM article_candidates WHERE id = ?").bind(opts.candidateId).first();
  }
  /* 수정 경로는 draft에 본문을 이미 실어 보낸다. article을 또
     채우면 같은 본문이 입력에 두 번 들어간다. */
  if (db && opts.articleId && !input.article && !input.draft) {
    input.article = await db.prepare("SELECT id, slug, title, subtitle, summary, body_markdown, category, tags_json FROM articles WHERE id = ?").bind(opts.articleId).first();
    const sources = await db.prepare("SELECT * FROM article_sources WHERE article_id = ?").bind(opts.articleId).all();
    input.sources = sources.results || [];
  }
  def = effectiveDefinition(agent, input);
  if (opts.thinkingLevel || opts.firstModelMs) def = { ...def, _thinkingLevel: opts.thinkingLevel, _firstModelMs: opts.firstModelMs };
  if (agent === "writing") input.article_type = inferArticleType(input);
  const inputHash = await sha256Hex(JSON.stringify(input));
  let runId: number | null = null;
  if (db) {
    await recordPromptVersion(db, def);
    const inserted = await db.prepare("INSERT INTO agent_runs (agent_name, run_type, status, model, prompt_version, input_hash, metadata_json, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)").bind(agent, opts.mock ? "test" : opts.dryRun ? "dry_run" : "manual", "running", opts.mock ? "mock" : draftModels(env)[0], def.promptVersion, inputHash, JSON.stringify({ candidateId: opts.candidateId || null, articleId: opts.articleId || null, actor: opts.actor || null, schemaVersion: def.schemaVersion })).run();
    runId = inserted.meta?.last_row_id || null;
  }
  const stageStartedAt = Date.now();
  const budget = opts.budgetOverride || AGENT_TIME_BUDGETS[agent] || { initialMs: 45000, rewriteMs: 0, maxOutputTokens: 4096 };
  try {
    let output: any; let model = "mock"; let usage: any = null;
    if (opts.mock) { output = def.mockOutput; }
    else {
      if (!env.GEMINI_API_KEY) throw Object.assign(new Error("GEMINI_API_KEY 환경변수가 설정되지 않았습니다. mock 테스트를 사용하거나 키를 설정하세요."), { status: 503, code: "ai_not_configured" });
      try {
        const result = await callGemini(env, def, input, stageStartedAt + budget.initialMs, budget.maxOutputTokens);
        output = result.output; model = result.model; usage = result.usage;
      } catch (error: any) {
        // 사실 검증 호출이 할당량·일시 오류로 죽어도 초안 전체를 버리지 않는다.
        // 빈 출력으로 진행하면 applySideEffects가 출처 재료에서 주장을 보충한다.
        if (agent !== "fact_check" || !opts.articleId) throw error;
        output = { verdict: "needs_revision", claims: [], issues: ["AI 사실 검증 호출 실패: " + String(error?.message || error)] };
        model = "deterministic-fact-check-fallback"; usage = null;
      }
      /* 주장 부족 시 AI를 한 번 더 부르지 않는다. 예전 재호출은
         사실 검증 한 단계를 최대 240초로 늘린 시간 초과 원인이었다.
         부족분은 아래 결정적 보충이 출처 재료에서 채운다. */
    }
    if (agent === "fact_check" && opts.articleId && (!Array.isArray(output.claims) || output.claims.length < MIN_FACT_CHECK_CLAIMS)) {
      const extra = extractFactCheckClaims(input, {
        limit: Math.max(MIN_FACT_CHECK_CLAIMS, 5),
        excludeTexts: (output.claims || []).map((claim: any) => claim?.claim_text),
      }).map(({ _origin, _evidence_ratio, ...claim }: any) => claim);
      output = { ...output, claims: [...(output.claims || []), ...extra].slice(0, 8), issues: [...(output.issues || []), ...(extra.length ? ["AI 주장 부족분을 출처 재료에서 결정적으로 보충했습니다."] : [])] };
    }
    const normalized = normalizeOutput(agent, output, input);
    output = normalized.output;
    /* 카테고리·기사 유형은 시스템이 확정한다. AI 출력 스키마에서
       뺐으므로 여기서 채운다. */
    if (agent === "writing" || agent === "editing") {
      if (!output.category) output.category = input?.plan?.category || input?.draft?.category || input?.article?.category || input?.candidate?.category || "게임 소식";
      if (!output.article_type) output.article_type = inferArticleType(input);
    }
    let contractErrors = normalized.contractErrors;
    if ((agent === "writing" || agent === "editing") && input?._draft_context) output = repairDraftBasics(output, input._draft_context);
    if (agent === "editing" && output && typeof output === "object") {
      /* Critical Editor AI 의견과 독립적인 결정적 검사를 합친다. */
      const critical = criticalReviewChecks(output);
      for (const key of ["factual_issues", "source_issues", "logical_issues", "redundancy_issues", "style_issues"] as const) {
        output[key] = [...new Set([...(Array.isArray(output[key]) ? output[key] : []), ...critical[key]])];
      }
      output.required_changes = [...new Set([...(Array.isArray(output.required_changes) ? output.required_changes : []),
        ...critical.source_issues, ...critical.logical_issues, ...critical.redundancy_issues])];
    }
    const errors = validateAgainstSchema(output, def.outputSchema);
    if (errors.length) throw new Error("AI 출력 스키마 검증 실패: " + errors.join("; "));
    // 기계 검증 게이트: writing/editing 출력이 위반이면 위반 목록을 주고
    // 최대 3회까지 재작성시키고, 끝까지 통과하지 못하면 저장하지 않는다.
    // mock은 스키마·기록 경로 테스트용이라 게이트를 적용하지 않는다.
    let gate = opts.mock ? null : gateForOutput(agent, output, input);
    /* 경고(warn)는 재작성 사유가 아니다. 필수 위반만 남긴다. */
    if (gate) gate = { ...gate, violations: gate.violations.filter((v: any) => v.severity !== "warn") };
    if (gate && contractErrors.length) {
      gate = { ...gate, ok: false, violations: [...contractErrors, ...gate.violations] };
    }
    /* 초안 경로(_draft_context)에서도 반드시 재작성한다. 다만 재작성
       마감은 첫 호출이 끝난 뒤 새로 시작하지 않는다. 단계 시작부터
       초기 45초+재작성 40초, 합계 85초 안에 끝내야 화면·엣지
       제한을 넘지 않는다. 재작성은 1회로 제한하고, 더 나쁜
       출력이면 이전 출력을 유지한다. */
    const stageDeadline = Math.min(stageStartedAt + DRAFT_STAGE_DEADLINE_MS - 5000, stageStartedAt + budget.initialMs + budget.rewriteMs);
    /* 독자 판단 질문이 아예 없으면 결정적 수리로 만들 수 없다.
   예전에는 재작성 대상이 아니라 AI 수정 1회로 끝나고
   reader_question·data_poll 차단이 그대로 남았다. */
    /* 위반 종류를 골라 재작성하면 목록 밖 위반은 영원히 남는다.
       게이트 위반이 있으면 종류와 무관하게 1회 재작성한다. */
    /* 수정 요청(required_changes)과 보강 단계(_expand_instruction)는
       이미 두 번째 패스라 여기서 또 재작성하면 호출만 중복된다. */
    const majorGate = gate && !gate.ok && gate.violations.length > 0
      && !input?.required_changes?.length && !input?._expand_instruction;
    for (let attempt = 1; majorGate && attempt < 2 && stageDeadline - Date.now() > 15000; attempt++) {
      const retryInput = {
        ...input,
        _gate_violations: gate.violations,
        _gate_stats: gate.stats,
        _previous_output: { title: output.title, summary: output.summary, sections: output.sections, reader_question: output.reader_question, sources: output.sources, tags: output.tags, slug_en: output.slug_en },
        _rewrite_instruction: "이전 출력은 필수 규칙을 통과하지 못했다. 현재 본문 산문은 " + Number(gate.stats?.proseChars || 0) + "자다. _gate_violations에 적힌 필수 항목만 고쳐 전체를 다시 써라. 본문 3,000자 이상, 주제 맞는 이미지 1장 이상. 없는 사실·수치·이미지·링크를 만들지 마라.",
      };
      let retry;
      try { retry = await callGemini(env, def, retryInput, stageDeadline, budget.maxOutputTokens); }
      catch { break; }
      const retryNormalized = normalizeOutput(agent, retry.output, input);
      let retryOutput = retryNormalized.output;
      if (input?._draft_context) retryOutput = repairDraftBasics(retryOutput, input._draft_context);
      const retryErrors = validateAgainstSchema(retryOutput, def.outputSchema);
      if (retryErrors.length) break;
      let retryGate = gateForOutput(agent, retryOutput, input);
      if (retryGate) retryGate = { ...retryGate, violations: retryGate.violations.filter((v: any) => v.severity !== "warn") };
      if (retryGate && retryNormalized.contractErrors.length) {
        retryGate = { ...retryGate, ok: false, violations: [...retryNormalized.contractErrors, ...retryGate.violations] };
      }
      /* 위반 개수만 세면 분량을 채운 재작성이 다른 위반 1개 때문에
         버려진다. 분량 부족분을 벌점에 넣어 실제로 나아진 쪽을 고른다. */
      /* 분량 부족분도 벌점에 넣는다. 위반 개수만 세면 1,173자
         초안과 2,800자 재작성이 동점으로 취급돼 짧은 쪽이 남았다.
         부족분은 최대 900으로 눌러 위반 1개보다 무겁지 않게 한다. */
      const penalty = (g: any) => g.violations.length * 1000
        + Math.max(0, 3000 - Number(g.stats?.proseChars || 0))
        + g.violations.filter((v: any) => v.code === "empty_section").length * 300;
      const better = retryGate && penalty(retryGate) < penalty(gate);
      if (better) { output = retryOutput; model = retry.model; usage = retry.usage; gate = retryGate; contractErrors = retryNormalized.contractErrors; }
      else if (retryGate?.ok) { output = retryOutput; gate = retryGate; contractErrors = retryNormalized.contractErrors; }
    }
    /* 게이트 위반은 발행을 막는 것이지 초안 저장을 막는 것이 아니다.
       예전에는 위반 시 초안을 버려 작성 단계가 오류로 끝나고 후보가
       영원히 초안 없이 남았다. 초안은 검수 대기로 저장하고 위반은
       품질 게이트 결과로 남겨 사람이 고칠 수 있게 한다. */
    const effects = db ? await applySideEffects(db, agent, output, opts, runId, input) : {};
    if (agent === "fact_check" && opts.articleId && !opts.dryRun && !opts.mock && !Number((effects as any).claimsInserted)) {
      throw Object.assign(new Error("사실 검증 주장을 한 건도 저장하지 못했습니다. 출처 재료와 본문을 확인하세요."), { status: 422, code: "fact_check_no_claims" });
    }
    const outputHash = await sha256Hex(JSON.stringify(output));
    if (db && runId) {
      await db.prepare("UPDATE agent_runs SET status = ?, model = ?, output_hash = ?, metadata_json = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind("succeeded", model, outputHash, JSON.stringify({ candidateId: opts.candidateId || null, articleId: opts.articleId || null, actor: opts.actor || null, schemaVersion: def.schemaVersion, promptHash: await sha256Hex(def.systemPrompt), inputKeys: Object.keys(input || {}), outputKeys: Object.keys(output || {}), outputTitle: output?.title || null, usage, effects, dryRun: Boolean(opts.dryRun), mock: Boolean(opts.mock) }), runId).run();
    }
    if (db && runId && usage) { try { await ensureOpsTables(db); const cost = estimateCostUsd(env, usage); await db.prepare("INSERT INTO cost_records (agent_run_id, agent_name, model, prompt_tokens, completion_tokens, total_tokens, estimated_cost_usd, rate_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(runId, agent, model, cost.promptTokens, cost.completionTokens, cost.totalTokens, cost.estimatedCostUsd, cost.rateNote).run(); } catch (e) {} }
    return { runId, agent, promptVersion: def.promptVersion, schemaVersion: def.schemaVersion, model, stored: Boolean(db && runId), dryRun: Boolean(opts.dryRun), mock: Boolean(opts.mock), output, effects, usage, gate };
  } catch (error: any) {
    if (db && runId) {
      await db.prepare("UPDATE agent_runs SET status = ?, error_message = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").bind("failed", String(error?.message || error).slice(0, 1000), runId).run().catch(() => {});
    }
    throw error;
  }
}
