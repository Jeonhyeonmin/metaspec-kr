/* MetaSpec Editorial Contract (TASK 02·03·04).
   기존 5단계 에이전트(research→planning→writing→fact_check→editing)와
   35점 게이트를 교체하지 않고 그 위에 얹는 계약이다.
   - 기사 유형 7종과 유형별 작성 모듈 (docs/prompts/writing/*.md가 원본 문서)
   - 파이프라인 상태 매핑 (기존 candidate/article status와 호환)
   - Claim Registry 상태 매핑 (기존 claims.verification_status와 호환)
   - Critical Editor 결정적 검사 (AI 검수와 별개로 기계가 잡는 패턴)
   - 100점 품질 평가 (35점 게이트와 병행, 발행 차단은 기존 게이트가 담당) */

import EDITORIAL_POLICY from "../_editorial-policy.js"; /* 원본: src/data/editorial-policy.json (생성 모듈, check_prompt_sync 검사) */
export { EDITORIAL_POLICY };
export const ARTICLE_TYPES = {
  breaking_news: {
    label: "Breaking News", category: "게임 소식", depth: "fast",
    prompt: "게임 뉴스다. 최신 사실과 공식 발표 중심으로 쓴다. 모든 기사에 동일한 글 구조를 강제하지 않는다.  발표 내용 요약에서 끝내지 말고 확인된 사실과 업계·독자 영향을 나눠 써라. 누가 무엇을 언제 어디서 발표했는지, 한국 독자의 구매·플레이·관망 판단이 어떻게 달라지는지, 후속으로 확인할 일정·조건이 무엇인지 구체적으로 적어라. 공식 발표와 언론 보도를 구분하고, 확인되지 않은 정보는 제외하거나 미확인으로 명시하라. 영향 분석은 근거 있는 범위에서만 하고 불필요한 산업 분석으로 분량을 채우지 마라.",
  },
  industry_analysis: {
    label: "Game Industry Analysis", category: "트렌드", depth: "deep",
    prompt: "산업 분석이다. 시장·기업·사업 구조 중심으로 쓴다. 모든 기사에 동일한 글 구조를 강제하지 않는다.  개념 설명에서 끝내지 말고 데이터와 실제 사례 비교, 그 해석을 함께 써라. 사건을 발생시킨 구조적 요인과 기업의 전략·이해관계, 시장·경쟁 환경을 탐색하고 과거 유사 사례와 비교하라. 현상→확인된 사실→데이터·사례→관계→해석→한계 순서로 쓰되 사실과 분석을 문장 단위로 구분하라. 숫자는 많이 나열하는 게 아니라 어떤 의미인지, 비교 대상과 기준이 무엇인지 설명하라.",
  },
  data_analysis: {
    label: "Data Analysis", category: "트렌드", depth: "deep",
    prompt: "심층 분석이다. 데이터·비교·원인 분석 중심으로 쓴다. 모든 기사에 동일한 글 구조를 강제하지 않는다.  Steam 리뷰·동시 접속자 변화와 게임 수명, 가격 대비 플레이 가치처럼 메타스펙이 직접 집계할 수 있는 데이터를 우선하라. 데이터 출처·측정 기준·기간·표본을 명시하고 비교 대상의 기준을 통일하라. 수치에서 확인되는 사실과 해석을 구분하고 표본의 한계를 설명하라. 숫자의 개수가 아니라 숫자가 갖는 의미를 설명하고, 데이터가 뒷받침하지 않는 결론을 쓰지 마라. 계산은 원수치와 계산식을 함께 적어라.",
  },
  game_technology: {
    label: "Game Technology", category: "트렌드", depth: "deep",
    prompt: "게임 기술·최적화 기사다. 기술의 원리와 기존 기술과의 차이, 실제 게임에서의 활용, 성능·품질 영향, 장점과 한계를 설명하라. PC 최적화와 하드웨어 성능은 해상도·프레임·설정 같은 측정 조건과 함께 쓰고, 조건 없는 성능 수치를 만들지 마라. 개발자 관점과 일반 이용자 관점의 차이를 나눠라.",
  },
  review_buying_guide: {
    label: "Review & Buying Guide", category: "게임 리뷰", depth: "standard",
    prompt: "리뷰다. 실제 플레이 경험과 평가 중심으로 쓴다. 모든 기사에 동일한 글 구조를 강제하지 않는다.  장단점 나열에서 끝내지 말고 플레이 경험의 근거와 비평을 함께 써라. 실제 플레이 여부와 테스트 환경·버전을 명시하고, play_memo가 없으면 플레이한 것처럼 쓰지 말고 유저 평가·공식 설명 근거로 써라. 게임 시스템과 밸런스 설계, 가격 대비 플레이 가치, Steam 리뷰 데이터의 실제 분석(긍정률·리뷰 수·표본·시점), 성능·최적화를 확인된 범위에서 구체적 장면·시스템으로 설명하고 적합·부적합한 이용자를 구분하라.",
  },
  rumor_verification: {
    label: "Rumor & Verification", category: "유출 검증", depth: "deep",
    prompt: "루머다. 출처 검증과 신뢰도 판단 중심으로 쓴다. 모든 기사에 동일한 글 구조를 강제하지 않는다.  루머 정리에서 끝내지 말고 출처 추적과 신뢰도 평가를 본문에 드러내라. 최초 유포 출처와 원본 자료, 정보 제공자의 과거 적중 이력, 독립 교차 검증, 공식 입장, 현재 확인 가능한 사실과 미확인 사항을 분리하라. 전적이 없으면 미검증 출처로 명시하고, 근거가 부족하면 임의의 확률을 만들지 마라. 신뢰도 점수에는 평가 근거를 함께 공개하라.",
  },
  opinion_editorial: {
    label: "Opinion & Editorial", category: "트렌드", depth: "deep",
    prompt: "오피니언이다. 핵심 주장과 그 주장이 답하는 질문을 먼저 명시하고 근거를 제시한 뒤 반대 관점을 검토하라. 논리적 비약을 피하고 사실과 가치 판단을 구분하라. 결론에 도달하는 논리를 독자가 따라올 수 있게 써라.",
  },
};

