/* MetaSpec Editorial Contract (TASK 02·03·04).
   기존 5단계 에이전트(research→planning→writing→fact_check→editing)와
   35점 게이트를 교체하지 않고 그 위에 얹는 계약이다.
   - 기사 유형 7종과 유형별 작성 모듈 (docs/prompts/writing/*.md가 원본 문서)
   - 파이프라인 상태 매핑 (기존 candidate/article status와 호환)
   - Claim Registry 상태 매핑 (기존 claims.verification_status와 호환)
   - Critical Editor 결정적 검사 (AI 검수와 별개로 기계가 잡는 패턴)
   - 100점 품질 평가 (35점 게이트와 병행, 발행 차단은 기존 게이트가 담당) */

export const ARTICLE_TYPES = {
  breaking_news: {
    label: "Breaking News", category: "게임 소식", depth: "fast",
    prompt: "속보다. 가장 중요한 사실부터 전달하고 사건 발생 시점과 보도 시점을 구분하라. 공식 발표와 언론 보도를 나눠 쓰고, 확인되지 않은 정보는 제외하거나 미확인으로 명시하라. 불필요한 산업 분석을 붙이지 말고 후속 보도가 필요한 사항을 마지막에 명시하라. 분량을 채우려고 배경 설명을 늘리지 마라.",
  },
  industry_analysis: {
    label: "Game Industry Analysis", category: "트렌드", depth: "deep",
    prompt: "산업 분석이다. 사건을 발생시킨 구조적 요인과 기업의 전략·이해관계, 시장·경쟁 환경을 탐색하라. 과거 유사 사례와 비교하되 단순 사건 요약으로 끝내지 마라. 분석은 현상→확인된 사실→데이터·맥락→관계→해석→한계 순서로 쓰고, 사실과 분석을 문장 단위로 구분하라.",
  },
  data_analysis: {
    label: "Data Analysis", category: "트렌드", depth: "deep",
    prompt: "데이터 분석이다. 데이터 출처·측정 기준·기간·표본을 명시하고 비교 대상의 기준을 통일하라. 수치에서 확인되는 사실과 해석을 구분하고, 표본의 한계를 설명하라. 데이터가 뒷받침하지 않는 결론을 쓰지 마라. 계산은 원수치와 계산식을 함께 적어라.",
  },
  game_technology: {
    label: "Game Technology", category: "트렌드", depth: "deep",
    prompt: "게임 기술 기사다. 기술의 원리와 기존 기술과의 차이, 실제 게임에서의 활용, 성능·품질 영향, 장점과 한계를 설명하라. 개발자 관점과 일반 이용자 관점의 차이를 나눠라. 기술적으로 부정확한 단순화를 피하고, 확인되지 않은 성능 수치를 만들지 마라.",
  },
  review_buying_guide: {
    label: "Review & Buying Guide", category: "게임 리뷰", depth: "standard",
    prompt: "리뷰·구매 가이드다. 실제 플레이 여부와 테스트 환경·버전을 명시하라. play_memo가 없으면 플레이한 것처럼 쓰지 말고 유저 평가·공식 설명 근거로 써라. 장단점을 구체적 장면·시스템으로 설명하고 성능·최적화 정보와 적합·부적합한 이용자를 구분하라.",
  },
  rumor_verification: {
    label: "Rumor & Verification", category: "유출 검증", depth: "deep",
    prompt: "루머 검증이다. 최초 유포 출처와 원본 자료, 정보 제공자의 과거 적중 이력, 독립 교차 검증, 공식 입장, 현재 확인 가능한 사실과 미확인 사항을 분리하라. 전적이 없으면 미검증 출처로 명시하고, 근거가 부족하면 임의의 확률을 만들지 마라. 신뢰도 점수에는 평가 근거를 함께 공개하라.",
  },
  opinion_editorial: {
    label: "Opinion & Editorial", category: "트렌드", depth: "deep",
    prompt: "오피니언이다. 핵심 주장을 먼저 명시하고 근거를 제시한 뒤 반대 관점을 검토하라. 논리적 비약을 피하고 사실과 가치 판단을 구분하라. 결론에 도달하는 논리를 독자가 따라올 수 있게 써라.",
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

/* 100점 품질 평가 (TASK 04). 기존 35점 게이트 점수와 기계 검증
   결과를 입력으로 받아 항목별 점수를 만든다. 발행 차단은 기존
   게이트 outcome이 담당하고, 이 점수는 검수 우선순위와 재작성
   판단에 쓴다. */
export function qualityScore100({ factScore = 0, logicScore = 0, editingScore = 0, sources = [], claims = [], violations = [], critical = {} } = {}) {
  const supported = claims.filter((c) => c.verification_status === "supported").length;
  const claimRatio = claims.length ? supported / claims.length : 0;
  const factual = Math.round(Math.min(25, (factScore / 15) * 20 + claimRatio * 5));
  const reliabilities = sources.map((s) => Number(s.reliability_score ?? s.reliability)).filter((v) => Number.isFinite(v) && v > 0);
  const avgRel = reliabilities.length ? reliabilities.reduce((a, b) => a + b, 0) / reliabilities.length : 0;
  const relNorm = avgRel > 1 ? avgRel / 100 : avgRel;
  const source = Math.round(Math.min(20, (sources.length >= 2 ? 10 : sources.length === 1 ? 6 : 0) + relNorm * 10));
  const readerValue = Math.round(Math.min(20, (logicScore / 10) * 14 + (violations.length === 0 ? 6 : Math.max(0, 6 - violations.length))));
  const redundancyCount = (critical.redundancy_issues || []).length;
  const originality = Math.round(Math.max(0, Math.min(15, 12 - redundancyCount * 3 + (sources.length >= 2 ? 3 : 0))));
  const logic = Math.round(Math.max(0, Math.min(10, logicScore - (critical.logical_issues || []).length)));
  const style = Math.round(Math.max(0, Math.min(10, editingScore - (critical.style_issues || []).length)));
  const breakdown = {
    factual_accuracy: factual, source_reliability: source, reader_value: readerValue,
    originality, logic_structure: logic, style_editing: style,
  };
  const total = Object.values(breakdown).reduce((a, b) => a + b, 0);
  return {
    overall_score: total,
    breakdown,
    publication_recommendation: total >= 85 ? "publish_candidate" : total >= 70 ? "revise_and_recheck" : "rewrite_or_discard",
  };
}

export async function ensureEditorialColumns(db) {
  const alters = [
    "ALTER TABLE articles ADD COLUMN article_type TEXT",
    "ALTER TABLE articles ADD COLUMN editorial_state TEXT",
    "ALTER TABLE claims ADD COLUMN registry_status TEXT",
    "ALTER TABLE claims ADD COLUMN notes TEXT",
  ];
  for (const sql of alters) {
    try { await db.prepare(sql).run(); } catch { /* 이미 있으면 무시 */ }
  }
}
