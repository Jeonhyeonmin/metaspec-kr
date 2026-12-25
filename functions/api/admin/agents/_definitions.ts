/* AI Editorial Agents: 최소 프롬프트·최소 출력 스키마.
   시스템이 이미 아는 값(카테고리·기사 유형·스팀 실측·투표·위젯)은
   AI에게 다시 출력시키지 않는다. AI는 글과 핵심 수치만 낸다. */
import { SECTION_SCHEMA, SOURCE_SCHEMA } from "../_article-contract.js";
export type AgentName = "research" | "writing" | "fact_check" | "editing";
export interface AgentDefinition {
  name: AgentName; label: string; description: string; promptVersion: string; schemaVersion: string;
  systemPrompt: string; inputSchema: any; outputSchema: any; mockOutput: any;
}
const str = { type: "string" };
const strArr = { type: "array", items: { type: "string" } };
const obj = (properties: any, required: string[]) => ({ type: "object", properties, required });
const num = { type: "number" };
/* 데이터 위젯은 시스템이 재료·본문에서 결정적으로 만든다.
   AI 출력은 판단 지표와 투표만 받는다. */
const DATA_FEATURES_SCHEMA = obj({
  metrics: { type: "array", items: obj({ label: str, value: str }, ["label", "value"]) },
  poll: obj({ question: str, options: strArr }, []),
}, []);
/* 최소 프롬프트(2026-12-25 사용자 지시): 기준은 본문 3,000자 이상(상한 없음),
   핵심 주장만 검증, 본문과 맞는 이미지, 그래프는 실제 수치만이다. */