export function isArticleType(value) {
  return typeof value === "string" && value in ARTICLE_TYPES;
}

export function inferArticleType(input = {}) {
  if (isArticleType(input.article_type)) return input.article_type;
  if (isArticleType(input.plan?.article_type)) return input.plan.article_type;
  const category = input.category || input.plan?.category || input.candidate?.category || "";
  const text = `${input.title || ""} ${input.candidate?.title || ""} ${input.candidate?.title_ko || ""} ${input.candidate?.topic || ""} ${input.topic || ""}`.toLowerCase();
  if (category === "유출 검증" || category === "rumor" || /루머|유출|rumor|leak/.test(text)) return "rumor_verification";
  if (category === "게임 리뷰") return "review_buying_guide";
  if (/엔진|그래픽|프레임|fps|해상도|업스케일|레이 트레이싱|기술|engine|graphics|performance/.test(text)) return "game_technology";
  if (/판매량|동시 접속|긍정률|매출|시장 규모|통계|데이터|sales|concurrent|revenue/.test(text)) return "data_analysis";
  if (category === "트렌드") return "industry_analysis";
  return "breaking_news";
}

export function pipelineDepthFor(articleType) {
  return ARTICLE_TYPES[articleType]?.depth || "standard";
}

/* TASK 02 상태와 기존 DB 상태의 매핑. DB CHECK 제약을 바꾸지 않고
   editorial_state 컬럼에 TASK 02 상태를 병행 기록한다. */
