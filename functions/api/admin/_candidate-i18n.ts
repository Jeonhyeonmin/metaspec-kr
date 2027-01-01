/* 기사 후보 한국어 표시 + 교차 출처·분석 각도.
   후보는 해외 RSS 원문 그대로 쌓이므로, 표시 전에 제목·요약을 한국어로
   번역하고 왜 이슈인지·데이터로 볼 각도를 함께 만든다. 번역 결과는
   article_candidates에 저장해 기존 후보도 한 번만 번역된다. */
import { classifyCandidateOrigin, isOfficialSource, isOwnDataCandidate, titleSimilarity } from "./operations/_ops";
import { hasForeignCurrency, localizeForeignCurrency } from "./_localize.js";
import { quotaCooldownModels, recordAiUsage } from "./_ai-usage.js";

const COLUMNS: Record<string, string> = {
  title_ko: "TEXT",
  summary_ko: "TEXT",
  analysis_angle: "TEXT",
  cross_source_count: "INTEGER NOT NULL DEFAULT 1",
  cross_sources_json: "TEXT",
  draft_error: "TEXT",
  draft_started_at: "TEXT",
  draft_status: "TEXT",
  draft_stage: "TEXT",
  draft_heartbeat_at: "TEXT",
  draft_attempt_id: "TEXT",
  draft_state_json: "TEXT",
  /* 자체 데이터 후보의 대표 이미지. 수집 시점에 붙여 두지 않으면
     초안 단계에서 넣을 이미지가 없어 대표 이미지 차단이 남는다. */
  image_url: "TEXT",
  image_alt: "TEXT",
  image_source: "TEXT",
};

let candidateColumnsReady = false;
export async function ensureCandidateColumns(db: any) {
  if (candidateColumnsReady) return;
  const info = await db.prepare("PRAGMA table_info(article_candidates)").all();
  const have = new Set((info.results || []).map((r: any) => r.name));
  const missing = Object.entries(COLUMNS).filter(([name]) => !have.has(name))
    .map(([name, type]) => db.prepare(`ALTER TABLE article_candidates ADD COLUMN ${name} ${type}`));
  if (missing.length) {
    if (typeof db.batch === "function") await db.batch(missing);
    else for (const statement of missing) await statement.run();
  }
  candidateColumnsReady = true;
}

const hasHangul = (s: string) => /[\uAC00-\uD7A3]/.test(String(s || ""));

/* 같은 주제를 다룬 다른 출처 후보를 묶는다. 제목 유사도 0.3 이상이면
   같은 이슈로 보고, 출처가 다를 때만 교차 출처로 센다. */
export function crossSourcesFor(candidate: any, pool: any[]): any[] {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const other of pool) {
    if (other.id === candidate.id) continue;
    if (titleSimilarity(candidate.title, other.title) < 0.3) continue;
    const key = String(other.source_name || other.source_id || other.url || other.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: other.id, title: other.title, title_ko: other.title_ko || null, url: other.url, source_name: other.source_name || null });
  }
  return out;
}


/* 수집 시점에 후보에 저장된 교차 출처(cross_sources_json)와, 이미
   쌓인 후보 풀에서 찾은 교차 출처를 합친다. 수집 풀의 다른 매체
   기사는 후보로 등록되지 않으므로 저장분이 없으면 초안이 단일
   매체 재료만 받는다. */
export function storedCrossSources(candidate: any): any[] {
  try {
    const parsed = JSON.parse(candidate?.cross_sources_json || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c: any) => c && /^https?:\/\//.test(c.url || ""))
      .map((c: any) => ({ id: null, title: c.title, title_ko: null, url: c.url, source_name: c.source_name || null, summary: c.summary || "" }));
  } catch { return []; }
}

