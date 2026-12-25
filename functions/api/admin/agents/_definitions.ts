/* AI Editorial Agents (stage 4): separated agents, versioned prompts, JSON schemas.
   TASK 02·03·04: 기사 유형 7종·Claim Registry·Critical Editor 계약은
   _editorial-contract.js에 있고, 유형별 작성 모듈은 runner가 작성 단계
   시스템 프롬프트에 주입한다. 문서 원본은 docs/prompts/writing/*.md다. */
import { ARTICLE_TYPES } from "./_editorial-contract.js";
import { SECTION_SCHEMA, SOURCE_SCHEMA } from "../_article-contract.js";
export type AgentName = "research" | "planning" | "writing" | "fact_check" | "editing";
export interface AgentDefinition {
  name: AgentName; label: string; description: string; promptVersion: string; schemaVersion: string;
  systemPrompt: string; inputSchema: any; outputSchema: any; mockOutput: any;
}
const str = { type: "string" };
const strArr = { type: "array", items: { type: "string" } };
const obj = (properties: any, required: string[]) => ({ type: "object", properties, required });
const num = { type: "number" };
const objArr = (properties: any) => ({ type: "array", items: { type: "object", properties } });
/* 게시물 데이터 기능(frontmatter 위젯). 스키마에 없으면 AI가 채워도
   버려지므로 작성·편집 출력에 통로를 둔다. 값은 재료·steam_data에
   있는 것만 쓰고, 문맥에 맞는 기능만 골라 채운다. */
const DATA_FEATURES_SCHEMA = obj({
  game: str, engine: str, developer: str, publisher: str,
  metrics: objArr({ label: str, value: str, source: str, asOf: str }),
  appId: num, steamAppId: num, priceKrw: num, avgPlaytimeHours: num,
  criticScore: num, steamPositiveRate: num, releaseDate: str,
  koreanSupport: str, drm: str, steamDeck: str, gamepad: str,
  patchHistory: objArr({ version: str, date: str, summary: str, positiveRate: num }),
  patchDelta: objArr({ label: str, date: str, avgFps: num, positiveRate: num, note: str }),
  sentimentSplit: objArr({ bucket: str, positiveRate: num, focus: str }),
  completionFunnel: objArr({ stage: str, rate: num, note: str }),
  claimAudits: objArr({ claim: str, promisedAt: str, verdict: str, evidence: str, verifiedAt: str }),
  priceHistory: obj({ regularPrice: num, currentPrice: num, lowestPrice: num, currency: str }, []),
  steamReviewRadar: obj({ overallPositive: num, recentPositive: num, negativeUnder2h: num, negativeOver50h: num, totalReviews: num }, []),
  pcPortScorecard: obj({ shaderStutter: str, upscaling: str, displaySupport: str, stability: str }, []),
  fpsCheatSheet: obj({ recommendedPreset: str, options: objArr({ setting: str, change: str, gainPercent: num }) }, []),
  subscriptionInfo: obj({ services: strArr, monthlyPriceKrw: num, buyPriceKrw: num }, []),
  ownershipSpec: obj({ drm: str, alwaysOnline: str, antiCheat: str, familyShareAndLoc: str, warnings: strArr }, []),
  specMetrics: obj({ approvalRate: str, optimizationTier: str, playtimeValue: str, targetPlayer: str }, []),
  poll: obj({ question: str, options: strArr }, []),
  reactions: strArr, matchTags: strArr,
}, []);
/* 최소 프롬프트(2026-12-25 사용자 지시): 방해되는 규칙 전문 주입을
   전부 제거했다. 기준은 본문 3,000~5,000자, 핵심 주장만 검증,
   본문과 맞는 이미지, 그래프는 실제 수치만이다. */
