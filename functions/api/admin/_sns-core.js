// MetaSpec SNS 핵심 로직 (Phase 3·품질검증). 외부 호출 없는 순수 함수만 둔다.
export const PLATFORMS = ['x', 'instagram'];
export const LIMITS = { x: 280, instagram: 2200 };
const BANNED = ['무조건', '100% 보장', '최저가 보장', '클릭하면 돈'];
export function clean(s) { return String(s ?? '').replace(/\s+/g, ' ').trim(); }
export function hashtags(tags = [], max = 5) {
  const seen = new Set(); const out = [];
  for (const t of [...tags, 'MetaSpec', '게임']) {
    const v = '#' + clean(t).replace(/[^\p{L}\p{N}_]/gu, '');
    if (v.length > 1 && !seen.has(v)) { seen.add(v); out.push(v); }
    if (out.length >= max) break;
  }
  return out.join(' ');
}
export function truncate(s, max) {
  const v = clean(s); if (v.length <= max) return v;
  return v.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
// AI 생성 실패 시에도 동작하는 결정적 폴백. AI 문안은 호출측에서 검증 후 대체한다.
export function buildContent(platform, a) {
  const title = clean(a.title), desc = clean(a.description), url = clean(a.url);
  const tags = hashtags(a.tags, platform === 'x' ? 3 : 8);
  if (platform === 'x') {
    const suffix = `\n${url}\n${tags}`;
    const head = truncate(`${title} — ${desc}`, LIMITS.x - suffix.length);
    return `${head}${suffix}`;
  }
  return truncate(`${title}\n\n${desc}\n\n자세히 보기: ${url}\n\n${tags}`, LIMITS.instagram);
}
export function validateContent(platform, content, articleUrl) {
  const issues = []; const text = String(content ?? '');
  if (!PLATFORMS.includes(platform)) issues.push('unknown_platform');
  if (!text.trim()) issues.push('empty');
  if (text.length > (LIMITS[platform] ?? 0)) issues.push('too_long');
  if (articleUrl && !text.includes(articleUrl)) issues.push('missing_article_url');
  if ((text.match(/#/g) || []).length > 10) issues.push('too_many_hashtags');
  for (const b of BANNED) if (text.includes(b)) issues.push(`banned_phrase:${b}`);
  const score = Math.max(0, 100 - issues.length * 25);
  return { ok: issues.length === 0, score, issues };
}
export function canPublish(job, nowIso) {
  if (!job) return { ok: false, reason: 'not_found' };
  if (job.status === 'published') return { ok: false, reason: 'already_published' };
  if (job.status === 'approved') return { ok: true };
  if (job.status === 'scheduled' && job.scheduled_at && job.scheduled_at <= nowIso) return { ok: true };
  if (job.status === 'failed' && job.approved_at) return { ok: true }; // 승인됐던 작업의 재시도만 허용
  return { ok: false, reason: 'not_approved' };
}
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