export const PIPELINE_STATE_MAP = {
  DISCOVERED: { candidate: "discovered" },
  RESEARCHING: { candidate: "reviewing" },
  VERIFICATION_REQUIRED: { article: "draft" },
  EDITORIAL_REVIEW: { article: "draft" },
  WRITING: { article: "draft" },
  EDITING: { article: "in_review" },
  APPROVAL_REQUIRED: { article: "in_review" },
  APPROVED: { article: "approved" },
  PUBLISHED: { article: "published", candidate: "published" },
  REJECTED: { article: "rejected", candidate: "rejected" },
};

/* Editorial Agent 판단: 작성 가치가 없거나 핵심 사실이 확인되지 않은
   후보는 길게 쓰지 말고 보류한다. 단, 운영자가 직접 초안을 요청한
   경로에서는 재료 자체가 없을 때만 하드 보류하고, 나머지는 판단
   근거를 상태에 남겨 검수자가 볼 수 있게 한다. */
export function editorialDecision({ research, planning, material } = {}) {
  const reasons = [];
  const keyFacts = Array.isArray(research?.key_facts) ? research.key_facts.filter(Boolean) : [];
  const sources = Array.isArray(research?.sources) ? research.sources.filter((s) => s?.url) : [];
  const materialChars = (material?.materials || []).reduce((sum, m) => sum + String(m?.excerpt || "").length, 0);
  let valueScore = 0;
  if (keyFacts.length >= 10) valueScore += 35; else if (keyFacts.length >= 5) valueScore += 25; else if (keyFacts.length >= 3) valueScore += 15;
  if (sources.length >= 2) valueScore += 25; else if (sources.length === 1) valueScore += 12;
  if (planning?.angle) valueScore += 20;
  if (planning?.reader_value || planning?.target_reader) valueScore += 20;
  if (!materialChars && !keyFacts.length) reasons.push("출처 재료와 확인된 사실이 없어 작성할 수 없습니다.");
  if (planning?.hold_recommendation) reasons.push("기획 단계가 발행 보류를 권고했습니다.");
  if (keyFacts.length < 3) reasons.push("확인된 핵심 사실이 3건 미만입니다.");
  const hardHold = !materialChars && !keyFacts.length;
  return {
    decision: hardHold ? "hold" : "proceed",
    hard_hold: hardHold,
    value_score: Math.min(100, valueScore),
    reasons,
    article_type: inferArticleType({ plan: planning }),
    pipeline_depth: pipelineDepthFor(inferArticleType({ plan: planning })),
  };
}

/* Claim Registry (TASK 04): 기존 verification_status를 유지하면서
   레지스트리 상태 6종을 병행한다. 근거 URL이 제공된 출처 목록에
   없으면 출처 조작 가능성을 표시한다. */
export const REGISTRY_STATUS_MAP = {
  supported: "VERIFIED",
  partially_true: "PARTIALLY_VERIFIED",
  disputed: "DISPUTED",
  false: "FALSE",
  unverified: "UNVERIFIED",
  pending: "UNVERIFIED",
};

export function registryStatusFor(claim, allowedSourceUrls) {
  const status = REGISTRY_STATUS_MAP[claim?.verification_status] || "UNVERIFIED";
  const evidenceUrls = (claim?.evidence || []).map((e) => e?.url).filter(Boolean);
  const fabricated = allowedSourceUrls && evidenceUrls.length > 0
    && evidenceUrls.every((url) => !allowedSourceUrls.has(url));
  if (fabricated) return { registry_status: "UNVERIFIED", fabricated_source: true };
  if (status === "VERIFIED" && !evidenceUrls.length) return { registry_status: "REPORTED", fabricated_source: false };
  if (status === "UNVERIFIED" && evidenceUrls.length && claim?.claim_type === "quote") {
    return { registry_status: "REPORTED", fabricated_source: false };
  }
  return { registry_status: status, fabricated_source: false };
}