const CORE = "너는 메타스펙 게임 웹진 기자다. 입력 재료에 있는 사실만 쓰고 없는 수치·날짜·인용·링크를 만들지 마라. 자연스러운 한국어로 쓰고 번역투와 상투구를 피하라. 출력은 지정된 JSON 스키마만 반환하라.";
export const AGENTS: Record<AgentName, AgentDefinition> = {
  research: {
    name: "research", label: "Research", description: "후보 주제의 사실·출처·미확인 사항을 조사한다.", promptVersion: "minimal-v1", schemaVersion: "research-schema-v4",
    systemPrompt: CORE + " 재료에서 확인 가능한 사실을 뽑아라. 사실마다 source_url은 재료 url을 그대로 복사하라. 커뮤니티 글은 사실이 아니라 반응으로 분리하라.",
    inputSchema: obj({ topic: str, candidate: { type: "object" }, sources: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      summary: str, key_facts: strArr, unknowns: strArr, angles: strArr,
      sources: { type: "array", items: obj({ title: str, url: str, publisher: str, reliability: { type: "number" } }, ["title", "url"]) },
      source_registry: { type: "array", items: obj({ url: str, publisher: str, source_kind: { type: "string", enum: ["official", "primary", "specialist_media", "anonymous", "community", "unknown"] }, published_at: str, is_original: { type: "boolean" } }, ["url", "source_kind"]) },
      event_timeline: { type: "array", items: obj({ date: str, event: str, kind: { type: "string", enum: ["occurred", "announced", "reported", "updated"] } }, ["event", "kind"]) },
      unverified_claims: strArr,
      verified_facts: { type: "array", items: obj({ fact: str, source_url: str }, ["fact", "source_url"]) },
      direct_quotes: { type: "array", items: obj({ quote: str, speaker: str, source_url: str }, ["quote", "source_url"]) },
      statistics: { type: "array", items: obj({ label: str, value: str, source_url: str }, ["label", "value", "source_url"]) },
      contextual_information: strArr,
      contradictions: strArr, community_reactions: strArr,
    }, ["summary", "key_facts", "sources", "unknowns", "angles", "source_registry", "event_timeline", "unverified_claims", "verified_facts", "direct_quotes", "statistics", "contextual_information", "contradictions", "community_reactions"]),
    mockOutput: { summary: "모의 조사 결과입니다.", key_facts: ["확인된 사실 예시"], sources: [{ title: "예시 출처", url: "https://example.com", publisher: "Example", reliability: 0.8 }], unknowns: ["미확인 사항 예시"], angles: ["독자 관점의 각도 예시"], source_registry: [{ url: "https://example.com", publisher: "Example", source_kind: "specialist_media", published_at: "2026-12-17", is_original: true }], event_timeline: [{ date: "2026-12-17", event: "예시 사건", kind: "announced" }], unverified_claims: ["미확인 주장 예시"], verified_facts: [{ fact: "확인된 사실 예시", source_url: "https://example.com" }], direct_quotes: [], statistics: [], contextual_information: ["배경 예시"], contradictions: [], community_reactions: ["커뮤니티 반응 예시"] },
  },
  planning: {
    name: "planning", label: "Planning", description: "조사 결과를 기사 기획·구성안으로 바꾼다.", promptVersion: "minimal-v1", schemaVersion: "planning-schema-v2",
    systemPrompt: CORE + " 제목 후보와 목차만 간단히 정하라.",
    inputSchema: obj({ research: { type: "object" }, candidate: { type: "object" }, topic: str }, []),
    outputSchema: obj({
      title_candidates: strArr, angle: str, category: str, tags: strArr, target_reader: str, risks: strArr,
      article_type: { type: "string", enum: Object.keys(ARTICLE_TYPES) }, core_question: str, thesis: str, analysis_plan: strArr, reader_value: str, editorial_value_score: { type: "number" }, hold_recommendation: { type: "boolean" },
      outline: { type: "array", items: obj({ heading: str, points: strArr }, ["heading", "points"]) },
    }, ["title_candidates", "angle", "outline", "category", "tags", "target_reader", "risks", "article_type", "reader_value", "editorial_value_score", "hold_recommendation"]),
    mockOutput: { title_candidates: ["예시 제목"], core_question: "이 발표가 독자 판단을 어떻게 바꾸는가?", thesis: "일정과 플랫폼이 확정돼 구매 판단이 가능해졌다", analysis_plan: ["공식 발표와 과거 사례 비교", "가격 대비 가치 계산"], angle: "독자에게 미치는 영향 중심", outline: [{ heading: "핵심 사실", points: ["핵심 사실"] }], category: "게임 소식", tags: ["게임", "신작", "출시"], target_reader: "게임 독자", risks: ["미확인 정보 주의"], article_type: "breaking_news", reader_value: "출시 일정과 플랫폼을 한 번에 확인한다", editorial_value_score: 70, hold_recommendation: false },
  },
  writing: {
    name: "writing", label: "Writing", description: "기획과 조사를 바탕으로 기사 초안을 쓴다.", promptVersion: "minimal-v1", schemaVersion: "writing-schema-v3",
    systemPrompt: CORE + " 재료로 기사를 써라. 본문 산문은 공백 포함 3,000~5,000자, 목표 3,800자다. 재료의 구체 사실을 빠짐없이 풀어 쓰고 요약으로 뭉개지 마라. 이미지는 image_candidates 중 본문과 직접 맞는 것을 적극적으로 골라 최대 6장까지 넣어라. 맞는 후보가 여럿인데 대표 썸네일 한 장으로 끝내지 마라. 플레이 메모가 없으면 1인칭 체험을 쓰지 마라. steam_data가 있으면 appId·steamPositiveRate·priceKrw를 data_features에 그대로 넣어라.",
    inputSchema: obj({ research: { type: "object" }, plan: { type: "object" }, candidate: { type: "object" }, play_memo: str, image_candidates: { type: "array", items: { type: "object" } }, source_urls: strArr }, []),
    outputSchema: obj({ title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str, sources: SOURCE_SCHEMA, article_type: { type: "string", enum: Object.keys(ARTICLE_TYPES) }, category: { type: "string", enum: ["게임 소식", "게임 리뷰", "트렌드", "유출 검증"] }, tags: strArr, slug_en: str, evidence_level: str, verification_status: str, credibility_score: { type: "number" }, leaker_name: str, claim_summary: str, data_features: DATA_FEATURES_SCHEMA }, ["title", "subtitle", "summary", "sections", "reader_question", "sources", "article_type", "category", "tags", "slug_en", "data_features"]),
    mockOutput: { title: "예시 기사 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], article_type: "breaking_news", category: "게임 소식", tags: ["게임", "신작", "출시"], slug_en: "example-game-news", data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }, { label: "스팀 긍정률", value: "90%" }, { label: "스팀 리뷰 수", value: "15,000건" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
  fact_check: {
    name: "fact_check", label: "Fact-check", description: "기사 주장을 추출하고 근거와 대조한다.", promptVersion: "minimal-v1", schemaVersion: "fact-check-schema-v2",
    systemPrompt: CORE + " 핵심 주장(수치·날짜·가격·인용·공식 발표·고유명사)만 검증하라. 배경·맥락·해석은 검증 대상이 아니며 지우라고 요구하지 마라. 치명적 오류와 출처 없는 핵심 주장만 issues에 적어라.",
    inputSchema: obj({ article: { type: "object" }, draft: { type: "object" }, sources: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      verdict: { type: "string", enum: ["pass", "needs_revision", "hold"] }, issues: strArr,
      claims: { type: "array", minItems: 3, items: obj({
        claim_text: str, claim_type: { type: "string", enum: ["fact", "statistic", "quote", "opinion", "prediction", "other"] },
        verification_status: { type: "string", enum: ["supported", "partially_true", "disputed", "false", "unverified"] },
        registry_status: { type: "string", enum: ["VERIFIED", "PARTIALLY_VERIFIED", "REPORTED", "DISPUTED", "UNVERIFIED", "FALSE"] },
        confidence: { type: "number" }, notes: str,
        evidence: { type: "array", minItems: 1, items: obj({ url: str, excerpt: str, stance: { type: "string", enum: ["supports", "contradicts", "neutral", "context"] } }, ["url"]) },
      }, ["claim_text", "verification_status", "registry_status", "confidence", "evidence"]) },
    }, ["verdict", "claims", "issues"]),
    mockOutput: { verdict: "needs_revision", claims: [1, 2, 3].map((n) => ({ claim_text: "예시 주장 " + n, claim_type: "fact", verification_status: "unverified", registry_status: "UNVERIFIED", confidence: 0.4, notes: "근거 보강 필요", evidence: [{ url: "https://example.com/source-" + n, excerpt: "예시 근거", stance: "context" }] })), issues: ["근거 보강 필요"] },
  },
  editing: {
    name: "editing", label: "Critical Editor", description: "초안을 비판적으로 검수하고 구조화된 편집 결과를 반환한다.", promptVersion: "minimal-v1", schemaVersion: "editing-schema-v4",
    systemPrompt: CORE + " 지시된 것만 고쳐라. 본문을 3,000자 아래로 줄이지 마라. 짧으면 재료의 사실로 새 문단을 써서 3,500자 안팎으로 채워라. 배경·맥락 문장은 지우지 마라.",
    inputSchema: obj({ article: { type: "object" }, draft: { type: "object" }, play_memo: str, image_candidates: { type: "array", items: { type: "object" } }, source_urls: strArr, required_changes: strArr, _gate_blockers: { type: "array", items: { type: "object" } }, _revise_instruction: str }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str, sources: SOURCE_SCHEMA, changes: strArr, readability_notes: strArr,
      overall_score: { type: "number" }, score_breakdown: obj({ factual_accuracy: num, information_depth: num, logic_structure: num, natural_style: num, readability: num, context_interpretation: num, seo_quality: num }, []), factual_issues: strArr, source_issues: strArr, logical_issues: strArr,
      redundancy_issues: strArr, style_issues: strArr, required_changes: strArr,
      publication_recommendation: { type: "string", enum: ["publish_candidate", "revise_and_recheck", "rewrite_or_discard", "hold"] },
      seo: obj({ slug: str, tags: strArr }, ["slug", "tags"]),
      data_features: DATA_FEATURES_SCHEMA,
    }, ["title", "subtitle", "summary", "sections", "reader_question", "sources", "changes", "seo", "readability_notes", "overall_score", "factual_issues", "source_issues", "logical_issues", "redundancy_issues", "style_issues", "required_changes", "publication_recommendation", "data_features"]),
    mockOutput: { title: "다듬은 예시 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["다듬은 예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], changes: ["제목 정리"], seo: { slug: "example-article", tags: ["게임", "신작", "출시"] }, readability_notes: ["문단 길이 적절"], overall_score: 72, score_breakdown: { factual_accuracy: 20, information_depth: 14, logic_structure: 11, natural_style: 11, readability: 7, context_interpretation: 6, seo_quality: 3 }, factual_issues: [], source_issues: [], logical_issues: [], redundancy_issues: [], style_issues: [], required_changes: ["근거 보강"], publication_recommendation: "revise_and_recheck", data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }, { label: "스팀 긍정률", value: "90%" }, { label: "스팀 리뷰 수", value: "15,000건" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
};

export const AGENT_ORDER: AgentName[] = ["research", "planning", "writing", "fact_check", "editing"];
export function isAgentName(value: string): value is AgentName { return value in AGENTS; }

export function validateAgainstSchema(value: any, schema: any, path = "$"): string[] {
  const errors: string[] = [];
  if (!schema || typeof schema !== "object") return errors;
  if (schema.enum && !schema.enum.includes(value)) errors.push(path + " must be one of " + schema.enum.join(","));
  const type = schema.type;
  if (type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [path + " must be object"];
    for (const key of schema.required || []) if (!(key in value)) errors.push(path + "." + key + " is required");
    for (const key of Object.keys(schema.properties || {})) if (key in value) errors.push(...validateAgainstSchema(value[key], schema.properties[key], path + "." + key));
  } else if (type === "array") {
    if (!Array.isArray(value)) return [path + " must be array"];
    if (schema.minItems && value.length < schema.minItems) errors.push(path + " must contain at least " + schema.minItems + " items");
    value.forEach((item, i) => errors.push(...validateAgainstSchema(item, schema.items, path + "[" + i + "]")));
  } else if (type === "string") {
    if (typeof value !== "string") errors.push(path + " must be string");
  } else if (type === "number" || type === "integer") {
    if (typeof value !== "number" || Number.isNaN(value)) errors.push(path + " must be number");
  } else if (type === "boolean") {
    if (typeof value !== "boolean") errors.push(path + " must be boolean");
  }
  return errors;
}

// fpsCheatSheet, maintenanceEnd, aiDisclosure, pcPortScorecard, criticScore, releaseDate, patchHistory, patchDelta, sentimentSplit, priceHistory, completionFunnel, rumorSource, rumorSourceUrl, developer, publisher, subscriptionInfo, ownershipSpec, reviewBombNote, claimAudits, correctionLog, fps-benchmark 차트 규칙은 docs/WRITING_PROMPT.md를 따른다. 확인되지 않은 수치는 임의로 생성하지 않는다.
// 데이터 기능은 작성·편집 출력 data_features로 받아 articles.metadata_json에 저장하고 발행 frontmatter로 내보낸다(_data-features.js). 확인되지 않은 값은 추측하지 말고 생략한다.
