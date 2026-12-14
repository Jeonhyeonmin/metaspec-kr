/* AI Editorial Agents (stage 4): separated agents, versioned prompts, JSON schemas. */
export type AgentName = "research" | "planning" | "writing" | "fact_check" | "editing";
export interface AgentDefinition {
  name: AgentName; label: string; description: string; promptVersion: string; schemaVersion: string;
  systemPrompt: string; inputSchema: any; outputSchema: any; mockOutput: any;
}
const str = { type: "string" };
const strArr = { type: "array", items: { type: "string" } };
const obj = (properties: any, required: string[]) => ({ type: "object", properties, required });
const COMMON = "너는 MetaSpec 게임 웹진의 편집 에이전트다. 입력에 없는 사실을 지어내지 말고, 불확실한 내용은 unknowns나 issues에 명시하라. 루머는 확정 사실과 구분하라. 출력은 지정된 JSON 스키마만 따르고 설명 문장을 덧붙이지 마라.";

export const AGENTS: Record<AgentName, AgentDefinition> = {
  research: {
    name: "research", label: "Research", description: "후보 주제의 사실·출처·미확인 사항을 조사한다.", promptVersion: "research-v1", schemaVersion: "research-schema-v1",
    systemPrompt: COMMON + " 역할: Research. 후보와 제공된 출처에서 확인 가능한 사실만 추출하고, 출처별 신뢰도와 남은 의문을 정리하라.",
    inputSchema: obj({ topic: str, candidate: { type: "object" }, sources: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      summary: str, key_facts: strArr, unknowns: strArr, angles: strArr,
      sources: { type: "array", items: obj({ title: str, url: str, publisher: str, reliability: { type: "number" } }, ["title", "url"]) },
    }, ["summary", "key_facts", "sources", "unknowns", "angles"]),
    mockOutput: { summary: "모의 조사 결과입니다.", key_facts: ["확인된 사실 예시"], sources: [{ title: "예시 출처", url: "https://example.com", publisher: "Example", reliability: 0.8 }], unknowns: ["미확인 사항 예시"], angles: ["독자 관점의 각도 예시"] },
  },
  planning: {
    name: "planning", label: "Planning", description: "조사 결과를 기사 기획·구성안으로 바꾼다.", promptVersion: "planning-v1", schemaVersion: "planning-schema-v1",
    systemPrompt: COMMON + " 역할: Planning. 조사 결과를 바탕으로 제목 후보, 기사 각도, 목차, 분류와 태그를 기획하라. 과장된 제목을 피하라.",
    inputSchema: obj({ research: { type: "object" }, candidate: { type: "object" }, topic: str }, []),
    outputSchema: obj({
      title_candidates: strArr, angle: str, category: str, tags: strArr, target_reader: str, risks: strArr,
      outline: { type: "array", items: obj({ heading: str, points: strArr }, ["heading", "points"]) },
    }, ["title_candidates", "angle", "outline", "category", "tags", "target_reader", "risks"]),
    mockOutput: { title_candidates: ["예시 제목"], angle: "독자에게 미치는 영향 중심", outline: [{ heading: "배경", points: ["핵심 사실"] }], category: "뉴스", tags: ["게임"], target_reader: "게임 독자", risks: ["미확인 정보 주의"] },
  },
  writing: {
    name: "writing", label: "Writing", description: "기획과 조사를 바탕으로 기사 초안을 쓴다.", promptVersion: "writing-v1", schemaVersion: "writing-schema-v1",
    systemPrompt: COMMON + " 역할: Writing. 기획과 조사 범위 안에서만 Markdown 기사 초안을 작성하라. 출처가 필요한 주장은 본문에 출처를 언급하라.",
    inputSchema: obj({ research: { type: "object" }, plan: { type: "object" }, candidate: { type: "object" } }, []),
    outputSchema: obj({ title: str, subtitle: str, summary: str, body_markdown: str, category: str, tags: strArr }, ["title", "subtitle", "summary", "body_markdown", "category", "tags"]),
    mockOutput: { title: "예시 기사 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", body_markdown: "## 배경\n\n예시 본문입니다.", category: "뉴스", tags: ["게임"] },
  },
  fact_check: {
    name: "fact_check", label: "Fact-check", description: "기사 주장을 추출하고 근거와 대조한다.", promptVersion: "fact-check-v1", schemaVersion: "fact-check-schema-v1",
    systemPrompt: COMMON + " 역할: Fact-check. 기사에서 검증 가능한 주장을 추출하고, 제공된 근거만으로 supported, partially_true, disputed, false, unverified 중 하나로 판정하라. 근거가 없으면 unverified로 두라.",
    inputSchema: obj({ article: { type: "object" }, draft: { type: "object" }, sources: { type: "array", items: { type: "object" } } }, []),
    outputSchema: obj({
      verdict: { type: "string", enum: ["pass", "needs_revision", "hold"] }, issues: strArr,
      claims: { type: "array", items: obj({
        claim_text: str, claim_type: { type: "string", enum: ["fact", "statistic", "quote", "opinion", "prediction", "other"] },
        verification_status: { type: "string", enum: ["supported", "partially_true", "disputed", "false", "unverified"] },
        confidence: { type: "number" },
        evidence: { type: "array", items: obj({ url: str, excerpt: str, stance: { type: "string", enum: ["supports", "contradicts", "neutral", "context"] } }, ["url"]) },
      }, ["claim_text", "verification_status", "confidence", "evidence"]) },
    }, ["verdict", "claims", "issues"]),
    mockOutput: { verdict: "needs_revision", claims: [{ claim_text: "예시 주장", claim_type: "fact", verification_status: "unverified", confidence: 0.4, evidence: [] }], issues: ["근거 보강 필요"] },
  },
  editing: {
    name: "editing", label: "Editing", description: "초안을 다듬고 제목·요약·SEO를 정리한다.", promptVersion: "editing-v1", schemaVersion: "editing-schema-v1",
    systemPrompt: COMMON + " 역할: Editing. 사실 관계를 바꾸지 말고 문장, 구조, 제목과 요약을 다듬어라. 변경 사항은 changes에 기록하라.",
    inputSchema: obj({ article: { type: "object" }, draft: { type: "object" } }, []),
    outputSchema: obj({
      title: str, subtitle: str, summary: str, body_markdown: str, changes: strArr, readability_notes: strArr,
      seo: obj({ slug: str, tags: strArr }, ["slug", "tags"]),
    }, ["title", "subtitle", "summary", "body_markdown", "changes", "seo", "readability_notes"]),
    mockOutput: { title: "다듬은 예시 제목", subtitle: "예시 부제", summary: "예시 요약입니다.", body_markdown: "## 배경\n\n다듬은 예시 본문입니다.", changes: ["제목 정리"], seo: { slug: "example-article", tags: ["게임"] }, readability_notes: ["문단 길이 적절"] },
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