export function normalizeClaimRegistry(claims, allowedSourceUrls) {
  return (claims || []).map((claim, index) => {
    const { registry_status, fabricated_source } = registryStatusFor(claim, allowedSourceUrls);
    return {
      ...claim,
      claim_id: claim.claim_id || `claim-${index + 1}`,
      source_id: (claim.evidence || [])[0]?.url || null,
      registry_status,
      fabricated_source,
      notes: claim.notes || (fabricated_source ? "근거 URL이 제공된 출처 목록에 없습니다." : ""),
    };
  });
}

const CLICHES = [
  "업계의 관심이 집중", "새로운 국면", "귀추가 주목", "단순한 문제가 아니다",
  "중요한 의미를 갖는다", "앞으로의 행보가 주목", "파장을 일으킬 전망",
  "기대감을 높인다", "관망하는 태도가 요구", "업계가 주목",
];

function paragraphsOf(body) {
  return String(body || "").split(/\n\s*\n/).map((p) => p.trim())
    .filter((p) => p.length > 20 && !p.startsWith("#") && !p.startsWith("|") && !p.startsWith("![") && !p.startsWith("*"));
}

/* Critical Editor 결정적 검사: AI 편집 의견과 독립적으로 기계가
   잡을 수 있는 패턴만 검사한다. 사실 판정은 하지 않는다. */
