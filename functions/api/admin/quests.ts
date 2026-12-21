// 관리자 퀘스트 등록·수정·종료. 협업 퀘스트는 협업처 이름·이미지·링크를
// 관리자가 직접 넣은 경우에만 협업으로 표시된다.
import { authorize, fail, isResponse, json, readJson } from "./_lib";
import { ensurePortalSchema } from "../portal/_lib";
import { QUEST_METRICS, ensureSeedQuests } from "../portal/_shop";

const text = (value: unknown, max: number) => String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
const httpsUrl = (value: unknown) => {
  const url = text(value, 500);
  return url === "" || url.startsWith("https://") ? url : null;
};

export async function onRequest(context: any): Promise<Response> {
  const auth = await authorize(context, { minRole: "admin" });
  if (isResponse(auth)) return auth;
  const env = context.env;
  if (!(await ensurePortalSchema(env))) return fail(503, "portal_unavailable", "커뮤니티 데이터를 불러오지 못했습니다.");
  await ensureSeedQuests(env);
  const request: Request = context.request;

  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT q.*, (SELECT COUNT(*) FROM quest_claims c WHERE c.quest_id = q.id) AS claims
       FROM quests q ORDER BY q.id DESC`,
    ).all().catch(() => null);
    if (!rows) return fail(503, "portal_unavailable", "퀘스트를 불러오지 못했습니다.");
    return json({ ok: true, metrics: QUEST_METRICS, quests: rows.results ?? [] });
  }
  if (request.method !== "POST") return fail(405, "method_not_allowed", "지원하지 않는 요청입니다.");
  const body = await readJson(request);
  if (!body) return fail(400, "bad_request", "요청을 확인하세요.");
  const action = text(body.action, 20);

  if (action === "close" || action === "open" || action === "draft") {
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return fail(400, "bad_request", "퀘스트를 확인하세요.");
    const status = action === "close" ? "closed" : action;
    await env.DB.prepare("UPDATE quests SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(status, id).run();
    return json({ ok: true });
  }

  if (action === "save") {
    const title = text(body.title, 80);
    const metric = text(body.metric, 40);
    const target = Number(body.target);
    const reward = Number(body.reward);
    const partnerImage = httpsUrl(body.partnerImage);
    const partnerUrl = httpsUrl(body.partnerUrl);
    if (!title) return fail(400, "bad_request", "퀘스트 제목을 입력하세요.");
    if (!(metric in QUEST_METRICS)) return fail(400, "bad_request", "조건 지표를 확인하세요.");
    if (!Number.isInteger(target) || target < 1 || target > 100000) return fail(400, "bad_request", "목표 수치를 확인하세요.");
    if (!Number.isInteger(reward) || reward < 0 || reward > 100000) return fail(400, "bad_request", "보상 스펙코인을 확인하세요.");
    if (partnerImage === null || partnerUrl === null) return fail(400, "bad_request", "협업 이미지와 링크는 https 주소만 넣을 수 있습니다.");
    const startsAt = text(body.startsAt, 40) || null;
    const endsAt = text(body.endsAt, 40) || null;
    if (startsAt && endsAt && endsAt < startsAt) return fail(400, "bad_request", "종료일이 시작일보다 빠릅니다.");
    const status = ["draft", "open", "closed"].includes(text(body.status, 10)) ? text(body.status, 10) : "open";
    const values = [
      title, text(body.description, 300), metric, target, reward, startsAt, endsAt,
      text(body.partnerName, 60), partnerImage, partnerUrl, status,
    ];
    const id = Number(body.id);
    if (Number.isInteger(id) && id > 0) {
      await env.DB.prepare(
        `UPDATE quests SET title = ?, description = ?, metric = ?, target = ?, reward = ?,
           starts_at = ?, ends_at = ?, partner_name = ?, partner_image = ?, partner_url = ?,
           status = ?, updated_at = datetime('now') WHERE id = ?`,
      ).bind(...values, id).run();
      return json({ ok: true, id });
    }
    const slug = `quest-${Date.now().toString(36)}`;
    const inserted = await env.DB.prepare(
      `INSERT INTO quests (slug, title, description, metric, target, reward, starts_at, ends_at,
         partner_name, partner_image, partner_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(slug, ...values).run().catch(() => null);
    if (!inserted) return fail(503, "portal_unavailable", "퀘스트를 저장하지 못했습니다.");
    return json({ ok: true, id: Number(inserted.meta?.last_row_id ?? 0) });
  }
  return fail(400, "bad_request", "요청을 확인하세요.");
}
