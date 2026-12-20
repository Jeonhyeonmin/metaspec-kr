// 게시글 상세 SSR. 본문·댓글은 전부 이스케이프해 HTML로 넣지 않는다.
import { displayGameName, ensurePortalSchema, kstParts, portalOpen } from '../../api/portal/_lib';
import { isRichBody, renderStoredBody, richBodyPlainText } from '../../api/portal/_rich';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const renderBody = renderStoredBody;
const CAT: Record<string, string> = { free: '자유', question: '질문', guide: '공략', discussion: '토론', info: '정보', gallery: '자유' };
const kstLabel = (value: unknown) => {
  const parts = kstParts(value);
  return parts ? `${parts.date.replaceAll('-', '.')} ${parts.time}` : '';
};
// 작성자 프로필·닉네임을 누르면 소개 페이지로 간다. 탈퇴한 회원은 연결하지 않는다.
const profileHref = (nickname: unknown, authorId: unknown) => {
  const name = String(nickname ?? '').trim();
  if (!authorId || !/^[가-힣a-zA-Z0-9_]{2,12}$/.test(name)) return '';
  return `/profile/${encodeURIComponent(name)}/`;
};
const avatarHtml = (nickname: unknown, token: unknown, sizeClass = '') => {
  const name = String(nickname ?? '').trim() || '회원';
  const initial = esc(name.charAt(0).toUpperCase() || 'M');
  const validToken = /^[0-9a-f-]{36}$/i.test(String(token ?? '')) ? String(token) : '';
  return `<span class="avatar ${sizeClass}" aria-hidden="true">${validToken
    ? `<img src="/api/portal/profile-image?token=${esc(validToken)}" alt="" loading="lazy" onerror="this.remove()" /><span>${initial}</span>`
    : `<span>${initial}</span>`}</span>`;
};