export function criticalReviewChecks(article = {}) {
  const body = String(article.body_markdown || article.body || "");
  const title = String(article.title || "");
  const summary = String(article.summary || article.description || "");
  const factual_issues = [];
  const source_issues = [];
  const logical_issues = [];
  const redundancy_issues = [];
  const style_issues = [];

  const paragraphs = paragraphsOf(body);
  const sentences = paragraphs.join(" ").split(/(?<=[.!?。])\s+/).map((s) => s.trim()).filter((s) => s.length >= 8);
  const seen = new Map();
  for (const sentence of sentences) {
    const key = sentence.replace(/[^0-9a-z가-힣]/gi, "").slice(0, 80);
    if (key && seen.has(key) && !redundancy_issues.some((i)=>i.includes(sentence.slice(0,60)))) redundancy_issues.push(`같은 문장이 반복됩니다: ${sentence.slice(0, 60)}`);
    seen.set(key, true);
  }
  if (summary && paragraphs[0]) {
    const summaryTokens = new Set(summary.match(/[가-힣]{2,}|[a-z]{3,}/gi) || []);
    const introTokens = new Set(paragraphs[0].match(/[가-힣]{2,}|[a-z]{3,}/gi) || []);
    const overlap = [...summaryTokens].filter((t) => introTokens.has(t)).length;
    if (summaryTokens.size && overlap / summaryTokens.size > 0.85) {
      redundancy_issues.push("요약과 도입부가 같은 내용을 반복합니다.");
    }
  }
  if (paragraphs.length >= 4) {
    const lengths = paragraphs.map((p) => p.length);
    const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    const variance = lengths.reduce((sum, len) => sum + Math.abs(len - avg), 0) / lengths.length;
    if (avg > 0 && variance / avg < 0.12) style_issues.push("문단 길이가 지나치게 균일합니다.");
  }
  for (const cliche of CLICHES) {
    if (body.includes(cliche)) style_issues.push(`상투적 표현이 있습니다: ${cliche}`);
  }
  const genericCaptions = (body.match(/관련 공식 이미지/g) || []).length;
  if (genericCaptions >= 2) style_issues.push(`일반 캡션 '관련 공식 이미지'가 ${genericCaptions}회 반복됩니다.`);
  if (summary && !/[.!?。다요]$/.test(summary.trim())) {
    logical_issues.push("description이 완결 문장으로 끝나지 않습니다.");
  }
  const closingQuestions = paragraphs.filter((p) => /[?？]\s*$/.test(p)).length;
  if (closingQuestions >= 2) redundancy_issues.push("마무리 질문이 두 번 이상 나옵니다.");
  const titleTokens = (title.match(/[가-힣]{2,}|[A-Za-z]{3,}/g) || []).filter((t) => t.length >= 2);
  if (titleTokens.length && !titleTokens.some((t) => body.includes(t))) {
    logical_issues.push("제목의 핵심 단어가 본문에 없습니다.");
  }
  const quotedMedia = [...body.matchAll(/(블룸버그|로이터|유로게이머|IGN|폴리곤|Polygon|Eurogamer|Bloomberg|Reuters)/g)].map((m) => m[1]);
  const sourceSection = body.split(/##\s*출처/)[1] || "";
  for (const media of [...new Set(quotedMedia)]) {
    if (sourceSection && !sourceSection.toLowerCase().includes(media.toLowerCase())) {
      source_issues.push(`본문이 ${media} 보도를 인용하지만 출처 목록에 없습니다.`);
    }
  }
  return { factual_issues, source_issues, logical_issues, redundancy_issues, style_issues };
}

/* 100점 품질 평가 (2026-12-25 재구축). 사실 정확성 25, 정보 충실도 20,
   논리적 구성 15, 자연스러운 문체 15, 가독성 10, 독창적인 맥락과 해석 10,
   SEO 기본 품질 5. 80점 이상 통과, 치명 오류는 총점과 무관하게 탈락.
   80점 미만은 자동 게시하지 않는다(게이트가 needs_revision으로 막는다).
   분석 깊이는 문장 자연스러움이 아니라 본문에 실제로 있는 비교·계산·
   해석·사례 신호로만 센다. 신호가 없으면 요약 기사로 보고 감점한다. */
const ANALYSIS_SIGNALS = [
  /비교하면|대비|반면|차이는|보다 (높|낮|많|적|빠르|느리)/,
  /계산하면|환산하면|나누면|비율로|증가율|감소율|전년|전월|지난달|작년/,
  /의미는|시사|보여준다|뜻이다|영향을|판단이 달라|결정해야|선택지/,
  /때문이다|이유는|원인은|배경에는|구조적/,
  /사례|전작|이전 작품|과거에는|업계에서는|경쟁작/,
  /한계|주의할|다만|반대로|예외/,
];
const CATEGORY_SIGNALS = {
  "게임 소식": [/영향|일정|조건|후속|한국|구매|예약|출시일/],
  "게임 리뷰": [/시스템|밸런스|플레이|조작|난이도|최적화|프레임|가격|가치|긍정률/],
  "트렌드": [/데이터|동시 접속|판매량|매출|긍정률|비교|사례|변화/],
  "유출 검증": [/출처|전적|교차|공식 입장|신뢰|미확인|원본/],
};
export function qualityScore100({ factScore = 0, logicScore = 0, editingScore = 0, sources = [], claims = [], violations = [], critical = {}, body = "", category = "", title = "", summary = "", tags = [] } = {}) {
  const supported = claims.filter((c) => c.verification_status === "supported").length;
  const partially = claims.filter((c) => c.verification_status === "partially_true").length;
  const claimRatio = claims.length ? (supported + partially * 0.5) / claims.length : 0;
  const factual = Math.round(Math.min(25, (factScore / 15) * 17 + claimRatio * 8));
  const text = String(body || "");
  const paragraphs = paragraphsOf(text);
  const signalHits = ANALYSIS_SIGNALS.filter((re) => re.test(text)).length;
  const categoryHits = (CATEGORY_SIGNALS[category] || []).filter((re) => re.test(text)).length;
  const numericFacts = (text.match(/\d[\d,.]*\s*(%|원|달러|장|건|명|시간|분|개|위|배|GB|fps)/g) || []).length;
  const reliabilities = sources.map((s) => Number(s.reliability_score ?? s.reliability)).filter((v) => Number.isFinite(v) && v > 0);
  const avgRel = reliabilities.length ? reliabilities.reduce((a, b) => a + b, 0) / reliabilities.length : 0;
  const relNorm = avgRel > 1 ? avgRel / 100 : avgRel;
  const information = Math.round(Math.min(20,
    (sources.length >= 2 ? 5 : sources.length === 1 ? 2 : 0) + relNorm * 3 +
    claimRatio * 5 + (claims.length ? Math.min(4, numericFacts) : 0) +
    Math.min(3, Math.floor(paragraphs.length / 3))));
  const logic = Math.round(Math.max(0, Math.min(15, (logicScore / 10) * 13 + (paragraphs.length >= 4 ? 2 : paragraphs.length >= 2 ? 1 : 0) - (critical.logical_issues || []).length * 2)));
  const style = Math.round(Math.max(0, Math.min(15,
    (editingScore / 10) * 11 + Math.max(0, 4 - violations.length) -
    (critical.redundancy_issues || []).length * 2 - (critical.style_issues || []).length)));
  const avgPara = paragraphs.length ? paragraphs.reduce((a, p) => a + p.length, 0) / paragraphs.length : 0;
  const readability = Math.round(Math.max(0, Math.min(10,
    (paragraphs.length >= 6 ? 4 : paragraphs.length >= 4 ? 3 : paragraphs.length >= 2 ? 1 : 0) +
    (avgPara >= 120 && avgPara <= 450 ? 3 : avgPara > 0 ? 1 : 0) +
    Math.max(0, 3 - (critical.redundancy_issues || []).length))));
  let context = Math.min(10, signalHits * 1.5 + categoryHits + (numericFacts >= 3 ? 1 : 0));
  if (paragraphs.length < 3) context = Math.min(context, 4);
  context = Math.round(Math.max(0, context));
  const seo = Math.round(Math.max(0, Math.min(5,
    (title && title.length >= 10 ? 2 : title ? 1 : 0) +
    (summary && summary.length >= 30 ? 2 : summary ? 1 : 0) +
    (Array.isArray(tags) && tags.length >= 3 ? 1 : 0))));
  const breakdown = {
    factual_accuracy: factual, information_depth: information, logic_structure: logic,
    natural_style: style, readability, context_interpretation: context, seo_quality: seo,
  };
  const total = Object.values(breakdown).reduce((a, b) => a + b, 0);
  return {
    overall_score: total,
    breakdown,
    publication_recommendation: total >= EDITORIAL_POLICY.quality.pass_score ? "publish_candidate" : total >= EDITORIAL_POLICY.quality.revise_score ? "revise_and_recheck" : "rewrite_or_discard",
  };
}

export async function ensureEditorialColumns(db) {
  const alters = [
    "ALTER TABLE articles ADD COLUMN article_type TEXT",
    "ALTER TABLE articles ADD COLUMN editorial_state TEXT",
    "ALTER TABLE claims ADD COLUMN registry_status TEXT",
    "ALTER TABLE claims ADD COLUMN notes TEXT",
    "ALTER TABLE claim_evidence ADD COLUMN source_id INTEGER",
  ];
  for (const sql of alters) {
    try { await db.prepare(sql).run(); } catch { /* 이미 있으면 무시 */ }
  }
}

/* Research Dossier (2026-12-25 재구축). 수집 재료와 Research 출력을
   구조화된 자료집으로 묶는다. 사실마다 source_id를 연결하고, 연결이
   없거나 원문 추출 재료가 부족하면 장문 작성을 보류한다. 출처 URL만
   있는 것은 근거 확보로 세지 않는다. */
/* 조사 재시도 결과는 첫 결과를 교체하지 않고 합친다. 교체하면
   첫 조사에서 연결됐던 사실을 잃어 확인 사실이 오히려 줄어든다
   (2026-12-25 FF Resonance 3건 고정). 배열 필드는 중복 제거해
   누적하고, 나머지 필드는 재시도 값을 우선하되 비면 첫 값을 쓴다. */
export function mergeResearchOutputs(first = {}, retry = {}) {
  const merged = { ...(first || {}), ...(retry || {}) };
  const listFields = ["verified_facts", "key_facts", "source_registry", "direct_quotes", "statistics", "contextual_information", "community_reactions", "unverified_claims", "unknowns", "contradictions"];
  for (const field of listFields) {
    const seen = new Set(); const out = [];
    for (const item of [...(Array.isArray(first?.[field]) ? first[field] : []), ...(Array.isArray(retry?.[field]) ? retry[field] : [])]) {
      const key = typeof item === "string" ? item.replace(/\s+/g, " ").trim()
        : String(item?.fact || item?.text || item?.url || JSON.stringify(item)).replace(/\s+/g, " ").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key); out.push(item);
    }
    if (out.length) merged[field] = out;
  }
  for (const [key, value] of Object.entries(merged)) {
    if ((value === "" || value === null || value === undefined) && first?.[key]) merged[key] = first[key];
  }
  return merged;
}

