import { authorize, fail, isResponse, json, readJson, serverError } from "../_lib";
import { AGENTS, AGENT_ORDER, isAgentName } from "./_definitions";
import { runAgent } from "./_runner";

function publicAgent(name: string) {
  const def = AGENTS[name as keyof typeof AGENTS];
  return { name: def.name, label: def.label, description: def.description, promptVersion: def.promptVersion, schemaVersion: def.schemaVersion, inputSchema: def.inputSchema, outputSchema: def.outputSchema };
}

export async function onRequestGet(context: any) {
  try {
    const session = await authorize(context);
    if (isResponse(session)) return session;
    let runs: any[] = [];
    let promptVersions: any[] = [];
    if (context.env.EDITORIAL_DB) {
      const rows = await context.env.EDITORIAL_DB.prepare("SELECT id, agent_name, run_type, status, model, prompt_version, error_message, started_at, finished_at FROM agent_runs ORDER BY id DESC LIMIT 30").all();
      runs = rows.results || [];
      try {
        const versions = await context.env.EDITORIAL_DB.prepare("SELECT agent_name, prompt_version, schema_version, prompt_hash, created_at FROM agent_prompt_versions ORDER BY agent_name, id").all();
        promptVersions = versions.results || [];
      } catch (e) { promptVersions = []; }
    }
    return json({ ok: true, order: AGENT_ORDER, agents: AGENT_ORDER.map(publicAgent), runs, promptVersions, aiConfigured: Boolean(context.env.GEMINI_API_KEY), editorialDbBound: Boolean(context.env.EDITORIAL_DB) });
  } catch (error) { return serverError(error); }
}

export async function onRequestPost(context: any) {
  try {
    const session = await authorize(context, { minRole: "editor" });
    if (isResponse(session)) return session;
    const body = await readJson(context.request);
    const opts = { candidateId: Number(body?.candidateId) || undefined, articleId: Number(body?.articleId) || undefined, input: body?.input || {}, dryRun: Boolean(body?.dryRun), mock: Boolean(body?.mock), actor: session.sub };
    if (body?.action === "pipeline") {
      const steps: any[] = [];
      const research = await runAgent(context.env, "research", opts); steps.push(research);
      const planning = await runAgent(context.env, "planning", { ...opts, input: { ...opts.input, research: research.output } }); steps.push(planning);
      const writing = await runAgent(context.env, "writing", { ...opts, input: { ...opts.input, research: research.output, plan: planning.output } }); steps.push(writing);
      const articleId = Number((writing.effects as any)?.articleCreated || opts.articleId) || undefined;
      const factCheck = await runAgent(context.env, "fact_check", { ...opts, articleId, input: { ...opts.input, draft: writing.output, research: research.output } }); steps.push(factCheck);
      const editing = await runAgent(context.env, "editing", { ...opts, articleId, input: { ...opts.input, draft: writing.output } }); steps.push(editing);
      return json({ ok: true, pipeline: AGENT_ORDER, articleId: articleId || null, steps });
    }
    const agent = String(body?.agent || "");
    if (!isAgentName(agent)) return fail(400, "invalid_agent", "agent는 research, planning, writing, fact_check, editing 중 하나여야 합니다.");
    const result = await runAgent(context.env, agent, opts);
    return json({ ok: true, result });
  } catch (error: any) {
    if (error?.status === 503) return fail(503, error.code || "ai_not_configured", error.message);
    return serverError(error);
  }
}
