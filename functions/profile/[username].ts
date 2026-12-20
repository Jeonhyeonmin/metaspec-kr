// 회원 프로필 SSR. 닉네임으로 Supabase 원본을 찾고 활동은 D1 실제 집계만
// 보여준다. 이메일·연령·동의 같은 개인정보는 어떤 경우에도 넣지 않는다.
// 회원 기능 개방 전에는 준비 중 화면만 보여준다.
import { supabaseJson, type AuthEnv } from '../api/auth/_lib';
import { ensurePortalSchema, portalOpen, type PortalEnv } from '../api/portal/_lib';

type Env = AuthEnv & PortalEnv;

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
  ));
}

function page(title: string, body: string, status = 200): Response {
  return new Response(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${esc(title)} | 메타스펙</title>
<style>
  body{margin:0;background:#f2f4f7;color:#16191e;font-family:Pretendard,-apple-system,sans-serif}
  main{max-width:760px;margin:0 auto;padding:32px 16px 80px}
  .kicker{font-size:12px;font-weight:800;letter-spacing:.08em;color:#ff5500;text-transform:uppercase}
  h1{font-size:28px;letter-spacing:-.03em;margin:4px 0 8px;word-break:break-all}
  .muted{color:#6b7280;font-size:14px;line-height:1.6}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:24px 0}
  .stat{background:#fff;border:1px solid #e2e5ea;padding:16px}
  .stat dt{font-size:13px;color:#6b7280}.stat dd{margin:4px 0 0;font-size:22px;font-weight:800}
  h2{font-size:18px;margin:32px 0 12px}
  ul{list-style:none;margin:0;padding:0;background:#fff;border:1px solid #e2e5ea}
  li{padding:14px 16px;border-top:1px solid #e2e5ea}li:first-child{border-top:0}
  a{color:#16191e;text-decoration:none;font-weight:700}
  .meta{color:#6b7280;font-size:13px;margin-top:2px}
  .empty{background:#fff;border:1px solid #e2e5ea;padding:24px 16px;color:#6b7280;font-size:14px}
</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'" },
  });
}

export async function onRequestGet(context: { request: Request; env: Env; params: any }): Promise<Response> {
  const env = context.env;
  let username = '';
  try { username = decodeURIComponent(String(context.params?.username ?? '')).trim(); } catch { username = ''; }
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(username)) {
    return page('회원 프로필', '<p class="kicker">Member Profile</p><h1>회원을 찾을 수 없습니다</h1>', 404);
  }
  if (!portalOpen(env)) {
    return page('회원 프로필', `
      <p class="kicker">Member Profile</p>
      <h1>${esc(username)}</h1>
      <p class="muted">회원 기능 개방을 준비하고 있습니다. 열리면 작성 글과 댓글, 갤러리 활동이 여기에 표시됩니다.</p>`);
  }
  if (!(await ensurePortalSchema(env))) {
    return page('회원 프로필', '<p class="kicker">Member Profile</p><h1>프로필을 불러오지 못했습니다</h1><p class="muted">잠시 뒤 다시 시도하세요.</p>', 503);
  }
  // 닉네임 키로 원본 프로필을 찾는다. 제재·탈퇴 회원은 공개하지 않는다.
  const profileResult = await supabaseJson(
    env,
    `/rest/v1/profiles?nickname_key=eq.${encodeURIComponent(username.toLowerCase())}&select=id,nickname,status,created_at`,
    { serviceRole: true },
  ).catch(() => null);
  if (!profileResult || profileResult.status >= 300) {
    return page('회원 프로필', '<p class="kicker">Member Profile</p><h1>프로필을 불러오지 못했습니다</h1><p class="muted">잠시 뒤 다시 시도하세요.</p>', 503);
  }
  const profile = Array.isArray(profileResult.data) ? profileResult.data[0] : null;
  if (!profile || profile.status !== 'active') {
    return page('회원 프로필', '<p class="kicker">Member Profile</p><h1>회원을 찾을 수 없습니다</h1>', 404);
  }
  const userId = String(profile.id);
  const counts = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND type = 'board' AND status = 'published') AS posts,
       (SELECT COUNT(*) FROM portal_comments WHERE author_id = ? AND status = 'published') AS comments,
       (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND type = 'gallery' AND status = 'published') AS gallery`,
  ).bind(userId, userId, userId).first();
  const posts = await env.DB.prepare(
    `SELECT id, title, type, game_name, view_count, created_at FROM portal_posts
     WHERE author_id = ? AND status = 'published' ORDER BY id DESC LIMIT 20`,
  ).bind(userId).all();
  const comments = await env.DB.prepare(
    `SELECT c.post_id, c.body, c.created_at, p.title AS post_title
     FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
     WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published'
     ORDER BY c.id DESC LIMIT 20`,
  ).bind(userId).all();
  const joined = profile.created_at ? String(profile.created_at).slice(0, 10) : '';
  const postItems = (posts.results ?? []).map((post: any) => `
    <li><a href="/community/posts/${Number(post.id)}/">${esc(post.title)}</a>
    <p class="meta">${post.type === 'gallery' ? '갤러리' : '게시글'}${post.game_name ? ` · ${esc(post.game_name)}` : ''} · ${esc(String(post.created_at).slice(0, 10))} · 조회 ${Number(post.view_count ?? 0)}</p></li>`).join('');
  const commentItems = (comments.results ?? []).map((comment: any) => `
    <li><a href="/community/posts/${Number(comment.post_id)}/">${esc(comment.post_title)}</a>
    <p class="meta">${esc(String(comment.body).replace(/\s+/g, ' ').slice(0, 120))} · ${esc(String(comment.created_at).slice(0, 10))}</p></li>`).join('');
  return page(String(profile.nickname), `
    <p class="kicker">Member Profile</p>
    <h1>${esc(profile.nickname)}</h1>
    ${joined ? `<p class="muted">${esc(joined)} 가입</p>` : ''}
    <dl class="stats">
      <div class="stat"><dt>작성 글</dt><dd>${Number(counts?.posts ?? 0)}</dd></div>
      <div class="stat"><dt>작성 댓글</dt><dd>${Number(counts?.comments ?? 0)}</dd></div>
      <div class="stat"><dt>갤러리</dt><dd>${Number(counts?.gallery ?? 0)}</dd></div>
    </dl>
    <h2>최근 글</h2>
    ${postItems ? `<ul>${postItems}</ul>` : '<div class="empty">아직 작성한 글이 없습니다.</div>'}
    <h2>최근 댓글</h2>
    ${commentItems ? `<ul>${commentItems}</ul>` : '<div class="empty">아직 작성한 댓글이 없습니다.</div>'}`);
}
