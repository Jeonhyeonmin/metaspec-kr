// 게시글 상세 SSR. 본문·댓글은 전부 이스케이프해 HTML로 넣지 않는다.
import { ensurePortalSchema, portalOpen } from '../../api/portal/_lib';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const renderBody = (value: unknown) => esc(value)
  .replace(/\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\*([^*]+)\*/g, '<em>$1</em>')
  .replace(/\n/g, '<br>');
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
    ? comments.map((c) => `<article class="comment${c.parent_id ? ' reply' : ''}" data-comment-id="${Number(c.id)}"><p class="meta"><strong>${esc(c.author_nickname)}</strong> · ${esc(String(c.created_at).slice(0, 16))}</p><p class="body" data-comment-body>${esc(c.body).replace(/\n/g, '<br>')}</p><div class="comment-actions" data-comment-actions hidden><button class="btn small" type="button" data-comment-edit>수정</button><button class="btn small danger" type="button" data-comment-delete>삭제</button></div><form class="comment-edit" data-comment-edit-form hidden><label>댓글 수정<textarea maxlength="2000" data-comment-edit-body></textarea></label><div class="actions"><button class="btn primary" type="submit">저장</button><button class="btn" type="button" data-comment-edit-cancel>취소</button></div></form></article>`).join('')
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
textarea,input,select{width:100%;box-sizing:border-box;padding:12px;border:1px solid #C9D0DA;border-radius:4px;font:inherit;background:#fff;color:#111827}
textarea{min-height:96px}label{display:block;font-weight:700;margin-top:16px}label input,label textarea,label select{margin-top:8px;font-weight:400}
.btn.small{min-height:36px;padding:0 12px;font-size:14px}.btn.danger{color:#B91C1C;border-color:#FCA5A5}
.comment-actions{margin-top:10px;display:flex;gap:8px}.comment-actions[hidden],.comment-edit[hidden],[hidden]{display:none!important}
.edit-panel{margin-top:24px;padding:20px;border:1px solid #E2E5EA;background:#fff}.edit-panel h2{margin:0;font-size:20px}
.status{font-size:14px;color:#4B5563}
.delete-dialog{width:min(420px,calc(100vw - 32px));box-sizing:border-box;border:1px solid #E2E5EA;border-radius:4px;padding:0;background:#fff;color:#111827;box-shadow:0 20px 50px rgba(22,25,30,.25)}
.delete-dialog::backdrop{background:rgba(22,25,30,.55)}
.delete-dialog-inner{padding:24px}.delete-dialog h2{margin:0;font-size:20px;letter-spacing:-.02em}
.delete-dialog p{margin:12px 0 0;color:#4B5563;line-height:1.6}
.delete-dialog .actions{justify-content:flex-end;margin-top:24px}
.btn.delete-confirm{background:#B91C1C;border-color:#B91C1C;color:#fff}
.btn:disabled{opacity:.55;cursor:wait}
</style></head><body>
<header><div class="wrap bar"><a href="/">METASPEC</a><a href="/community/">커뮤니티</a><a href="/games/">게임</a><a href="/search/">검색</a></div></header>
<main>
<p class="kicker">${post ? esc(CAT[post.category] ?? 'Community') : 'Community'}</p>
<h1>${esc(title)}</h1>
${post ? `<p class="meta">${esc(post.author_nickname)} · ${esc(String(post.created_at).slice(0, 16))} · 조회 ${Number(post.view_count ?? 0)} · 추천 <span id="like-count">${Number(post.like_count ?? 0)}</span>${post.game_name ? ` · 연결된 게임 <a href="/games/${esc(post.game_slug)}/">${esc(post.game_name)}</a>` : ''}</p>
${fromGallery() ? (media.length
  ? `<div class="gallery-media">${media.map((item: any) => `<figure><img src="/api/portal/media/${esc(item.public_token)}" alt="${esc(post.title)}" ${item.width ? `width="${Number(item.width)}"` : ''} ${item.height ? `height="${Number(item.height)}"` : ''} loading="lazy" /></figure>`).join('')}</div>`
  : '<p class="media-empty">첨부 이미지를 표시할 수 없습니다.</p>') : ''}
<div class="body">${renderBody(post.body)}</div>
<div class="actions"><button class="btn" id="react" type="button">추천</button><button class="btn" id="report" type="button">신고</button><span id="post-author-actions" hidden><button class="btn" id="post-edit" type="button">수정</button> <button class="btn danger" id="post-delete" type="button">삭제</button></span><a class="btn primary" href="${fromGallery() ? '/community/gallery/' : '/community/'}">${fromGallery() ? '갤러리로 이동' : '커뮤니티로 이동'}</a></div>
<form class="edit-panel" id="post-edit-form" hidden>
<h2>${fromGallery() ? '갤러리 글 수정' : '게시글 수정'}</h2>
<label>제목<input id="post-edit-title" maxlength="80" value="${esc(post.title)}" /></label>
${fromGallery() ? '' : `<label>카테고리<select id="post-edit-category">${['free','question','guide','discussion','info'].map((key) => `<option value="${key}"${post.category === key ? ' selected' : ''}>${CAT[key]}</option>`).join('')}</select></label>`}
<label>본문<textarea id="post-edit-body" maxlength="10000" style="min-height:220px">${esc(post.body)}</textarea></label>
<div class="actions"><button class="btn primary" type="submit">저장</button><button class="btn" id="post-edit-cancel" type="button">취소</button></div>
</form>
<p class="status" id="action-status" role="status"></p>
<dialog class="delete-dialog" id="delete-dialog" aria-labelledby="delete-dialog-title" aria-describedby="delete-dialog-message">
<div class="delete-dialog-inner">
<h2 id="delete-dialog-title">삭제할까요?</h2>
<p id="delete-dialog-message"></p>
<div class="actions"><button class="btn" id="delete-cancel" type="button">취소</button><button class="btn delete-confirm" id="delete-confirm" type="button">삭제</button></div>
</div>
</dialog>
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

const deleteDialog = document.getElementById('delete-dialog');
const deleteConfirmButton = document.getElementById('delete-confirm');
const deleteCancelButton = document.getElementById('delete-cancel');
let resolveDeleteConfirm = null;
function askDelete(title, message) {
  document.getElementById('delete-dialog-title').textContent = title;
  document.getElementById('delete-dialog-message').textContent = message;
  deleteConfirmButton.disabled = false;
  deleteConfirmButton.textContent = '삭제';
  deleteCancelButton.disabled = false;
  deleteDialog.showModal();
  deleteCancelButton.focus();
  return new Promise((resolve) => { resolveDeleteConfirm = resolve; });
}
function closeDeleteDialog(result) {
  if (deleteDialog.open) deleteDialog.close();
  const resolve = resolveDeleteConfirm;
  resolveDeleteConfirm = null;
  if (resolve) resolve(result);
}
deleteCancelButton.addEventListener('click', () => closeDeleteDialog(false));
deleteConfirmButton.addEventListener('click', () => {
  deleteConfirmButton.disabled = true;
  deleteCancelButton.disabled = true;
  deleteConfirmButton.textContent = '삭제 중';
  closeDeleteDialog(true);
});
deleteDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!deleteConfirmButton.disabled) closeDeleteDialog(false);
});
deleteDialog.addEventListener('click', (event) => {
  if (event.target === deleteDialog && !deleteConfirmButton.disabled) closeDeleteDialog(false);
});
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
async function loadAuthorActions() {
  try {
    const res = await fetch('/api/portal/posts/' + postId, { credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.post?.is_author) {
      document.getElementById('post-author-actions').hidden = false;
      document.getElementById('report').hidden = true;
    }
    const mine = new Set((data.comments ?? []).filter((c) => c.is_author).map((c) => Number(c.id)));
    document.querySelectorAll('[data-comment-id]').forEach((article) => {
      if (mine.has(Number(article.dataset.commentId))) {
        article.querySelector('[data-comment-actions]').hidden = false;
      }
    });
  } catch {}
}
loadAuthorActions();
document.getElementById('post-edit').addEventListener('click', () => {
  const form = document.getElementById('post-edit-form');
  form.hidden = false;
  document.getElementById('post-edit-title').focus();
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
document.getElementById('post-edit-cancel').addEventListener('click', () => {
  document.getElementById('post-edit-form').hidden = true;
});
document.getElementById('post-edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = document.getElementById('post-edit-title').value.trim();
  const body = document.getElementById('post-edit-body').value.trim();
  const category = document.getElementById('post-edit-category')?.value;
  if (title.length < 2 || body.length < 2) { status.textContent = '제목과 본문을 입력하세요.'; return; }
  status.textContent = '저장하고 있습니다.';
  const data = await act({ action: 'edit-post', title, body, category });
  if (data) location.reload();
});
document.getElementById('post-delete').addEventListener('click', async () => {
  if (!await askDelete('게시글 삭제', '이 글을 삭제할까요? 삭제한 글은 되돌릴 수 없습니다.')) return;
  status.textContent = '삭제하고 있습니다.';
  const data = await act({ action: 'delete' });
  if (data) location.href = ${fromGallery() ? "'/community/gallery/'" : "'/community/'"};
});
document.querySelectorAll('[data-comment-id]').forEach((article) => {
  const commentId = Number(article.dataset.commentId);
  const actions = article.querySelector('[data-comment-actions]');
  const form = article.querySelector('[data-comment-edit-form]');
  const textarea = article.querySelector('[data-comment-edit-body]');
  article.querySelector('[data-comment-edit]').addEventListener('click', () => {
    textarea.value = article.querySelector('[data-comment-body]').innerText.trim();
    actions.hidden = true;
    form.hidden = false;
    textarea.focus();
  });
  article.querySelector('[data-comment-edit-cancel]').addEventListener('click', () => {
    form.hidden = true;
    actions.hidden = false;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = textarea.value.trim();
    if (!body) { status.textContent = '댓글을 입력하세요.'; return; }
    status.textContent = '저장하고 있습니다.';
    const data = await act({ action: 'edit-comment', commentId, body });
    if (data) location.reload();
  });
  article.querySelector('[data-comment-delete]').addEventListener('click', async () => {
    if (!await askDelete('댓글 삭제', '이 댓글을 삭제할까요? 삭제한 댓글은 되돌릴 수 없습니다.')) return;
    status.textContent = '삭제하고 있습니다.';
    const data = await act({ action: 'delete-comment', commentId });
    if (data) location.reload();
  });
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
