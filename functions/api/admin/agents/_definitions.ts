/* AI Editorial Agents: 최소 프롬프트·최소 출력 스키마.
   시스템이 이미 아는 값(카테고리·기사 유형·스팀 실측·투표·위젯)은
   AI에게 다시 출력시키지 않는다. AI는 글과 핵심 수치만 낸다. */
import { SECTION_SCHEMA, SOURCE_SCHEMA } from "../_article-contract.js";
import { CHECKLIST_PROMPT, FACT_CHECK_CHECKLIST_PROMPT } from "../_checklist.js";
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
/* 최소 프롬프트(2026-12-25 사용자 지시, 2026-12-30 체크리스트):
   장문은 본문 3,000자 이상, 원문 150단어 미만 짧은 공지는
   단신 400~700자다. 핵심 주장만 검증하고 본문과 맞는
   이미지만 쓴다. */
/* 단순 프롬프트 고정(2026-12-26, docs/SIMPLE_EDITORIAL_SYSTEM.md).
   규칙을 여기에 다시 쌓지 않는다. 필수 규칙은 코드가 강제하고,
   프롬프트는 역할·분량·이미지·사실 네 가지만 말한다. */
const CORE = "너는 유명한 게임 웹진 기자다. 자연스러운 한국어로 쓰고 번역투와 상투구를 피하라. 입력 재료에 있는 사실만 쓰고 없는 수치·날짜·가격·인용·공식 발표·링크를 만들지 마라. 출력은 지정된 JSON 스키마만 반환하라.";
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
    name: "writing", label: "Writing", description: "보도를 재료로 우리 의견·해석을 담아 기사 초안을 쓴다.", promptVersion: "basic-v1", schemaVersion: "writing-schema-v4",
    systemPrompt: CORE + " 주어진 주제와 재료를 한 번에 읽고 웹진 기사를 써라. 입력의 _article_format이 brief면 단신 400~700자로, longform이면 본문 산문 3,000자 이상으로 처음부터 써라. 이미지는 image_candidates 중에서 각 섹션 맥락에 맞는 것만 골라 sections[].image에 넣어라. 맥락과 상관없는 이미지는 넣지 마라. 인용 매체를 밝히고 단독·독자 기사라고 쓰지 마라. 재료에 직접 집계 수치, 한국 가격, 공식 사양, 비교 가능한 지표가 있으면 판단 근거로 본문과 표에 쓰고, 없으면 만들지 마라. " + CHECKLIST_PROMPT,
    inputSchema: obj({ candidate: { type: "object" }, research: { type: "object" }, source_material: { type: "array", items: { type: "object" } }, image_candidates: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str, format: str, game_ko: str, game_en: str, developer: str, event_name: str, period_kst: str,
      sources: SOURCE_SCHEMA, tags: strArr, slug_en: str, data_features: DATA_FEATURES_SCHEMA,
      evidence_level: str, verification_status: str, credibility_score: num, leaker_name: str, claim_summary: str,
    }, ["title", "subtitle", "summary", "sections", "sources", "tags", "slug_en"]),
    mockOutput: { title: "예시 기사 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], tags: ["게임", "신작", "출시"], slug_en: "example-game-news", data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
  fact_check: {
    name: "fact_check", label: "Fact-check", description: "기사 핵심 주장을 근거와 대조한다.", promptVersion: "minimal-v2", schemaVersion: "fact-check-schema-v3",
    systemPrompt: CORE + " " + FACT_CHECK_CHECKLIST_PROMPT + " 검증은 핵심 주장만 엄격히 본다. 핵심 주장은 수치·날짜·가격·인용·공식 발표·고유명사뿐이다. 원문에 없는 보상·메커니즘·커뮤니티 반응·감상은 검증 대상이다. 원문에 있는 배경·맥락만 근거가 약하다는 이유로 지우라고 요구하지 마라. issues에는 치명적 사실 오류와 출처 없는 핵심 주장만 적어라. claims도 핵심 주장만 뽑아라. 장문 분량을 줄이라고 지적하지 말고, 단신이 700자를 넘으면 줄이라고 지적하라.",
    inputSchema: obj({ draft: { type: "object" }, source_material: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      verdict: { type: "string", enum: ["pass", "needs_revision", "hold"] }, issues: strArr,
      claims: { type: "array", minItems: 1, items: obj({
        claim_text: str,
        verification_status: { type: "string", enum: ["supported", "partially_true", "disputed", "false", "unverified"] },
        evidence: { type: "array", minItems: 1, items: obj({ url: str }, ["url"]) },
      }, ["claim_text", "verification_status", "evidence"]) },
    }, ["verdict", "claims", "issues"]),
    mockOutput: { verdict: "needs_revision", claims: [1, 2, 3].map((n) => ({ claim_text: "예시 주장 " + n, verification_status: "unverified", evidence: [{ url: "https://example.com/source-" + n }] })), issues: ["근거 보강 필요"] },
  },
  editing: {
    name: "editing", label: "Critical Editor", description: "지시된 것만 고쳐 기사 전체를 반환한다.", promptVersion: "minimal-v2", schemaVersion: "editing-schema-v5",
    systemPrompt: CORE + " 지시된 것만 고쳐라. 단신(brief)은 400~700자를 유지하고 장문(longform)은 3,000자 아래로 줄이지 마라. " + CHECKLIST_PROMPT,
    inputSchema: obj({ draft: { type: "object" }, required_changes: strArr, source_material: { type: "array", items: { type: "object" } }, image_candidates: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, sections: SECTION_SCHEMA, reader_question: str,
      sources: SOURCE_SCHEMA, tags: strArr, slug_en: str, changes: strArr, data_features: DATA_FEATURES_SCHEMA,
    }, ["title", "subtitle", "summary", "sections", "sources", "tags", "slug_en", "changes"]),
    mockOutput: { title: "다듬은 예시 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", sections: [{ heading: "핵심 사실", paragraphs: ["다듬은 예시 본문이다."] }], reader_question: "출시일에 바로 구매하겠는가?", sources: [{ name: "예시 출처", url: "https://example.com/source" }], tags: ["게임", "신작", "출시"], slug_en: "example-article", changes: ["제목 정리"], data_features: { metrics: [{ label: "판매량", value: "500만 장 이상" }], poll: { question: "출시일에 바로 구매하겠는가?", options: ["그렇다", "아니다"] } } },
  },
};

export const AGENT_ORDER: AgentName[] = ["writing", "fact_check"];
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
