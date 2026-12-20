// 게시글 상세 SSR. 본문·댓글은 전부 이스케이프해 HTML로 넣지 않는다.
import { ensurePortalSchema, portalOpen } from '../../api/portal/_lib';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const CAT: Record<string, string> = { free: '자유', question: '질문', guide: '공략', discussion: '토론', info: '정보', gallery: '갤러리' };

export async function onRequest(context: any) {
  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response('Not Found', { status: 404 });
  const env = context.env;
  let post: any = null;
  let comments: any[] = [];
  let media: any[] = [];
  const fromGallery = () => post?.type === 'gallery';
  if (portalOpen(env) && await ensurePortalSchema(env)) {
    try {
      post = await env.DB.prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM portal_reactions r WHERE r.post_id = p.id) AS like_count
         FROM portal_posts p WHERE p.id = ? AND p.status = 'published'`,
      ).bind(id).first();
      if (post) {
        const rows = await env.DB.prepare(
          `SELECT id, parent_id, author_nickname, body, created_at
           FROM portal_comments WHERE post_id = ? AND status = 'published' ORDER BY id ASC LIMIT 200`,
        ).bind(id).all();
        comments = rows.results ?? [];
        const mediaRows = await env.DB.prepare(
          `SELECT public_token, width, height FROM portal_media
           WHERE post_id = ? AND status = 'attached' ORDER BY id ASC LIMIT 5`,
        ).bind(id).all().catch(() => null);
        media = (mediaRows?.results ?? []).filter((item: any) =>
          /^[0-9a-f-]{36}$/i.test(String(item.public_token ?? '')));
        const cookie = context.request.headers.get('cookie') ?? '';
        const fetchSite = context.request.headers.get('sec-fetch-site');
        if (!cookie.includes(`ms_view_${id}=1`) && fetchSite !== 'cross-site') {
          await env.DB.prepare('UPDATE portal_posts SET view_count = view_count + 1 WHERE id = ?').bind(id).run().catch(() => null);
          post.view_count = Number(post.view_count ?? 0) + 1;
        }
      }
    } catch { post = null; }
  }
  const canonical = `https://metaspecdaily.com/community/posts/${id}/`;
  const title = post ? post.title : '게시글을 찾을 수 없습니다';
  const commentHtml = comments.length
    ? comments.map((c) => `<article class="comment${c.parent_id ? ' reply' : ''}"><p class="meta"><strong>${esc(c.author_nickname)}</strong> · ${esc(String(c.created_at).slice(0, 16))}</p><p class="body">${esc(c.body).replace(/\n/g, '<br>')}</p></article>`).join('')
    : '<p class="body">아직 댓글이 없습니다.</p>';
  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} | 메타스펙 커뮤니티</title>
<meta name="description" content="${esc(post ? String(post.body).replace(/\s+/g, ' ').slice(0, 140) : '메타스펙 커뮤니티 게시글입니다.')}" />
<link rel="canonical" href="${canonical}" /><meta name="robots" content="noindex, follow" />
<style>
body{margin:0;background:#F2F4F7;color:#111827;font-family:Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;word-break:keep-all}
header{background:#16191E;color:#fff}.wrap{max-width:1240px;margin:0 auto;padding:0 16px}
.bar{display:flex;align-items:center;gap:20px;min-height:64px}.bar a{color:#B6BEC9;text-decoration:none;font-weight:700;font-size:15px}
.bar a:first-child{color:#fff;font-weight:800}main{max-width:760px;margin:0 auto;padding:40px 16px 80px}
.kicker{font-size:11px;font-weight:800;letter-spacing:.08em;color:#C2410C;text-transform:uppercase}
h1{font-size:28px;line-height:1.25;letter-spacing:-.03em;margin:8px 0 0;overflow-wrap:anywhere}
.meta{margin-top:12px;padding-bottom:20px;border-bottom:1px solid #E2E5EA;color:#4B5563;font-size:14px}
.body{margin-top:24px;font-size:15px;line-height:1.65;color:#374151;overflow-wrap:anywhere}
.actions{margin-top:32px;display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid #C9D0DA;border-radius:4px;background:#fff;color:#111827;font-weight:700;text-decoration:none;font-size:15px;cursor:pointer}
.btn.primary{background:#C2410C;border-color:#C2410C;color:#fff}
section{margin-top:40px;border-top:1px solid #E2E5EA;padding-top:20px}
.gallery-media{display:grid;gap:16px;margin-top:24px}.gallery-media figure{margin:0}.gallery-media img{display:block;width:100%;height:auto;border:1px solid #E2E5EA;background:#fff}.media-empty{margin-top:24px;padding:20px;border:1px solid #E2E5EA;background:#fff;color:#4B5563}
.comment{padding:16px 0;border-bottom:1px solid #E2E5EA}.comment.reply{margin-left:24px}
.comment .meta{margin:0;padding:0;border:0}.comment .body{margin-top:8px}
textarea{width:100%;box-sizing:border-box;min-height:96px;padding:12px;border:1px solid #C9D0DA;border-radius:4px;font:inherit}
.status{font-size:14px;color:#4B5563}
</style></head><body>
<header><div class="wrap bar"><a href="/">METASPEC</a><a href="/community/">커뮤니티</a><a href="/games/">게임</a><a href="/search/">검색</a></div></header>
<main>
<p class="kicker">${post ? esc(CAT[post.category] ?? 'Community') : 'Community'}</p>
<h1>${esc(title)}</h1>
${post ? `<p class="meta">${esc(post.author_nickname)} · ${esc(String(post.created_at).slice(0, 16))} · 조회 ${Number(post.view_count ?? 0)} · 추천 <span id="like-count">${Number(post.like_count ?? 0)}</span>${post.game_name ? ` · 연결된 게임 <a href="/games/${esc(post.game_slug)}/">${esc(post.game_name)}</a>` : ''}</p>
${fromGallery() ? (media.length
  ? `<div class="gallery-media">${media.map((item: any) => `<figure><img src="/api/portal/media/${esc(item.public_token)}" alt="${esc(post.title)}" ${item.width ? `width="${Number(item.width)}"` : ''} ${item.height ? `height="${Number(item.height)}"` : ''} loading="lazy" /></figure>`).join('')}</div>`
  : '<p class="media-empty">첨부 이미지를 표시할 수 없습니다.</p>') : ''}
<div class="body">${esc(post.body).replace(/\n/g, '<br>')}</div>
<div class="actions"><button class="btn" id="react" type="button">추천</button><button class="btn" id="report" type="button">신고</button><a class="btn primary" href="${fromGallery() ? '/community/gallery/' : '/community/'}">${fromGallery() ? '갤러리로 이동' : '커뮤니티로 이동'}</a></div>
<p class="status" id="action-status" role="status"></p>
<section aria-label="댓글"><h2>댓글 ${comments.length}</h2>${commentHtml}
<form id="comment-form"><label for="comment-body">댓글</label><textarea id="comment-body" maxlength="2000" placeholder="이메일 인증을 마친 회원만 댓글을 달 수 있습니다."></textarea>
<div class="actions"><button class="btn primary" type="submit">댓글 등록</button></div></form></section>
<script>
const postId = ${id};
const status = document.getElementById('action-status');
async function act(payload) {
  const res = await fetch('/api/portal/posts/' + postId, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => null);
  if (res.status === 401) { location.href = '/login/?next=' + encodeURIComponent(location.pathname); return null; }
  if (!res.ok) { status.textContent = data?.error ?? '처리하지 못했습니다.'; return null; }
  return data;
}
document.getElementById('react').addEventListener('click', async () => {
  const data = await act({ action: 'reaction' });
  if (data) document.getElementById('like-count').textContent = data.like_count;
});
document.getElementById('report').addEventListener('click', async () => {
  const reason = prompt('신고 사유를 입력하세요.');
  if (!reason) return;
  const data = await act({ action: 'report', reason });
  if (data) status.textContent = data.message;
});
document.getElementById('comment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = document.getElementById('comment-body').value.trim();
  if (!body) return;
  const data = await act({ action: 'comment', body });
  if (data) location.reload();
});
</script>` : `<p class="meta">삭제됐거나 아직 열리지 않은 게시글입니다.</p>
<p class="body">커뮤니티 목록에서 다른 게시글을 확인해 보세요.</p>
<div class="actions"><a class="btn primary" href="/community/">커뮤니티로 이동</a><a class="btn" href="/games/">게임 목록 보기</a></div>`}
</main></body></html>`;
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  if (post) headers.append('set-cookie', `ms_view_${id}=1; Path=/community/posts/${id}/; Max-Age=86400; SameSite=Lax`);
  return new Response(html, { status: post ? 200 : 404, headers });
}