export function mergedCrossSources(candidate: any, pool: any[]): any[] {
  const out: any[] = [];
  const seen = new Set<string>();
  for (const item of [...storedCrossSources(candidate), ...crossSourcesFor(candidate, pool)]) {
    const key = String(item.url || item.source_name || item.title || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/* 옛 "메타스펙 독립 분석" 각도는 인용 기반 후보까지 독자 기사처럼
   보이게 했다. 저장된 후보를 읽을 때 실제 기원으로 다시 적어
   화면과 초안 입력에 옛 표기가 남지 않게 한다. */
export function candidateOrigin(row: any, crossCount = 0) {
  return classifyCandidateOrigin({
    candidate: row,
    source: { name: row?.source_name, domain: row?.source_domain },
    official: isOfficialSource({ name: row?.source_name, domain: row?.source_domain }),
    crossCount,
  });
}

export function normalizeCandidateAnalysisAngle(row: any, crossCount = 0): string | null {
  const angle = String(row?.analysis_angle || "").trim();
  if (!angle) return row?.analysis_angle || null;
  if (/^메타스펙 단독 데이터 후보:/.test(angle)) {
    return angle.replace(/^메타스펙 단독 데이터 후보:/, "메타스펙 독자 데이터 후보:");
  }
  if (/^메타스펙 자체 실측/.test(angle)) {
    return angle.replace(/^메타스펙 자체 실측 (리뷰|트렌드):/, "메타스펙 독자 데이터(자체 실측 $1):");
  }
  if (/^(보도 인용 분석|단일 매체 인용|공식 발표 기반 분석)/.test(angle)) {
    return "보도 기반 의견(독자 기사 아님): 보도를 재료로 읽고 메타스펙의 의견·해석을 담아 쓴다. 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 인용 매체를 밝힌다.";
  }
  if (!angle.startsWith("메타스펙 독립 분석")) return angle;
  const rest = angle.replace(/^메타스펙 독립 분석:\s*/, "");
  if (isOwnDataCandidate(row)) return "메타스펙 독자 데이터: " + rest;
  if (/공식 1차 발표/.test(rest) && crossCount === 0) {
    return "보도 기반 의견(독자 기사 아님): 보도를 재료로 읽고 메타스펙의 의견·해석을 담아 쓴다. 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 인용 매체를 밝힌다.";
  }
  return "보도 기반 의견(독자 기사 아님): 보도를 재료로 읽고 메타스펙의 의견·해석을 담아 쓴다. 제목·본문에 단독·독자·독립 기사라고 쓰지 않고 인용 매체를 밝힌다.";
}

/* 교차 출처가 많을수록 높게 매기던 옛 규칙은 이미 여러 웹진이
   다룬 주제를 후행하게 만들었다. 총 출처 2곳까지는 사실 확인
   가치로 인정하고, 3곳 이상은 포화된 주제로 감점한다. 공식·자체
   실측 단일 출처 후보를 낮게 깎지 않는다. */
export function effectivePriority(candidate: any, crossCount: number): number {
  const base = Number(candidate.priority || 50);
  if (crossCount <= 2) return base;
  return Math.max(30, base - (crossCount - 2) * 8);
}

const TRANSLATION_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "INTEGER" },
      title_ko: { type: "STRING" },
      summary_ko: { type: "STRING" },
      analysis_angle: { type: "STRING" },
    },
    required: ["id", "title_ko", "summary_ko", "analysis_angle"],
  },
};

/* 실패를 조용히 삼키지 않는다. 429/503은 재시도하고, 기본 모델이
   실패하면 대체 모델로 한 번 더 시도하며, 마지막 오류를 돌려준다. */