const CORE = "너는 메타스펙 게임 웹진 기자다. 입력 재료에 있는 사실만 쓰고 없는 수치·날짜·인용·링크를 만들지 마라. 자연스러운 한국어로 쓰고 번역투와 상투구를 피하라. 출력은 지정된 JSON 스키마만 반환하라.";
export const AGENTS: Record<AgentName, AgentDefinition> = {
  research: {
    name: "research", label: "Research", description: "후보 주제의 사실·출처·미확인 사항을 조사한다.", promptVersion: "minimal-v2", schemaVersion: "research-schema-v5",
    systemPrompt: CORE + " 재료에서 확인 가능한 사실을 뽑아라. 사실마다 source_url은 재료 url을 그대로 복사하라. 커뮤니티 글은 사실이 아니라 반응으로 분리하라.",
    inputSchema: obj({ candidate: { type: "object" }, source_material: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      summary: str,
      verified_facts: { type: "array", items: obj({ fact: str, source_url: str }, ["fact", "source_url"]) },
      direct_quotes: { type: "array", items: obj({ quote: str, speaker: str, source_url: str }, ["quote", "source_url"]) },
      statistics: { type: "array", items: obj({ label: str, value: str, source_url: str }, ["label", "value", "source_url"]) },
      contextual_information: strArr,
      community_reactions: strArr,
      unknowns: strArr,
    }, ["summary", "verified_facts", "direct_quotes", "statistics", "contextual_information", "community_reactions", "unknowns"]),
    mockOutput: { summary: "모의 조사 결과입니다.", verified_facts: [{ fact: "확인된 사실 예시", source_url: "https://example.com" }], direct_quotes: [], statistics: [], contextual_information: ["배경 예시"], community_reactions: ["커뮤니티 반응 예시"], unknowns: ["미확인 사항 예시"] },
  },
  writing: {
    name: "writing", label: "Writing", description: "조사 재료를 바탕으로 기사 초안을 쓴다.", promptVersion: "minimal-v3", schemaVersion: "writing-schema-v4",
    systemPrompt: CORE + " 재료로 기사를 써라. 본문 산문은 공백 포함 3,000자 이상(상한 없음), 목표 3,800자다. 처음부터 분량을 채워라: 소제목 섹션 5개를 만들고 섹션마다 문단 2개 이상, 섹션당 산문 650~800자를 써라. 반환 전에 paragraphs 글자수를 합산해 3,400자 미만이면 재료의 사실로 문단을 더 써서 채운 뒤 반환하라. 1,000자 안팎 요약본은 실패다. 재료의 구체 사실을 빠짐없이 풀어 쓰고 요약으로 뭉개지 마라. 검증된 재료가 부족하면 보류하지 말고 커뮤니티 반응·배경·맥락 재료로 본문을 채워라. 커뮤니티 내용은 반응으로 구분해 쓰고, 핵심 주장(수치·날짜·가격·인용·공식 발표)만 출처 있는 것만 써라. summary는 술어로 끝나는 완결 문장 2개, 110~130자로 써라." + " 이미지는 image_candidates 중 본문과 직접 맞는 것을 적극적으로 골라 최대 6장까지 넣어라. 맞는 후보가 여럿인데 대표 썸네일 한 장으로 끝내지 마라. 플레이 메모가 없으면 1인칭 체험을 쓰지 마라. steam_data 수치는 문맥에 맞을 때만 본문에 쓰고 data_features metrics는 기사 판단에 직접 쓰이는 것만 최대 3개까지 넣어라. 날짜·편수·배경 수치를 지표로 도배하지 말고, 표·투표도 필요할 때만 넣어라.",
    inputSchema: obj({ candidate: { type: "object" }, research: { type: "object" }, source_material: { type: "array", items: { type: "object" } }, image_candidates: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str,
      sources: SOURCE_SCHEMA, tags: strArr, slug_en: str, data_features: DATA_FEATURES_SCHEMA,
      evidence_level: str, verification_status: str, credibility_score: num, leaker_name: str, claim_summary: str,
    }, ["title", "subtitle", "summary", "sections", "reader_question", "sources", "tags", "slug_en", "data_features"]),
    mockOutput: { title: "예시 기사 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], tags: ["게임", "신작", "출시"], slug_en: "example-game-news", data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
  fact_check: {
    name: "fact_check", label: "Fact-check", description: "기사 핵심 주장을 근거와 대조한다.", promptVersion: "minimal-v2", schemaVersion: "fact-check-schema-v3",
    systemPrompt: CORE + " 검증은 핵심 주장만 엄격히 본다. 핵심 주장은 수치·날짜·가격·인용·공식 발표·고유명사뿐이다. 배경·맥락·해석·전망·커뮤니티 반응은 검증 대상이 아니며, 근거가 약하다는 이유로 지우거나 줄이라고 요구하지 마라. 커뮤니티 반응은 반응으로 구분해 쓰면 그 자체로 문제 삼지 마라. issues에는 치명적 사실 오류와 출처 없는 핵심 주장만 적어라. claims도 핵심 주장만 뽑아라. 본문 분량을 줄이는 방향의 지적은 하지 마라.",
    inputSchema: obj({ draft: { type: "object" }, source_material: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      verdict: { type: "string", enum: ["pass", "needs_revision", "hold"] }, issues: strArr,
      claims: { type: "array", minItems: 3, items: obj({
        claim_text: str,
        verification_status: { type: "string", enum: ["supported", "partially_true", "disputed", "false", "unverified"] },
        evidence: { type: "array", minItems: 1, items: obj({ url: str }, ["url"]) },
      }, ["claim_text", "verification_status", "evidence"]) },
    }, ["verdict", "claims", "issues"]),
    mockOutput: { verdict: "needs_revision", claims: [1, 2, 3].map((n) => ({ claim_text: "예시 주장 " + n, verification_status: "unverified", evidence: [{ url: "https://example.com/source-" + n }] })), issues: ["근거 보강 필요"] },
  },
  editing: {
    name: "editing", label: "Critical Editor", description: "지시된 것만 고쳐 기사 전체를 반환한다.", promptVersion: "minimal-v2", schemaVersion: "editing-schema-v5",
    systemPrompt: CORE + " 지시된 것만 고쳐라. 본문을 3,000자 아래로 줄이지 마라. 짧으면 재료의 사실로 새 문단을 써서 3,500자 안팎으로 채워라. 배경·맥락 문장은 지우지 마라. summary는 술어로 끝나는 완결 문장 2개, 110~130자로 써라.",
    inputSchema: obj({ draft: { type: "object" }, required_changes: strArr, source_material: { type: "array", items: { type: "object" } }, image_candidates: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str,
      sources: SOURCE_SCHEMA, tags: strArr, slug_en: str, changes: strArr, data_features: DATA_FEATURES_SCHEMA,
    }, ["title", "subtitle", "summary", "sections", "reader_question", "sources", "tags", "slug_en", "changes", "data_features"]),
    mockOutput: { title: "다듬은 예시 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["다듬은 예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], tags: ["게임", "신작", "출시"], slug_en: "example-article", changes: ["제목 정리"], data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
};

export const AGENT_ORDER: AgentName[] = ["research", "writing", "fact_check"];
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