export async function onRequest(context: any) {
  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id <= 0) return new Response('Not Found', { status: 404 });
  const env = context.env;
  let post: any = null;
  let comments: any[] = [];
  let media: any[] = [];
  if (portalOpen(env) && await ensurePortalSchema(env)) {
    try {
      post = await env.DB.prepare(
        `SELECT p.*, pi.public_token AS author_profile_token,
          (SELECT COUNT(*) FROM portal_reactions r WHERE r.post_id = p.id) AS like_count
         FROM portal_posts p
         LEFT JOIN member_profile_images pi ON pi.user_id = p.author_id
         WHERE p.id = ? AND p.status = 'published'`,
      ).bind(id).first();
      if (post) {
        const rows = await env.DB.prepare(
          `SELECT c.id, c.parent_id, c.author_id, c.author_nickname, c.body, c.created_at,
             pi.public_token AS author_profile_token
           FROM portal_comments c
           LEFT JOIN member_profile_images pi ON pi.user_id = c.author_id
           WHERE c.post_id = ? AND c.status = 'published' ORDER BY c.id ASC LIMIT 200`,
        ).bind(id).all();
        comments = rows.results ?? [];
        const mediaRows = await env.DB.prepare(
          `SELECT public_token, width, height FROM portal_media
           WHERE post_id = ? AND status = 'attached' ORDER BY id ASC LIMIT 20`,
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
    ? comments.map((c) => {
      const parentId = c.parent_id ? Number(c.parent_id) : Number(c.id);
      const href = profileHref(c.author_nickname, c.author_id);
      return `<article class="comment${c.parent_id ? ' reply' : ''}" data-comment-id="${Number(c.id)}">
        ${href ? `<a class="author-link" href="${href}" aria-label="${esc(c.author_nickname)} 프로필">${avatarHtml(c.author_nickname, c.author_profile_token, 'avatar-sm')}</a>` : avatarHtml(c.author_nickname, c.author_profile_token, 'avatar-sm')}
        <div class="comment-main">
          <p class="comment-meta">${href ? `<a class="author-name" href="${href}"><strong>${esc(c.author_nickname)}</strong></a>` : `<strong>${esc(c.author_nickname)}</strong>`}<time>${esc(kstLabel(c.created_at))}</time></p>
          <p class="comment-body" data-comment-body>${esc(c.body).replace(/\n/g, '<br>')}</p>
          <div class="comment-tools">
            <button class="text-tool" type="button" data-reply-open>답글</button>
            <span class="comment-owner-tools" data-comment-actions hidden>
              <button class="text-tool" type="button" data-comment-edit>수정</button>
              <button class="text-tool danger-text" type="button" data-comment-delete>삭제</button>
            </span>
          </div>
          <form class="inline-form" data-reply-form hidden>
            <label class="sr-only" for="reply-${Number(c.id)}">답글</label>
            <textarea id="reply-${Number(c.id)}" maxlength="2000" rows="3" placeholder="답글을 입력하세요"></textarea>
            <div class="inline-form-actions">
              <span class="char-count" data-char-count>0/2000</span>
              <button class="btn small" type="button" data-reply-cancel>취소</button>
              <button class="btn small primary" type="submit" data-submit disabled>답글 등록</button>
            </div>
          </form>
          <form class="inline-form" data-comment-edit-form hidden>
            <label class="sr-only" for="comment-edit-${Number(c.id)}">댓글 수정</label>
            <textarea id="comment-edit-${Number(c.id)}" maxlength="2000" rows="3" data-comment-edit-body></textarea>
            <div class="inline-form-actions">
              <span class="char-count" data-char-count>0/2000</span>
              <button class="btn small" type="button" data-comment-edit-cancel>취소</button>
              <button class="btn small primary" type="submit" data-submit>저장</button>
            </div>
          </form>
          <input type="hidden" data-parent-id value="${parentId}" />
        </div>
      </article>`;
    }).join('')
    : '<p class="comment-empty">아직 댓글이 없습니다. 첫 댓글을 남겨보세요.</p>';
  const headerHtml = `<header class="site-header">
    <div class="header-inner">
      <div class="header-left">
        <button class="icon-button menu-button" id="menu-open" type="button" aria-label="전체 메뉴 열기" aria-expanded="false">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>
        <a class="brand" href="/" aria-label="METASPEC 메타스펙 홈">
          <svg width="36" height="28" viewBox="0 0 36 28" aria-hidden="true"><path d="M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z" fill="currentColor"/><rect x="30" y="0" width="5" height="10" fill="#FF5500"/></svg>
          <span>METASPEC</span>
        </a>
      </div>
      <nav class="desktop-nav" aria-label="카테고리">
        <a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a>
        <a class="active" href="/community/" aria-current="page">커뮤니티</a>
      </nav>
      <div class="header-actions">
        <a class="icon-button" href="/search/" aria-label="검색"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></a>
        <a class="icon-button" id="header-bell" href="/login/?next=%2Fsettings%2F%23notifications" aria-label="알림"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg></a>
        <a class="header-profile" id="header-profile" href="/login/" aria-label="로그인"><span id="header-profile-image">M</span></a>
      </div>
    </div>
    <nav class="mobile-nav" aria-label="핵심 메뉴">
      <a href="/">홈</a><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a>
      <a class="active" href="/community/" aria-current="page">커뮤니티</a>
    </nav>
    <div class="menu-overlay" id="menu-overlay" hidden></div>
    <aside class="menu-drawer" id="menu-drawer" role="dialog" aria-modal="true" aria-label="전체 메뉴" hidden>
      <div class="drawer-head">
        <a class="brand brand-dark" href="/" aria-label="메타스펙 홈">
          <svg width="31" height="24" viewBox="0 0 36 28" aria-hidden="true"><path d="M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z" fill="currentColor"/><rect x="30" y="0" width="5" height="10" fill="#FF5500"/></svg>
          <span>METASPEC</span>
        </a>
        <button class="text-tool drawer-close" id="menu-close" type="button">닫기</button>
      </div>
      <nav aria-label="전체 메뉴">
        <a href="/">홈</a><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a><a href="/community/">커뮤니티</a>
        <a href="/search/">검색</a><a id="drawer-account" href="/login/">로그인</a>
      </nav>
    </aside>
  </header>`;
  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} | 메타스펙 커뮤니티</title>
<meta name="description" content="${esc(post ? richBodyPlainText(post.body).slice(0, 140) : '메타스펙 커뮤니티 게시글입니다.')}" />
<link rel="canonical" href="${canonical}" /><meta name="robots" content="noindex, follow" />
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
<style>
*{box-sizing:border-box}
body{margin:0;background:#F2F4F7;color:#111827;font-family:'Pretendard Variable',Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;word-break:keep-all}
a{color:inherit}button{font:inherit}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.site-header{position:sticky;top:0;z-index:40;background:#16191E;color:#fff;border-bottom:1px solid #262B33}
.header-inner{max-width:1240px;height:64px;margin:0 auto;padding:0 16px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.header-left,.header-actions{display:flex;align-items:center;gap:6px;min-width:0}
.brand{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-size:20px;font-weight:800;letter-spacing:-.03em;line-height:1;white-space:nowrap}
.brand svg{flex:none}.brand-dark{color:#111827;font-size:17px}
.icon-button{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:#fff;text-decoration:none;cursor:pointer}
.icon-button svg{width:19px;height:19px}.menu-button{margin-left:-13px}.menu-button svg{width:18px;height:18px}
.icon-button:hover{color:#FF5500}
.desktop-nav{display:none;align-items:center;gap:24px;height:64px}
.desktop-nav a{height:64px;display:flex;align-items:center;color:#B6BEC9;text-decoration:none;font-size:15px;font-weight:700}
.desktop-nav a:hover,.desktop-nav a.active{color:#fff}.desktop-nav a.active{box-shadow:inset 0 -2px 0 #FF5500}
.header-profile{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.header-profile>span{position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:999px;background:#2A303A;color:#fff;font-size:14px;font-weight:800;box-shadow:inset 0 0 0 1px #3A424E}
.header-profile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.mobile-nav{max-width:1240px;margin:0 auto;padding:0 16px;display:flex;gap:20px;overflow-x:auto;white-space:nowrap;border-top:1px solid #262B33;scrollbar-width:none}
.mobile-nav::-webkit-scrollbar{display:none}
.mobile-nav a{min-height:44px;display:flex;align-items:center;color:#B6BEC9;text-decoration:none;font-size:14px;font-weight:700}
.mobile-nav a.active{color:#fff;box-shadow:inset 0 -2px 0 #FF5500}
.menu-overlay{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.5)}
.menu-drawer{position:fixed;inset:0 auto 0 0;z-index:60;width:280px;max-width:82vw;background:#fff;color:#111827;box-shadow:12px 0 32px rgba(22,25,30,.18)}
.drawer-head{display:flex;align-items:center;justify-content:space-between;padding:16px;border-bottom:1px solid #E2E5EA}
.menu-drawer nav{padding:8px 16px}.menu-drawer nav a{display:block;padding:13px 0;border-bottom:1px solid #E2E5EA;text-decoration:none;font-size:16px;font-weight:700}
main{max-width:760px;margin:0 auto;padding:28px 16px 80px}
.post-head{position:relative}
.kicker-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding-right:48px}
.kicker{font-size:12px;font-weight:800;color:#C2410C}
.game-link{display:inline-flex;align-items:center;min-height:26px;padding:0 9px;border:1px solid #FDBA74;background:#FFF7ED;color:#C2410C;font-size:13px;font-weight:800;text-decoration:none}
h1{font-size:28px;line-height:1.28;letter-spacing:-.03em;margin:10px 0 0;padding-right:44px;overflow-wrap:anywhere}
.kebab-wrap{position:absolute;top:-4px;right:-8px}
.kebab-button{width:44px;height:44px;border:0;border-radius:999px;background:transparent;color:#4B5563;cursor:pointer;display:flex;align-items:center;justify-content:center}
.kebab-button:hover,.kebab-button[aria-expanded="true"]{background:#E8EBEF;color:#111827}
.kebab-button svg{width:22px;height:22px}
.kebab-menu{position:absolute;top:46px;right:4px;z-index:30;width:168px;padding:6px;border:1px solid #D8DEE6;border-radius:8px;background:#fff;box-shadow:0 14px 36px rgba(22,25,30,.16)}
.kebab-menu a,.kebab-menu button{width:100%;min-height:42px;display:flex;align-items:center;padding:0 12px;border:0;border-radius:5px;background:transparent;color:#111827;text-align:left;text-decoration:none;font-size:15px;font-weight:650;cursor:pointer}
.kebab-menu a:hover,.kebab-menu button:hover{background:#F2F4F7}
.kebab-menu .danger{color:#B91C1C}
.post-meta{margin-top:18px;padding-bottom:18px;border-bottom:1px solid #DDE2E9;display:flex;align-items:center;justify-content:space-between;gap:12px 18px;flex-wrap:wrap}
.author-line{display:flex;align-items:center;gap:10px;min-width:0}
.author-link{display:inline-flex;flex:none;text-decoration:none}
.author-name{color:inherit;text-decoration:none}
.author-name:hover strong{color:#C73E00;text-decoration:underline}
.author-text{display:flex;flex-direction:column;gap:1px;min-width:0}
.author-text strong{font-size:15px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.author-text time{color:#6B7280;font-size:13px;font-variant-numeric:tabular-nums}
.avatar{position:relative;width:38px;height:38px;flex:none;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;border-radius:999px;background:#2A303A;color:#fff;font-size:15px;font-weight:800}
.avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.avatar-sm{width:34px;height:34px;font-size:14px}
.stats{display:inline-flex;gap:14px;color:#6B7280;font-size:14px;white-space:nowrap;font-variant-numeric:tabular-nums}
.stats strong{color:#111827}
.body{margin-top:26px;font-size:16px;line-height:1.72;color:#26303D;overflow-wrap:anywhere}
.gallery-media{display:grid;gap:16px;margin-top:24px}.gallery-media figure{margin:0}.gallery-media img{display:block;width:100%;height:auto;border:1px solid #E2E5EA;background:#fff}
.recommend-zone{margin-top:42px;padding:26px 0 4px;border-top:1px solid #DDE2E9;display:flex;flex-direction:column;align-items:center;gap:10px}
.recommend-button{min-width:132px;min-height:52px;display:inline-flex;align-items:center;justify-content:center;gap:9px;padding:0 24px;border:1.5px solid #FF5500;border-radius:999px;background:#fff;color:#C2410C;font-size:16px;font-weight:800;cursor:pointer;transition:background .15s,color .15s,transform .15s}
.recommend-button svg{width:21px;height:21px}
.recommend-button:hover{background:#FFF3EC}.recommend-button:active{transform:scale(.98)}
.recommend-button.is-active{background:#FF5500;color:#fff}
.recommend-button:disabled{opacity:.6;cursor:wait}
.recommend-note{margin:0;color:#6B7280;font-size:13px;text-align:center}
.post-bottom-row{margin-top:22px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.list-link{display:inline-flex;align-items:center;gap:6px;min-height:42px;padding:0 14px;border:1px solid #C9D0DA;border-radius:4px;background:#fff;color:#111827;text-decoration:none;font-size:14px;font-weight:750}
.list-link:hover{border-color:#111827}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border:1px solid #C9D0DA;border-radius:4px;background:#fff;color:#111827;font-weight:750;text-decoration:none;font-size:15px;cursor:pointer}
.btn.primary{background:#C2410C;border-color:#C2410C;color:#fff}
.btn.small{min-height:38px;padding:0 14px;font-size:14px}
.btn:disabled{opacity:.45;cursor:not-allowed}
.text-tool{min-height:34px;padding:0 6px;border:0;background:transparent;color:#6B7280;font-size:13px;font-weight:700;cursor:pointer}
.text-tool:hover{color:#111827}.danger-text{color:#B91C1C}.danger-text:hover{color:#991B1B}
section.comments{margin-top:34px;border-top:1px solid #DDE2E9;padding-top:22px}
.comments-head{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}
.comments-head h2{margin:0;font-size:20px;letter-spacing:-.02em}
.comments-head span{color:#C2410C;font-weight:800}
.comment{display:flex;gap:11px;padding:17px 0;border-bottom:1px solid #E2E5EA}
.comment.reply{margin-left:28px;padding-left:14px;border-left:2px solid #E2E5EA}
.comment-main{flex:1;min-width:0}
.comment-meta{margin:1px 0 0;display:flex;align-items:baseline;flex-wrap:wrap;gap:7px}
.comment-meta strong{font-size:14px}.comment-meta time{color:#8A94A3;font-size:12px;font-variant-numeric:tabular-nums}
.comment-body{margin:5px 0 0;color:#26303D;font-size:15px;line-height:1.62;overflow-wrap:anywhere}
.comment-tools{margin-top:5px;display:flex;align-items:center;gap:2px}
.comment-owner-tools{display:inline-flex;align-items:center}
.comment-empty{margin:18px 0 4px;padding:22px 16px;border:1px solid #E2E5EA;background:#fff;color:#6B7280;text-align:center;font-size:14px}
.comment-form{margin-top:20px;padding:16px;border:1px solid #D8DEE6;border-radius:8px;background:#fff}
.comment-form-top{display:flex;gap:11px}
.comment-form textarea{flex:1;min-width:0;min-height:74px;resize:vertical;border:0;outline:0;padding:7px 2px;font:inherit;font-size:15px;line-height:1.55;color:#111827;background:transparent}
.comment-form textarea::placeholder{color:#9AA3B2}
.comment-form:focus-within{border-color:#FF5500;box-shadow:0 0 0 2px rgba(255,85,0,.14)}
.comment-form-actions{margin-top:10px;padding-top:12px;border-top:1px solid #EEF1F4;display:flex;align-items:center;justify-content:flex-end;gap:10px}
.char-count{margin-right:auto;color:#9AA3B2;font-size:12px;font-variant-numeric:tabular-nums}
.inline-form{margin-top:10px;padding:12px;border:1px solid #D8DEE6;border-radius:8px;background:#fff}
.inline-form textarea{width:100%;min-height:74px;resize:vertical;border:0;outline:0;padding:4px 2px;font:inherit;font-size:15px;line-height:1.55;color:#111827}
.inline-form-actions{margin-top:8px;display:flex;align-items:center;justify-content:flex-end;gap:8px}
.status{position:fixed;left:50%;bottom:24px;z-index:80;transform:translateX(-50%);max-width:calc(100vw - 32px);margin:0;padding:11px 16px;border-radius:999px;background:#16191E;color:#fff;font-size:14px;font-weight:700;text-align:center;box-shadow:0 12px 32px rgba(22,25,30,.24);opacity:0;pointer-events:none;transition:opacity .18s}
.status.show{opacity:1}
.dialog{width:min(420px,calc(100vw - 32px));box-sizing:border-box;border:1px solid #E2E5EA;border-radius:8px;padding:0;background:#fff;color:#111827;box-shadow:0 20px 50px rgba(22,25,30,.25)}
.dialog::backdrop{background:rgba(22,25,30,.55)}
.dialog-inner{padding:24px}.dialog h2{margin:0;font-size:20px;letter-spacing:-.02em}
.dialog p{margin:12px 0 0;color:#4B5563;line-height:1.6}
.dialog textarea{width:100%;min-height:96px;margin-top:16px;padding:12px;border:1px solid #C9D0DA;border-radius:4px;font:inherit;resize:vertical}
.dialog-actions{margin-top:22px;display:flex;justify-content:flex-end;gap:10px}
.btn.delete-confirm{background:#B91C1C;border-color:#B91C1C;color:#fff}
[hidden]{display:none!important}
.body p{margin:0 0 .85em}.body p:last-child{margin-bottom:0}
.body h4{margin:1em 0 .45em;font-size:16px;color:#111827}.body pre{margin:14px 0;padding:14px;background:#16191E;color:#F2F4F7;border-radius:4px;overflow:auto;font-size:13px;line-height:1.6}.body code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}.body table{width:100%;border-collapse:collapse;margin:14px 0;font-size:14px}.body th,.body td{border:1px solid #C9D0DA;padding:8px 10px;text-align:left}.body th{background:#F8F9FB;font-weight:800}
.body h2{margin:1.2em 0 .55em;font-size:24px;line-height:1.3;color:#111827}.body h3{margin:1.1em 0 .5em;font-size:19px;color:#111827}
.body blockquote{margin:1em 0;border-left:3px solid #FF5500;padding:.35em 0 .35em 14px;color:#111827}
.body ul{margin:.8em 0;padding-left:1.5em;list-style:disc}.body ol{margin:.8em 0;padding-left:1.5em;list-style:decimal}.body li{margin:.3em 0}
.body a{color:#C2410C;font-weight:700;text-decoration:underline;text-underline-offset:3px}
.body img{display:block;max-width:100%;height:auto;margin:14px auto;border:1px solid #E2E5EA;background:#fff}
.body figure{margin:16px 0}.body figcaption{margin-top:6px;font-size:13px;color:#6B7280;text-align:center}
.body hr{margin:24px auto;width:72px;border:0;border-top:3px solid #111827}
.ms-video{position:relative;aspect-ratio:16/9;margin:16px 0;background:#111827;overflow:hidden}.ms-video iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.not-found{padding:32px 0}.not-found .body{margin-top:16px}.not-found .actions{margin-top:28px;display:flex;gap:10px;flex-wrap:wrap}
@media(min-width:1024px){
  .menu-button{display:none}.desktop-nav{display:flex}.mobile-nav{display:none}
  main{padding-top:42px}h1{font-size:32px}
}
@media(max-width:520px){
  main{padding-top:22px}.stats{width:100%;padding-left:48px}
  .comment.reply{margin-left:12px;padding-left:10px}
  .comment-form{padding:13px}
}
</style></head><body>
${headerHtml}
<script>
(() => {
  // 본문이 다 그려진 뒤에야 채우면 기본 프로필이 잠깐 보인다.
  // 헤더 바로 뒤에서 기기 캐시로 먼저 채운다.
  try {
    if (localStorage.getItem('ms_member') !== '1') return;
    const nickname = localStorage.getItem('ms_member_nickname') ?? '';
    const avatar = localStorage.getItem('ms_member_avatar') ?? '';
    const box = document.getElementById('header-profile-image');
    if (box && avatar.startsWith('/api/portal/profile-image?token=')) {
      box.textContent = nickname.trim().charAt(0).toUpperCase() || 'M';
      const img = document.createElement('img');
      img.src = avatar; img.alt = ''; img.decoding = 'sync';
      img.setAttribute('fetchpriority', 'high');
      img.addEventListener('error', () => img.remove());
      box.append(img);
    } else if (box && nickname) {
      box.textContent = nickname.trim().charAt(0).toUpperCase() || 'M';
    }
    const bell = document.getElementById('header-bell');
    if (bell) bell.href = '/settings/#notifications';
    const profile = document.getElementById('header-profile');
    if (profile) { profile.href = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/settings/'; profile.setAttribute('aria-label', nickname ? nickname + ' 프로필' : '회원 설정'); }
    const account = document.getElementById('drawer-account');
    if (account) { account.href = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/settings/'; account.textContent = nickname ? nickname + '님' : '회원 설정'; }
  } catch {}
})();
</script>
<main>
${post ? `<article>
  <div class="post-head">
    <div class="kicker-row">
      <span class="kicker">${esc(CAT[post.category] ?? '자유')}</span>
      ${post.game_slug ? `<a class="game-link" href="/games/${esc(post.game_slug)}/">${esc(displayGameName(post.game_slug, post.game_name))}</a>` : ''}
    </div>
    <h1>${esc(title)}</h1>
    <div class="kebab-wrap">
      <button class="kebab-button" id="post-menu-button" type="button" aria-label="게시글 메뉴" aria-haspopup="menu" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
      </button>
      <div class="kebab-menu" id="post-menu" role="menu" hidden>
        <span id="post-author-actions" hidden>
          <a id="post-edit" role="menuitem" href="/community/write/?edit=${id}">수정</a>
          <button class="danger" id="post-delete" type="button" role="menuitem">삭제</button>
        </span>
        <button id="report" type="button" role="menuitem">신고</button>
      </div>
    </div>
    <div class="post-meta">
      <div class="author-line">
        ${profileHref(post.author_nickname, post.author_id) ? `<a class="author-link" href="${profileHref(post.author_nickname, post.author_id)}" aria-label="${esc(post.author_nickname)} 프로필">${avatarHtml(post.author_nickname, post.author_profile_token)}</a>` : avatarHtml(post.author_nickname, post.author_profile_token)}
        <span class="author-text">${profileHref(post.author_nickname, post.author_id) ? `<a class="author-name" href="${profileHref(post.author_nickname, post.author_id)}"><strong>${esc(post.author_nickname)}</strong></a>` : `<strong>${esc(post.author_nickname)}</strong>`}<time>${esc(kstLabel(post.created_at))}</time></span>
      </div>
      <span class="stats"><span>조회 <strong>${Number(post.view_count ?? 0)}</strong></span><span>추천 <strong data-like-count>${Number(post.like_count ?? 0)}</strong></span><span>댓글 <strong>${comments.length}</strong></span></span>
    </div>
  </div>
  ${media.length && !(isRichBody(post.body) && renderBody(post.body).includes('/api/portal/media/'))
    ? `<div class="gallery-media">${media.map((item: any) => `<figure><img src="/api/portal/media/${esc(item.public_token)}" alt="${esc(post.title)}" ${item.width ? `width="${Number(item.width)}"` : ''} ${item.height ? `height="${Number(item.height)}"` : ''} loading="lazy" /></figure>`).join('')}</div>`
    : ''}
  <div class="body">${renderBody(post.body)}</div>
  <div class="recommend-zone">
    <button class="recommend-button" id="react" type="button" aria-pressed="false">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h3zm0 0 4.2-7.2c1.6 0 2.8 1.2 2.8 2.8L13.4 9H20a2 2 0 0 1 2 2.4l-1.2 7A2 2 0 0 1 18.8 20H7"/></svg>
      <span>추천</span><strong data-like-count>${Number(post.like_count ?? 0)}</strong>
    </button>
    <p class="recommend-note" id="recommend-note">마음에 들면 추천을 눌러주세요.</p>
  </div>
  <div class="post-bottom-row">
    <a class="list-link" href="/community/">← 목록으로</a>
    ${post.game_slug ? `<a class="list-link" href="/games/${esc(post.game_slug)}/board/">${esc(displayGameName(post.game_slug, post.game_name))} 게시판</a>` : ''}
  </div>
</article>
<p class="status" id="action-status" role="status" aria-live="polite"></p>
<dialog class="dialog" id="delete-dialog" aria-labelledby="delete-dialog-title" aria-describedby="delete-dialog-message">
  <div class="dialog-inner">
    <h2 id="delete-dialog-title">삭제할까요?</h2>
    <p id="delete-dialog-message"></p>
    <div class="dialog-actions"><button class="btn" id="delete-cancel" type="button">취소</button><button class="btn delete-confirm" id="delete-confirm" type="button">삭제</button></div>
  </div>
</dialog>
<dialog class="dialog" id="report-dialog" aria-labelledby="report-dialog-title">
  <form method="dialog" class="dialog-inner" id="report-form">
    <h2 id="report-dialog-title">게시글 신고</h2>
    <p>신고 사유를 적어주세요. 운영자가 확인합니다.</p>
    <label class="sr-only" for="report-reason">신고 사유</label>
    <textarea id="report-reason" maxlength="500" placeholder="신고 사유를 입력하세요"></textarea>
    <div class="dialog-actions"><button class="btn" id="report-cancel" type="button">취소</button><button class="btn primary" id="report-submit" type="submit" disabled>신고하기</button></div>
  </form>
</dialog>
<section class="comments" id="comments" aria-label="댓글">
  <div class="comments-head"><h2>댓글</h2><span>${comments.length}</span></div>
  <div id="comment-list">${commentHtml}</div>
  <form class="comment-form" id="comment-form">
    <div class="comment-form-top">
      <span class="avatar avatar-sm" id="comment-avatar" aria-hidden="true"><span>M</span></span>
      <label class="sr-only" for="comment-body">댓글</label>
      <textarea id="comment-body" maxlength="2000" rows="3" placeholder="댓글을 입력하세요"></textarea>
    </div>
    <div class="comment-form-actions">
      <span class="char-count" id="comment-count">0/2000</span>
      <button class="btn primary" id="comment-submit" type="submit" disabled>댓글 등록</button>
    </div>
  </form>
</section>
<script>
const postId = ${id};
const status = document.getElementById('action-status');
let statusTimer = 0;
function showStatus(message) {
  if (!message) return;
  status.textContent = message;
  status.classList.add('show');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => status.classList.remove('show'), 3200);
}
async function act(payload) {
  const res = await fetch('/api/portal/posts/' + postId, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401) { location.href = '/login/?next=' + encodeURIComponent(location.pathname); return null; }
  if (!res.ok) { showStatus(data?.error ?? '처리하지 못했습니다.'); return null; }
  return data;
}
function reloadToComments() {
  try { sessionStorage.setItem('ms-post-scroll', 'comments'); } catch {}
  location.reload();
}
try {
  if (sessionStorage.getItem('ms-post-scroll') === 'comments') {
    sessionStorage.removeItem('ms-post-scroll');
    requestAnimationFrame(() => document.getElementById('comments')?.scrollIntoView({ block: 'start' }));
  }
} catch {}

// 상단 메뉴와 로그인 표시를 사이트 공통 헤더와 맞춘다.
(() => {
  const drawer = document.getElementById('menu-drawer');
  const overlay = document.getElementById('menu-overlay');
  const openButton = document.getElementById('menu-open');
  const setMenu = (open) => {
    drawer.hidden = !open;
    overlay.hidden = !open;
    openButton.setAttribute('aria-expanded', String(open));
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) document.getElementById('menu-close').focus();
  };
  openButton.addEventListener('click', () => setMenu(true));
  document.getElementById('menu-close').addEventListener('click', () => setMenu(false));
  overlay.addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setMenu(false); });

  let member = false, nickname = '', avatar = '';
  try {
    member = localStorage.getItem('ms_member') === '1';
    nickname = localStorage.getItem('ms_member_nickname') ?? '';
    avatar = localStorage.getItem('ms_member_avatar') ?? '';
  } catch {}
  const initial = nickname.trim().charAt(0).toUpperCase() || 'M';
  const fillAvatar = (element) => {
    if (!element) return;
    // 헤더 바로 뒤 스크립트가 이미 같은 이미지를 넣었으면 그대로 둔다.
    const shown = element.querySelector('img')?.getAttribute('src') ?? '';
    if (avatar && shown === avatar) return;
    element.textContent = initial;
    if (avatar) {
      const img = document.createElement('img');
      img.src = avatar; img.alt = '';
      img.addEventListener('error', () => { element.textContent = initial; });
      element.append(img);
    } else {
      const span = document.createElement('span');
      span.textContent = initial;
      element.append(span);
    }
  };
  fillAvatar(document.getElementById('header-profile-image'));
  fillAvatar(document.getElementById('comment-avatar'));
  if (member) {
    document.getElementById('header-bell').href = '/settings/#notifications';
    const profile = document.getElementById('header-profile');
    profile.href = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/settings/';
    profile.setAttribute('aria-label', nickname ? nickname + ' 프로필' : '회원 설정');
    const account = document.getElementById('drawer-account');
    account.href = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/settings/';
    account.textContent = nickname ? nickname + '님' : '회원 설정';
  }
})();

// 점 세 개 메뉴
(() => {
  const button = document.getElementById('post-menu-button');
  const menu = document.getElementById('post-menu');
  const setOpen = (open) => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(menu.hidden);
  });
  menu.addEventListener('click', () => setOpen(false));
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !event.target.closest('.kebab-wrap')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
})();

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

const reactButton = document.getElementById('react');
function syncReaction(count, active) {
  document.querySelectorAll('[data-like-count]').forEach((el) => { el.textContent = String(count); });
  reactButton.classList.toggle('is-active', Boolean(active));
  reactButton.setAttribute('aria-pressed', String(Boolean(active)));
  document.getElementById('recommend-note').textContent = active
    ? '추천했습니다. 다시 누르면 취소됩니다.'
    : '마음에 들면 추천을 눌러주세요.';
}
reactButton.addEventListener('click', async () => {
  if (reactButton.disabled) return;
  reactButton.disabled = true;
  const data = await act({ action: 'reaction' });
  reactButton.disabled = false;
  if (data) {
    syncReaction(data.like_count, data.reacted);
    showStatus(data.reacted ? '추천했습니다.' : '추천을 취소했습니다.');
  }
});

const reportDialog = document.getElementById('report-dialog');
const reportReason = document.getElementById('report-reason');
const reportSubmit = document.getElementById('report-submit');
document.getElementById('report').addEventListener('click', () => {
  reportReason.value = '';
  reportSubmit.disabled = true;
  reportDialog.showModal();
  reportReason.focus();
});
reportReason.addEventListener('input', () => {
  reportSubmit.disabled = reportReason.value.trim().length < 2;
});
document.getElementById('report-cancel').addEventListener('click', () => reportDialog.close());
document.getElementById('report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const reason = reportReason.value.trim();
  if (reason.length < 2) return;
  reportSubmit.disabled = true;
  reportSubmit.textContent = '접수 중';
  const data = await act({ action: 'report', reason });
  reportSubmit.textContent = '신고하기';
  if (data) {
    reportDialog.close();
    showStatus(data.message);
  } else {
    reportSubmit.disabled = false;
  }
});

async function loadAuthorActions() {
  try {
    const res = await fetch('/api/portal/posts/' + postId, { credentials: 'same-origin' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.post?.is_author) {
      document.getElementById('post-author-actions').hidden = false;
      document.getElementById('report').hidden = true;
      document.getElementById('recommend-note').textContent = '내 글은 추천할 수 없습니다.';
    }
    syncReaction(data.post?.like_count ?? 0, data.post?.reacted_by_me);
    const mine = new Set((data.comments ?? []).filter((c) => c.is_author).map((c) => Number(c.id)));
    document.querySelectorAll('[data-comment-id]').forEach((article) => {
      if (mine.has(Number(article.dataset.commentId))) {
        article.querySelector('[data-comment-actions]').hidden = false;
      }
    });
  } catch {}
}
loadAuthorActions();

document.getElementById('post-delete').addEventListener('click', async () => {
  if (!await askDelete('게시글 삭제', '이 글을 삭제할까요? 삭제한 글은 되돌릴 수 없습니다.')) return;
  const data = await act({ action: 'delete' });
  if (data) location.href = '/community/';
});

function bindCountedTextarea(textarea, counter, submit) {
  const sync = () => {
    if (counter) counter.textContent = textarea.value.length + '/2000';
    if (submit) submit.disabled = !textarea.value.trim();
  };
  textarea.addEventListener('input', sync);
  sync();
  return sync;
}
const commentBody = document.getElementById('comment-body');
const commentSubmit = document.getElementById('comment-submit');
bindCountedTextarea(commentBody, document.getElementById('comment-count'), commentSubmit);
document.getElementById('comment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = commentBody.value.trim();
  if (!body || commentSubmit.disabled) return;
  commentSubmit.disabled = true;
  commentSubmit.textContent = '등록 중';
  const data = await act({ action: 'comment', body });
  if (data) reloadToComments();
  else {
    commentSubmit.disabled = false;
    commentSubmit.textContent = '댓글 등록';
  }
});

document.querySelectorAll('[data-comment-id]').forEach((article) => {
  const commentId = Number(article.dataset.commentId);
  const parentId = Number(article.querySelector('[data-parent-id]').value);
  const actions = article.querySelector('[data-comment-actions]');
  const editForm = article.querySelector('[data-comment-edit-form]');
  const editTextarea = article.querySelector('[data-comment-edit-body]');
  const editSubmit = editForm.querySelector('[data-submit]');
  const syncEdit = bindCountedTextarea(editTextarea, editForm.querySelector('[data-char-count]'), editSubmit);
  const replyForm = article.querySelector('[data-reply-form]');
  const replyTextarea = replyForm.querySelector('textarea');
  const replySubmit = replyForm.querySelector('[data-submit]');
  bindCountedTextarea(replyTextarea, replyForm.querySelector('[data-char-count]'), replySubmit);

  article.querySelector('[data-reply-open]').addEventListener('click', () => {
    const open = replyForm.hidden;
    document.querySelectorAll('[data-reply-form]').forEach((form) => { form.hidden = true; });
    replyForm.hidden = !open;
    if (open) replyTextarea.focus();
  });
  article.querySelector('[data-reply-cancel]').addEventListener('click', () => {
    replyForm.hidden = true;
  });
  replyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = replyTextarea.value.trim();
    if (!body || replySubmit.disabled) return;
    replySubmit.disabled = true;
    replySubmit.textContent = '등록 중';
    const data = await act({ action: 'comment', body, parentId });
    if (data) reloadToComments();
    else {
      replySubmit.disabled = false;
      replySubmit.textContent = '답글 등록';
    }
  });

  article.querySelector('[data-comment-edit]').addEventListener('click', () => {
    editTextarea.value = article.querySelector('[data-comment-body]').innerText.trim();
    syncEdit();
    actions.hidden = true;
    replyForm.hidden = true;
    editForm.hidden = false;
    editTextarea.focus();
  });
  article.querySelector('[data-comment-edit-cancel]').addEventListener('click', () => {
    editForm.hidden = true;
    actions.hidden = false;
  });
  editForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = editTextarea.value.trim();
    if (!body || editSubmit.disabled) return;
    editSubmit.disabled = true;
    editSubmit.textContent = '저장 중';
    const data = await act({ action: 'edit-comment', commentId, body });
    if (data) reloadToComments();
    else {
      editSubmit.disabled = false;
      editSubmit.textContent = '저장';
    }
  });
  article.querySelector('[data-comment-delete]').addEventListener('click', async () => {
    if (!await askDelete('댓글 삭제', '이 댓글을 삭제할까요? 삭제한 댓글은 되돌릴 수 없습니다.')) return;
    const data = await act({ action: 'delete-comment', commentId });
    if (data) reloadToComments();
  });
});
</script>` : `<div class="not-found">
  <p class="kicker">커뮤니티</p>
  <h1>${esc(title)}</h1>
  <p class="body">삭제됐거나 아직 열리지 않은 게시글입니다. 커뮤니티 목록에서 다른 게시글을 확인해 보세요.</p>
  <div class="actions"><a class="btn primary" href="/community/">커뮤니티로 이동</a><a class="btn" href="/games/">게임 목록 보기</a></div>
</div>
<script>
(() => {
  const drawer = document.getElementById('menu-drawer');
  const overlay = document.getElementById('menu-overlay');
  const openButton = document.getElementById('menu-open');
  const setMenu = (open) => {
    drawer.hidden = !open; overlay.hidden = !open;
    openButton.setAttribute('aria-expanded', String(open));
    document.body.style.overflow = open ? 'hidden' : '';
  };
  openButton.addEventListener('click', () => setMenu(true));
  document.getElementById('menu-close').addEventListener('click', () => setMenu(false));
  overlay.addEventListener('click', () => setMenu(false));
  try {
    if (localStorage.getItem('ms_member') === '1') {
      document.getElementById('header-bell').href = '/settings/#notifications';
      const nickname = localStorage.getItem('ms_member_nickname') ?? '';
      const ownProfile = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/settings/';
      document.getElementById('header-profile').href = ownProfile;
      document.getElementById('drawer-account').href = ownProfile;
      document.getElementById('drawer-account').textContent = nickname ? nickname + '님' : '회원 설정';
      const avatar = localStorage.getItem('ms_member_avatar') ?? '';
      const box = document.getElementById('header-profile-image');
      if (avatar && box.querySelector('img')?.getAttribute('src') !== avatar) { box.textContent = nickname.trim().charAt(0).toUpperCase() || 'M'; const img = document.createElement('img'); img.src = avatar; img.alt = ''; img.decoding = 'sync'; img.addEventListener('error', () => img.remove()); box.append(img); }
      else if (nickname) box.textContent = nickname.trim().charAt(0).toUpperCase();
    }
  } catch {}
})();
</script>`}
</main></body></html>`;
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  if (post) headers.append('set-cookie', `ms_view_${id}=1; Path=/community/posts/${id}/; Max-Age=86400; SameSite=Lax`);
  return new Response(html, { status: post ? 200 : 404, headers });
}