export function buildResearchDossier({ candidate = {}, material = {}, research = {} } = {}) {
  const materials = Array.isArray(material.materials) ? material.materials : [];
  const registry = Array.isArray(research.source_registry) ? research.source_registry : [];
  const sources = materials.map((m, i) => {
    const reg = registry.find((r) => r.url === m.url) || {};
    return {
      source_id: `src-${i + 1}`,
      source_name: reg.publisher || m.host || "",
      source_url: m.url || "",
      published_at: reg.published_at || "",
      source_type: m.kind || reg.source_kind || "unknown",
      source_reliability: (m.kind === "community" || reg.source_kind === "community") ? "community"
        : (m.kind === "official" || reg.is_original) ? "original" : "reported",
      extracted_content: String(m.excerpt || ""),
      extracted_chars: String(m.excerpt || "").length,
    };
  });
  /* AI가 source_url 끝 슬래시·www·쿼리를 바꿔 적으면 연결이 끊겨
     확인 사실이 1건으로 떨어졌다. 정규화한 주소로도 찾는다. */
  const normUrl = (u) => String(u || "").trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").split(/[?#]/)[0].replace(/\/$/, "");
  const byUrl = new Map(sources.flatMap((s) => [[s.source_url, s.source_id], [normUrl(s.source_url), s.source_id]]));
  /* AI가 리다이렉트 최종 주소 등 재료와 다른 경로를 적으면 연결이
     끊긴다. 같은 호스트 출처가 재료에 하나뿐이면 그 출처로 연결한다.
     같은 호스트가 여럿이면 어느 글인지 확정할 수 없어 연결하지 않는다. */
  const hostOf = (u) => normUrl(u).split("/")[0];
  const byHost = new Map();
  for (const s of sources) {
    const host = hostOf(s.source_url);
    if (!host) continue;
    byHost.set(host, byHost.has(host) ? null : s.source_id);
  }
  // 재료에 없는 출처는 편입하지 않는다. AI가 지어낸 출처가
  // 레지스트리에 들어가 근거처럼 보이는 것을 막는다.
  /* verified_facts가 1건이라도 있으면 key_facts를 통째로 버리던
     구조라 사실이 모자랐다. 둘 다 받아 중복만 제거한다. */
  const rawFacts = [
    ...(Array.isArray(research.verified_facts) ? research.verified_facts : []),
    ...(Array.isArray(research.key_facts) ? research.key_facts : []),
  ];
  const verified_facts = rawFacts.map((f) => {
    if (typeof f === "string") return { fact: f, source_id: null }; // 문자열 사실은 자동 연결하지 않는다
    const source_id = f.source_id && sources.some((s) => s.source_id === f.source_id)
      ? f.source_id
      : (f.source_url ? byUrl.get(f.source_url) || byUrl.get(normUrl(f.source_url)) || byHost.get(hostOf(f.source_url)) || null : null);
    return { fact: String(f.fact || f.text || ""), source_id };
  }).filter((f) => f.fact);
  /* 같은 사실이 연결본과 문자열본으로 겹치면 연결본만 남긴다. */
  const dedupedFacts = [];
  const seenFacts = new Map();
  for (const f of verified_facts) {
    const key = f.fact.replace(/\s+/g, " ").trim();
    const prev = seenFacts.get(key);
    if (prev) { if (!prev.source_id && f.source_id) prev.source_id = f.source_id; continue; }
    seenFacts.set(key, f); dedupedFacts.push(f);
  }
  /* 커뮤니티 출처에 연결된 주장은 사실이 아니라 반응·여론이다.
     verified_facts에서 빼고 community_reactions로 분리해, 작성
     단계가 커뮤니티 글을 사실 근거로 쓰지 못하게 한다. */
  const communityIds = new Set(sources.filter((x) => x.source_reliability === "community").map((x) => x.source_id));
  const community_reactions = [
    ...(Array.isArray(research.community_reactions) ? research.community_reactions : []),
    ...dedupedFacts.filter((f) => f.source_id && communityIds.has(f.source_id)).map((f) => f.fact),
  ];
  const factOnly = dedupedFacts.filter((f) => !(f.source_id && communityIds.has(f.source_id)));
  /* 연결 안 된 사실도 버리지 않는다. 핵심 주장 근거로는 못 쓰지만
     배경·맥락 재료로는 쓸 수 있게 contextual_information으로 옮긴다.
     연결 사실 개수가 모자라다는 이유만으로 재료 충분한 후보를
     보류하지 않는다(2026-12-25 널널하게 지시). 치명 오류와
     출처 없는 핵심 주장 차단은 품질 게이트가 따로 막는다. */
  const unlinkedFacts = factOnly.filter((f) => !f.source_id).map((f) => f.fact);
  return {
    article_topic: candidate.title_ko || candidate.title || candidate.topic || "",
    sources,
    verified_facts: factOnly,
    community_reactions,
    direct_quotes: Array.isArray(research.direct_quotes) ? research.direct_quotes : [],
    statistics: Array.isArray(research.statistics) ? research.statistics : [],
    contextual_information: [...(Array.isArray(research.contextual_information) ? research.contextual_information : (research.summary ? [research.summary] : [])), ...unlinkedFacts],
    uncertain_claims: Array.isArray(research.unverified_claims) ? research.unverified_claims : (Array.isArray(research.unknowns) ? research.unknowns : []),
    contradictions: Array.isArray(research.contradictions) ? research.contradictions : [],
  };
}

