// Phase 3(AI 생성)·Phase 6(외부 연동). 자격증명이 없으면 성공으로 위장하지 않는다.
// @ts-ignore 순수 JS 코어
import { buildContent, validateContent } from './_sns-core.js';
export type SnsEnv = {
  GEMINI_API_KEY?: string; GEMINI_MODEL?: string;
  X_USER_ACCESS_TOKEN?: string;
  INSTAGRAM_USER_ID?: string; INSTAGRAM_ACCESS_TOKEN?: string;
  // 이미 등록된 이름도 인정한다 (값 재등록 방지)
  INSTAGRAM_BUSINESS_ACCOUNT_ID?: string; META_PAGE_ACCESS_TOKEN?: string;
};
export type ArticleInput = { slug: string; title: string; description?: string; url: string; imageUrl?: string; tags?: string[]; note?: string };
export async function generateContent(env: SnsEnv, platform: string, a: ArticleInput): Promise<string> {
  const fallback = buildContent(platform, a);
  if (!env.GEMINI_API_KEY) return fallback;
  try {
    const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
    const prompt = `게임 웹진 MetaSpec 기사 홍보 문안을 한국어로 작성하라. 플랫폼=${platform}. 과장·허위 금지. 기사 URL을 반드시 포함. 해시태그 최대 ${platform === 'x' ? 3 : 8}개. ${platform === 'x' ? '280자 이내.' : '2200자 이내.'} 제목:${a.title} 설명:${a.description ?? ''} URL:${a.url}${a.note ? ` 운영자 참고 의견(사실로 지어내지 말고 방향만 반영):${a.note}` : ''}`;
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
    if (!r.ok) return fallback;
    const j: any = await r.json();
    const text = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('').trim();
    return text && validateContent(platform, text, a.url).ok ? text : fallback;
  } catch { return fallback; }
}
async function readJson(r: Response): Promise<any> { try { return await r.json(); } catch { return {}; } }
export async function publishExternal(env: SnsEnv, job: any): Promise<{ externalId: string; externalUrl: string | null }> {
  if (job.platform === 'x') {
    if (!env.X_USER_ACCESS_TOKEN) throw Object.assign(new Error('config_missing:X_USER_ACCESS_TOKEN'), { code: 'config_missing' });
    const r = await fetch('https://api.x.com/2/tweets', { method: 'POST', headers: { authorization: `Bearer ${env.X_USER_ACCESS_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: job.content }) });
    const j = await readJson(r);
    if (!r.ok || !j?.data?.id) throw new Error(`x_publish_failed:${r.status}:${JSON.stringify(j).slice(0, 300)}`);
    return { externalId: String(j.data.id), externalUrl: `https://x.com/i/web/status/${j.data.id}` };
  }
  if (job.platform === 'instagram') {
    const igUserId = env.INSTAGRAM_USER_ID || env.INSTAGRAM_BUSINESS_ACCOUNT_ID;
    const igToken = env.INSTAGRAM_ACCESS_TOKEN || env.META_PAGE_ACCESS_TOKEN;
    if (!igUserId || !igToken) throw Object.assign(new Error('config_missing:INSTAGRAM_USER_ID/INSTAGRAM_ACCESS_TOKEN'), { code: 'config_missing' });
    if (!job.image_url) throw new Error('instagram_image_required');
    const base = `https://graph.facebook.com/v21.0/${igUserId}`;
    const c = await fetch(`${base}/media`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ image_url: job.image_url, caption: job.content, access_token: igToken }) });
    const cj = await readJson(c);
    if (!c.ok || !cj?.id) throw new Error(`instagram_container_failed:${c.status}:${JSON.stringify(cj).slice(0, 300)}`);
    const p = await fetch(`${base}/media_publish`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ creation_id: cj.id, access_token: igToken }) });
    const pj = await readJson(p);
    if (!p.ok || !pj?.id) throw new Error(`instagram_publish_failed:${p.status}:${JSON.stringify(pj).slice(0, 300)}`);
    return { externalId: String(pj.id), externalUrl: null };
  }
  throw new Error('unknown_platform');
}
