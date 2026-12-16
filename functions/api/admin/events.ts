import { authorize, fail, isResponse, json, readJson, serverError } from "./_lib";
export async function onRequestPost(context: any) {
  const auth = await authorize(context, { minRole: "admin" }); if (isResponse(auth)) return auth;
  try {
    const body: any = await readJson(context.request);
    if (!Array.isArray(body?.events)) return fail(400, "events 배열이 필요합니다.");
    for (const e of body.events) if (!e?.name || !e?.at) return fail(400, "각 일정에 name과 at이 필요합니다.");
    const env = context.env; if (!env.GITHUB_TOKEN) return fail(503, "GitHub 연동이 설정되지 않았습니다.");
    const repo = env.GITHUB_REPO || "Jeonhyeonmin/metaspec-kr"; const branch = env.GITHUB_BRANCH || "main";
    const headers = { authorization: "Bearer " + env.GITHUB_TOKEN, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-editorial-admin" };
    const path = "src/data/events.json";
    const cur = await fetch(`https://api.github.com/repos/${repo}/contents/${path}?ref=${branch}`, { headers });
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const text = JSON.stringify(body.events, null, 2) + "\n";
    const bytes = new TextEncoder().encode(text); let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const res = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, { method: "PUT", headers, body: JSON.stringify({ message: "관리자: D-Day 일정 갱신", content: btoa(bin), branch, sha }) });
    if (!res.ok) return fail(502, "GitHub 반영 실패: " + res.status);
    return json({ ok: true, count: body.events.length });
  } catch (e) { return serverError(e); }
}
