import { authorize, fail, isResponse, json, readJson, serverError } from "../_lib";
import { AGENTS, isAgentName } from "./_definitions";
import { runAgent } from "./_runner";

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    const agent = String(context.params?.agent || "");
    if (!isAgentName(agent)) return fail(404, "agent_not_found", "에이전트를 찾을 수 없습니다.");
    const def = AGENTS[agent];
    return json({ ok: true, agent: { name: def.name, label: def.label, description: def.description, promptVersion: def.promptVersion, schemaVersion: def.schemaVersion, inputSchema: def.inputSchema, outputSchema: def.outputSchema, mockOutput: def.mockOutput } });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const agent = String(context.params?.agent || "");
    if (!isAgentName(agent)) return fail(404, "agent_not_found", "에이전트를 찾을 수 없습니다.");
    const body = await readJson(context.request);
    const result = await runAgent(context.env, agent, { candidateId: Number(body?.candidateId) || undefined, articleId: Number(body?.articleId) || undefined, input: body?.input || {}, dryRun: Boolean(body?.dryRun), mock: Boolean(body?.mock), actor: session.sub });
    return json({ ok: true, result });
  } catch (error: any) {
    if (error?.status === 503) return fail(503, error.code || "ai_not_configured", error.message);
    return serverError(error);
  }
}