export function assessResearchDossier(dossier = {}) {
  const sources = Array.isArray(dossier.sources) ? dossier.sources : [];
  const facts = Array.isArray(dossier.verified_facts) ? dossier.verified_facts : [];
  const factSources = sources.filter((s) => s.source_reliability !== "community");
  const extractedChars = factSources.reduce((sum, s) => sum + (s.extracted_chars || String(s.extracted_content || "").length), 0);
  const linkedFacts = facts.filter((f) => f.source_id && factSources.some((s) => s.source_id === f.source_id && (s.extracted_chars || 0) > 0)).length;
  const reasons = [];
  const researchPolicy = EDITORIAL_POLICY.research;
  if (!factSources.some((s) => (s.extracted_chars || 0) >= researchPolicy.min_single_source_extracted_chars)) reasons.push("원문 본문이 추출된 출처가 없습니다. RSS 설명만으로 장문 기사를 쓰지 않습니다.");
  if (extractedChars < researchPolicy.min_total_extracted_chars) reasons.push(`추출된 원문 재료가 ${extractedChars}자로 부족합니다. 추가 자료를 확보하거나 보류하세요.`);
  if (linkedFacts < researchPolicy.min_linked_facts) reasons.push(`source_id가 연결된 확인 사실이 ${linkedFacts}건으로 ${researchPolicy.min_linked_facts}건 미만입니다.`);
  return {
    sufficient: reasons.length === 0,
    reasons,
    extracted_chars: extractedChars,
    fact_count: facts.length,
    linked_fact_count: linkedFacts,
    source_count: sources.length,
  };
}