async function geminiJson(env: any, prompt: string, db: any = null): Promise<{ value: any; error: string | null }> {
  if (!env?.GEMINI_API_KEY) return { value: null, error: "GEMINI_API_KEY 환경변수가 없습니다." };
  const cooldown = await quotaCooldownModels(db);
  const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"].filter((m) => !cooldown.has(m));
  if (!models.length) return { value: null, error: "AI 사용량 한도로 번역 모델이 쿨다운 중입니다. 다음 슬롯에서 다시 시도하세요." };
  let lastError = "Gemini 호출 실패";
  for (const model of [...new Set(models)]) {
    for (let attempt = 0; attempt < 1; attempt++) {
      try {
        const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: TRANSLATION_SCHEMA, maxOutputTokens: 1024 },
          }),
        });
        const data: any = await response.json().catch(() => null);
        if (!response.ok) {
          const raw = String(data?.error?.message || "");
          await recordAiUsage(db, { stage: "candidate_translation", model, ok: false, httpStatus: response.status, usage: data?.usageMetadata, error: raw.slice(0, 300) || `HTTP ${response.status}` });
          lastError = response.status === 429 || /quota|rate.?limit|resource.?exhausted/i.test(raw)
            ? "AI 사용량 한도를 초과해 한글 번역에 실패했습니다. 잠시 후 '한글 번역 다시 시도'를 눌러주세요."
            : response.status === 404
              ? "AI 모델을 찾을 수 없어 한글 번역에 실패했습니다. 모델 설정을 확인하세요."
              : "AI 번역 서비스 오류(" + response.status + ")로 한글 번역에 실패했습니다. 잠시 후 다시 시도하세요.";

          break;
        }
        const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
        try {
          const parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
          await recordAiUsage(db, { stage: "candidate_translation", model, ok: true, httpStatus: response.status, usage: data?.usageMetadata });
          return { value: Array.isArray(parsed) ? parsed : parsed?.items || null, error: null };
        } catch { await recordAiUsage(db, { stage: "candidate_translation", model, ok: false, httpStatus: response.status, usage: data?.usageMetadata, error: "번역 결과 JSON 파싱 실패" }); lastError = "AI 번역 결과가 올바른 형식이 아니어서 저장하지 못했습니다. 다시 시도하면 자동으로 이어서 번역합니다."; break; }
      } catch (e: any) {
        const raw = String(e?.message || e);
        await recordAiUsage(db, { stage: "candidate_translation", model, ok: false, error: raw.slice(0, 300) });
        lastError = /too many subrequests/i.test(raw)
          ? "한 번의 실행에서 외부 요청 한도를 넘어 한글 번역을 마치지 못했습니다. 다시 시도하면 자동으로 이어서 번역합니다."
          : /timeout|aborted/i.test(raw)
            ? "AI 번역 응답이 늦어 한글 번역을 마치지 못했습니다. 다시 시도하면 자동으로 이어서 번역합니다."
            : "AI 번역 연결에 실패해 한글 번역을 마치지 못했습니다. 다시 시도하면 자동으로 이어서 번역합니다.";
        break;
      }
    }
  }
  return { value: null, error: lastError };
}

/* 미번역 후보를 3건씩 나눠 번역해 저장한다. 한 번에 많이 넣으면 출력이
   잘려 JSON 파싱이 실패하므로 작은 배치가 핵심이다. */
/* 이미 번역됐지만 해외 통화 기준이 남은 후보(예: 10파운드 이하)는
   AI 재번역 없이 결정적으로 원화 기준으로 교정해 저장한다.
   옛 독립 분석 표기도 실제 기원으로 함께 바로잡는다. */
export async function localizeCandidateRows(db: any, rows: any[]): Promise<number> {
  let changed = 0;
  for (const row of rows) {
    const normalizedAngle = normalizeCandidateAnalysisAngle(row, Math.max(0, Number(row.cross_source_count || 1) - 1));
    if (![row.title_ko, row.summary_ko, row.analysis_angle].some((v) => hasForeignCurrency(v)) && normalizedAngle === row.analysis_angle) continue;
    row.title_ko = row.title_ko ? localizeForeignCurrency(row.title_ko) : row.title_ko;
    row.summary_ko = row.summary_ko ? localizeForeignCurrency(row.summary_ko) : row.summary_ko;
    row.analysis_angle = normalizedAngle ? localizeForeignCurrency(normalizedAngle) : normalizedAngle;
    await db.prepare("UPDATE article_candidates SET title_ko = ?, summary_ko = ?, analysis_angle = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(row.title_ko || null, row.summary_ko || null, row.analysis_angle || null, row.id).run();
    changed += 1;
  }
  return changed;
}

export async function translateCandidates(db: any, env: any, rows: any[], max = 1): Promise<{ attempted: number; translated: number; error: string | null }> {
  await localizeCandidateRows(db, rows);
  const pending = rows.filter((r) => !r.title_ko && !hasHangul(r.title)).slice(0, max);
  const missingAngle = rows.filter((r) => r.title_ko && !r.analysis_angle).slice(0, Math.max(0, max - pending.length));
  const targets = [...pending, ...missingAngle];
  if (!targets.length) return { attempted: 0, translated: 0, error: null };
  let translated = 0;
  let error: string | null = null;
  /* 맨 위 후보는 단건으로 먼저 번역하고, 실패하면 엄격한 프롬프트로 재시도한다. */
  const first = await translateBatch(db, env, [targets[0]], true);
  translated += first.translated;
  if (!first.translated) error = first.error;
  for (let i = 1; i < targets.length; i += 3) {
    const batch = targets.slice(i, i + 3);
    const result = await translateBatch(db, env, batch);
    translated += result.translated;
    if (result.error) error = result.error;
  }
  const failed = targets.filter((r) => !r.title_ko && !hasHangul(r.title)).length;
  /* 일부만 성공해도 실패가 남으면 오류를 숨기지 않는다. */
  if (failed && !error) error = "후보 " + failed + "건의 한국어 번역이 완료되지 않았습니다.";
  return { attempted: targets.length, translated, error: failed ? error : null };
}

async function translateBatch(db: any, env: any, targets: any[], strict = false): Promise<{ translated: number; error: string | null }> {
  const input = targets.map((r) => ({ id: Number(r.id), title: r.title, summary: String(r.summary || "").slice(0, 600), source: r.source_name || null }));
  const prompt = [
    "너는 게임 데이터 분석 웹진 메타스펙의 편집자다. 아래 해외 기사 후보들을 한국어로 옮기고 분석 각도를 붙여라.",
    ...(strict ? ["중요: title_ko, summary_ko, analysis_angle은 반드시 한글 문장으로 써라. 영어로 답하면 실패로 처리된다. 게임명만 원어 표기를 유지하라."] : []),
    "규칙: title_ko는 원문 제목을 자연스러운 한국어로 번역하되 게임명·고유명사는 원어 표기를 유지한다. summary_ko는 요약을 2문장 이내 한국어로 옮긴다(요약이 없으면 제목에서 확인되는 사실만).",
    "현지화: 해외 웹진의 통화·가격 기준을 그대로 옮기지 마라. '10파운드 이하', 'under $20' 같은 해외 문턱은 한국 독자 기준 원화 구간으로 바꿔 쓴다(예: 10파운드 이하 -> 2만 원 이하, 20달러 이하 -> 3만 원 이하). 가격 금액도 원화 약값으로 쓰고, 한국 스토어 가격이 원문에 있으면 그 값을 우선한다. 날짜·시간은 한국 시간 기준으로, 해외 지역 한정 혜택은 한국 적용 여부를 밝혀라.",
    "analysis_angle은 세 항목을 한 문자열로 쓴다: '왜 이슈인가: ... / 우리 의견: 이 보도를 보고 메타스펙이 어떻게 해석하는지 / 흥미 요소: 한국 독자가 궁금해할 지점'. 원문에 없는 사실을 지어내지 마라. 단일 출처 주장이라는 한계가 있으면 밝혀라. 다른 매체 보도를 인용하는 후보를 독자·단독·독립 기사라고 부르지 마라. 독자 표기는 메타스펙이 직접 집계한 데이터에서 주제가 나온 경우에만 쓴다.",
    'JSON 배열만 출력하라: [{"id":숫자,"title_ko":"...","summary_ko":"...","analysis_angle":"..."}]',
    JSON.stringify(input),
  ].join("\n");
  const { value: parsed, error } = await geminiJson(env, prompt, db);
  if (!Array.isArray(parsed)) return { translated: 0, error };
  let translated = 0;
  for (const item of parsed) {
    const row = targets.find((r) => Number(r.id) === Number(item?.id));
    if (!row || !item.title_ko || !hasHangul(item.title_ko)) continue;
    /* AI가 해외 통화 기준을 그대로 옮겨도 결정적으로 원화 기준으로 바꾼다. */
    row.title_ko = localizeForeignCurrency(String(item.title_ko)).slice(0, 300);
    row.summary_ko = item.summary_ko ? localizeForeignCurrency(String(item.summary_ko)).slice(0, 1000) : row.summary_ko;
    /* 수집 시점에 붙은 기원 표기는 번역 각도로 덮지 않고 앞에 남긴다.
       옛 독립 분석 표기는 실제 기원으로 바꾼 뒤 보존한다. */
    const normalized = normalizeCandidateAnalysisAngle(row, Math.max(0, Number(row.cross_source_count || 1) - 1)) || "";
    const presetAngle = /^(메타스펙 독자 데이터|보도 기반 의견)/.test(normalized) ? normalized : "";
    row.analysis_angle = item.analysis_angle
      ? localizeForeignCurrency(presetAngle ? presetAngle + " / " + String(item.analysis_angle) : String(item.analysis_angle)).slice(0, 1200)
      : row.analysis_angle;
    await db.prepare("UPDATE article_candidates SET title_ko = ?, summary_ko = ?, analysis_angle = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(row.title_ko, row.summary_ko || null, row.analysis_angle || null, row.id).run();
    translated += 1;
  }
  const failed = targets.filter((r) => !r.title_ko && !hasHangul(r.title)).length;
  return { translated, error: failed ? error || "번역 결과에 한글이 없어 저장하지 않았습니다." : null };
}
