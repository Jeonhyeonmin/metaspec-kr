// 회원 프로필(소개) SSR. 닉네임으로 Supabase 원본을 찾고 활동은 D1 실제
// 집계만 보여준다. 이메일·연령·동의 같은 개인정보는 어떤 경우에도 넣지 않는다.
// 본인에게는 소개·링크·커버를 꾸미는 편집과 설정 진입을 보여준다.
import { supabaseJson, type AuthEnv } from '../api/auth/_lib';
import {
  dateLabel, displayGameName, ensurePortalSchema, portalOpen,
  PROFILE_COVER_STYLES, type PortalEnv,
} from '../api/portal/_lib';

type Env = AuthEnv & PortalEnv;

const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
));

const COVER_LABELS: Record<string, string> = {
  charcoal: '차콜', orange: '오렌지', gray: '그레이', green: '그린', blue: '블루', plum: '플럼',
};

function shell(title: string, body: string, status = 200): Response {
  return new Response(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>${esc(title)} | 메타스펙</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f2f4f7;color:#16191e;font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  a{color:inherit}
  .site-header{background:#16191e;color:#fff;position:sticky;top:0;z-index:20}
  .header-inner{max-width:1080px;margin:0 auto;padding:0 16px;height:56px;display:flex;align-items:center;gap:20px}
  .brand{display:flex;align-items:center;gap:8px;text-decoration:none;font-weight:900;letter-spacing:.02em;font-size:18px}
  .desktop-nav{display:flex;gap:18px;font-size:15px;font-weight:700}
  .desktop-nav a{color:#b6bec9;text-decoration:none;padding:6px 0}
  .desktop-nav a:hover{color:#fff}
  .header-actions{margin-left:auto;display:flex;align-items:center;gap:4px}
  .icon-button{width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center;color:#fff;text-decoration:none}
  .icon-button svg{width:19px;height:19px}
  .header-profile{width:40px;height:40px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
  .header-profile span{position:relative;width:32px;height:32px;border-radius:999px;background:#2a303a;box-shadow:inset 0 0 0 1px #3a424e;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;overflow:hidden}
  .header-profile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .mobile-nav{display:none}
  @media (max-width:760px){
    .desktop-nav{display:none}
    .mobile-nav{display:flex;gap:18px;overflow-x:auto;padding:0 16px 10px;font-size:15px;font-weight:700;scrollbar-width:none}
    .mobile-nav::-webkit-scrollbar{display:none}
    .mobile-nav a{color:#b6bec9;text-decoration:none;white-space:nowrap}
  }
  main{max-width:760px;margin:0 auto;padding:0 16px 72px}
  .cover{height:132px;margin:0 -16px;position:relative;overflow:hidden}
  .cover-charcoal{background:linear-gradient(120deg,#16191e 55%,#2a303a)}
  .cover-orange{background:linear-gradient(120deg,#c73e00,#ff5500 70%)}
  .cover-gray{background:linear-gradient(120deg,#6b7280,#a8b0bc)}
  .cover-green{background:linear-gradient(120deg,#14532d,#22c55e 130%)}
  .cover-blue{background:linear-gradient(120deg,#1e3a5f,#3b82f6 130%)}
  .cover-plum{background:linear-gradient(120deg,#3b1d4e,#8b5cf6 130%)}
  .cover::after{content:"";position:absolute;right:-30px;top:-40px;width:190px;height:190px;border:26px solid rgba(255,255,255,.14);transform:rotate(18deg)}
  .profile-head{display:flex;gap:16px;align-items:flex-end;margin-top:-40px;position:relative;z-index:2}
  .avatar{position:relative;width:88px;height:88px;flex:none;border-radius:999px;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:800;overflow:hidden;box-shadow:0 0 0 4px #f2f4f7}
  .avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .profile-title{min-width:0;padding-bottom:2px}
  h1{font-size:27px;letter-spacing:-.03em;margin:0;word-break:break-all;line-height:1.2}
  .joined{color:#6b7280;font-size:13px;margin:3px 0 0}
  .bio{margin:16px 0 0;font-size:15px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
  .bio-empty{color:#8a94a3}
  .profile-link{display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:14px;font-weight:700;color:#c73e00;text-decoration:none;word-break:break-all}
  .profile-link:hover{text-decoration:underline}
  .owner-tools{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border:1px solid #d5dae1;background:#fff;color:#16191e;font-size:14px;font-weight:800;text-decoration:none;cursor:pointer;font-family:inherit}
  .btn.primary{background:#ff5500;border-color:#ff5500;color:#fff}
  .btn[disabled]{opacity:.55;cursor:default}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:22px 0 0}
  .stat{background:#fff;border:1px solid #e2e5ea;padding:14px 16px}
  .stat dt{font-size:13px;color:#6b7280}.stat dd{margin:3px 0 0;font-size:21px;font-weight:800;font-variant-numeric:tabular-nums}
  h2{font-size:17px;margin:30px 0 10px;letter-spacing:-.02em}
  .chips{display:flex;flex-wrap:wrap;gap:6px}
  .chip{display:inline-flex;padding:6px 10px;background:#fff;border:1px solid #e2e5ea;font-size:13px;font-weight:700;text-decoration:none}
  .chip:hover{border-color:#ff5500;color:#c73e00}
  .tabs{display:flex;gap:22px;border-bottom:1px solid #d5dae1;margin-top:30px}
  .tab{border:0;background:none;padding:10px 2px;font-size:15px;font-weight:800;color:#6b7280;cursor:pointer;font-family:inherit;border-bottom:2px solid transparent;margin-bottom:-1px}
  .tab[aria-selected="true"]{color:#16191e;border-bottom-color:#ff5500}
  ul.list{list-style:none;margin:0;padding:0}
  .item{padding:14px 2px;border-bottom:1px solid #e2e5ea}
  .item a.title{font-weight:700;text-decoration:none;font-size:15px;line-height:1.45}
  .item a.title:hover{color:#c73e00}
  .meta{color:#6b7280;font-size:13px;margin-top:4px;display:flex;flex-wrap:wrap;gap:10px}
  .comment-body{margin:5px 0 0;font-size:14px;line-height:1.6;color:#333a45;word-break:break-word}
  .empty{padding:26px 2px;color:#6b7280;font-size:14px}
  .edit-panel{background:#fff;border:1px solid #e2e5ea;padding:18px;margin-top:16px}
  .edit-panel h2{margin:0 0 4px}
  .field{margin-top:16px}
  .field label{display:block;font-size:13px;font-weight:800;margin-bottom:6px}
  .field textarea,.field input[type="url"],.field input[type="text"]{width:100%;border:1px solid #d5dae1;padding:10px 12px;font-size:15px;font-family:inherit;background:#fff;color:#16191e}
  .field textarea{resize:vertical;min-height:84px;line-height:1.6}
  .hint{font-size:12px;color:#8a94a3;margin-top:5px}
  .swatches{display:flex;flex-wrap:wrap;gap:8px}
  .swatch{position:relative;cursor:pointer}
  .swatch input{position:absolute;opacity:0;inset:0;cursor:pointer}
  .swatch span{display:block;width:44px;height:32px;border:2px solid transparent}
  .swatch input:checked + span{border-color:#16191e;box-shadow:0 0 0 2px #fff inset}
  .swatch input:focus-visible + span{outline:2px solid #ff5500;outline-offset:2px}
  .edit-actions{display:flex;gap:8px;margin-top:18px}
  .status{font-size:14px;margin-top:12px}
  .status.error{color:#b91c1c}
  .simple{padding-top:40px}
  .kicker{font-size:12px;font-weight:800;letter-spacing:.08em;color:#ff5500;text-transform:uppercase}
  footer{max-width:760px;margin:0 auto;padding:24px 16px 40px;border-top:1px solid #e2e5ea;color:#8a94a3;font-size:13px;display:flex;flex-wrap:wrap;gap:14px}
  footer a{text-decoration:none;font-weight:700}
</style></head><body>
<header class="site-header">
  <div class="header-inner">
    <a class="brand" href="/" aria-label="METASPEC 메타스펙 홈">
      <svg width="32" height="25" viewBox="0 0 36 28" aria-hidden="true"><path d="M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z" fill="currentColor"/><rect x="30" y="0" width="5" height="10" fill="#FF5500"/></svg>
      <span>METASPEC</span>
    </a>
    <nav class="desktop-nav" aria-label="카테고리">
      <a href="/">홈</a><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a><a href="/community/">커뮤니티</a>
    </nav>
    <div class="header-actions">
      <a class="icon-button" href="/search/" aria-label="검색"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></a>
      <a class="icon-button" id="header-bell" href="/login/?next=%2Fsettings%2F%23notifications" aria-label="알림"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg></a>
      <a class="header-profile" id="header-profile" href="/login/" aria-label="로그인"><span id="header-profile-image">M</span></a>
    </div>
  </div>
  <nav class="mobile-nav" aria-label="핵심 메뉴">
    <a href="/">홈</a><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a><a href="/community/">커뮤니티</a>
  </nav>
</header>
<main>${body}</main>
<footer>
  <a href="/about/">사이트 소개</a><a href="/privacy/">개인정보처리방침</a><a href="/terms/">이용약관</a><a href="/contact/">문의하기</a>
</footer>
<script>
  // 캐시된 닉네임·프로필로 헤더를 먼저 채운다. 프로필 아이콘은 설정이 아니라
  // 내 소개 페이지로 간다. 설정은 소개 페이지 안에서 따로 들어간다.
  (() => {
    let nickname = '', avatar = '';
    try {
      nickname = localStorage.getItem('ms_member_nickname') ?? '';
      avatar = localStorage.getItem('ms_member_avatar') ?? '';
    } catch {}
    if (!nickname) return;
    const profile = document.getElementById('header-profile');
    const box = document.getElementById('header-profile-image');
    const bell = document.getElementById('header-bell');
    if (bell) bell.href = '/settings/#notifications';
    if (profile) { profile.href = '/profile/' + encodeURIComponent(nickname) + '/'; profile.setAttribute('aria-label', nickname + ' 프로필'); }
    if (box) {
      box.textContent = nickname.trim().charAt(0).toUpperCase() || 'M';
      if (/^\\/api\\/portal\\/profile-image\\?token=[0-9a-f-]{36}$/i.test(avatar)) {
        const img = document.createElement('img');
        img.src = avatar; img.alt = ''; img.decoding = 'sync';
        img.addEventListener('error', () => img.remove());
        box.appendChild(img);
      }
    }
  })();
</script>
</body></html>`, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'self'",
    },
  });
}

const CAT: Record<string, string> = {
  free: '자유', question: '질문', guide: '공략', discussion: '토론', info: '정보', gallery: '자유',
};

export async function onRequestGet(context: { request: Request; env: Env; params: any }): Promise<Response> {
  const env = context.env;
  let username = '';
  try { username = decodeURIComponent(String(context.params?.username ?? '')).trim(); } catch { username = ''; }
  if (!/^[가-힣a-zA-Z0-9_]{2,12}$/.test(username)) {
    return shell('회원 프로필', '<div class="simple"><p class="kicker">Member Profile</p><h1>회원을 찾을 수 없습니다</h1></div>', 404);
  }
  if (!portalOpen(env)) {
    return shell('회원 프로필', `<div class="simple"><p class="kicker">Member Profile</p><h1>${esc(username)}</h1><p class="joined">회원 소개와 작성 글, 댓글이 여기에 표시됩니다.</p></div>`);
  }
  if (!(await ensurePortalSchema(env))) {
    return shell('회원 프로필', '<div class="simple"><p class="kicker">Member Profile</p><h1>프로필을 불러오지 못했습니다</h1><p class="joined">잠시 뒤 다시 시도하세요.</p></div>', 503);
  }
  // 닉네임 키로 원본 프로필을 찾는다. 제재·탈퇴 회원은 공개하지 않는다.
  // select에는 공개 가능한 열만 넣는다(이메일·연령·동의 제외).
  const profileResult = await supabaseJson(
    env,
    `/rest/v1/profiles?nickname_key=eq.${encodeURIComponent(username.toLowerCase())}&select=id,nickname,status,created_at`,
    { serviceRole: true },
  ).catch(() => null);
  if (!profileResult || profileResult.status >= 300) {
    return shell('회원 프로필', '<div class="simple"><p class="kicker">Member Profile</p><h1>프로필을 불러오지 못했습니다</h1><p class="joined">잠시 뒤 다시 시도하세요.</p></div>', 503);
  }
  const profile = Array.isArray(profileResult.data) ? profileResult.data[0] : null;
  if (!profile || profile.status !== 'active') {
    return shell('회원 프로필', '<div class="simple"><p class="kicker">Member Profile</p><h1>회원을 찾을 수 없습니다</h1></div>', 404);
  }
  const userId = String(profile.id);
  const nickname = String(profile.nickname);
  const [counts, publicProfile, avatarRow, posts, comments, interests] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published') AS posts,
         (SELECT COUNT(*) FROM portal_comments WHERE author_id = ? AND status = 'published') AS comments,
         (SELECT COUNT(*) FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
           WHERE p.author_id = ? AND p.status = 'published') AS likes`,
    ).bind(userId, userId, userId).first().catch(() => null),
    env.DB.prepare('SELECT bio, link_url, link_label, cover_style FROM member_public_profiles WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare('SELECT public_token FROM member_profile_images WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare(
      `SELECT p.id, p.title, p.category, p.game_slug, p.game_name, p.view_count, p.created_at,
         (SELECT COUNT(*) FROM portal_comments c WHERE c.post_id = p.id AND c.status = 'published') AS comment_count,
         (SELECT COUNT(*) FROM portal_reactions r WHERE r.post_id = p.id) AS like_count
       FROM portal_posts p
       WHERE p.author_id = ? AND p.status = 'published' ORDER BY p.id DESC LIMIT 20`,
    ).bind(userId).all().catch(() => null),
    env.DB.prepare(
      `SELECT c.post_id, c.body, c.created_at, p.title AS post_title
       FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
       WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published'
       ORDER BY c.id DESC LIMIT 20`,
    ).bind(userId).all().catch(() => null),
    env.DB.prepare(
      `SELECT game_slug, game_name FROM member_interest_games
       WHERE user_id = ? ORDER BY updated_at DESC LIMIT 12`,
    ).bind(userId).all().catch(() => null),
  ]);

  const bio = String(publicProfile?.bio ?? '');
  const linkUrl = String(publicProfile?.link_url ?? '');
  const linkLabel = String(publicProfile?.link_label ?? '');
  const coverStyle = (PROFILE_COVER_STYLES as readonly string[]).includes(String(publicProfile?.cover_style))
    ? String(publicProfile.cover_style)
    : 'charcoal';
  const avatarToken = /^[0-9a-f-]{36}$/i.test(String(avatarRow?.public_token ?? ''))
    ? String(avatarRow.public_token)
    : '';
  const joined = profile.created_at ? String(profile.created_at).slice(0, 10).replaceAll('-', '.') : '';

  const postItems = (posts?.results ?? []).map((post: any) => {
    const gameName = displayGameName(post.game_slug, post.game_name);
    return `<li class="item">
      <a class="title" href="/community/posts/${Number(post.id)}/">${esc(post.title)}</a>
      <p class="meta"><span>${esc(CAT[String(post.category)] ?? '자유')}</span>${gameName ? `<span>${esc(gameName)}</span>` : ''}<span>${esc(dateLabel(post.created_at))}</span><span>댓글 ${Number(post.comment_count ?? 0)}</span><span>추천 ${Number(post.like_count ?? 0)}</span><span>조회 ${Number(post.view_count ?? 0)}</span></p>
    </li>`;
  }).join('');
  const commentItems = (comments?.results ?? []).map((comment: any) => `
    <li class="item">
      <a class="title" href="/community/posts/${Number(comment.post_id)}/">${esc(comment.post_title)}</a>
      <p class="comment-body">${esc(String(comment.body).replace(/\s+/g, ' ').slice(0, 200))}</p>
      <p class="meta"><span>${esc(dateLabel(comment.created_at))}</span></p>
    </li>`).join('');
  const interestItems = (interests?.results ?? []).map((item: any) => {
    const slug = String(item.game_slug ?? '');
    const name = displayGameName(slug, item.game_name);
    if (!slug || !name) return '';
    return `<a class="chip" href="/games/${encodeURIComponent(slug)}/">${esc(name)}</a>`;
  }).join('');

  const swatches = PROFILE_COVER_STYLES.map((style) => `
    <label class="swatch" title="${esc(COVER_LABELS[style])}">
      <input type="radio" name="cover_style" value="${style}"${style === coverStyle ? ' checked' : ''} />
      <span class="cover-${style}" aria-label="${esc(COVER_LABELS[style])}"></span>
    </label>`).join('');

  return shell(nickname, `
    <div class="cover cover-${coverStyle}" id="profile-cover" aria-hidden="true"></div>
    <div class="profile-head">
      <span class="avatar" aria-hidden="true">${avatarToken
        ? `<img src="/api/portal/profile-image?token=${avatarToken}" alt="" onerror="this.remove()" /><span>${esc(nickname.charAt(0).toUpperCase() || 'M')}</span>`
        : esc(nickname.charAt(0).toUpperCase() || 'M')}</span>
      <div class="profile-title">
        <h1>${esc(nickname)}</h1>
        ${joined ? `<p class="joined">${esc(joined)} 가입</p>` : ''}
      </div>
    </div>
    <p class="bio${bio ? '' : ' bio-empty'}" id="profile-bio">${bio ? esc(bio) : '아직 소개가 없습니다.'}</p>
    <p id="profile-link-wrap"${linkUrl ? '' : ' hidden'}>
      <a class="profile-link" id="profile-link" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer nofollow">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
        <span id="profile-link-label">${esc(linkLabel || linkUrl)}</span>
      </a>
    </p>
    <div class="owner-tools" id="owner-tools" hidden>
      <button type="button" class="btn primary" id="profile-edit-open" aria-expanded="false">프로필 꾸미기</button>
      <a class="btn" href="/settings/">설정</a>
      <a class="btn" href="/community/write/">글쓰기</a>
    </div>
    <form class="edit-panel" id="profile-edit" hidden>
      <h2>프로필 꾸미기</h2>
      <p class="joined">소개와 링크, 커버 색은 다른 회원에게 공개됩니다. 프로필 이미지는 설정에서 바꿀 수 있습니다.</p>
      <div class="field">
        <label for="edit-bio">소개</label>
        <textarea id="edit-bio" maxlength="300" placeholder="어떤 게임을 좋아하는지, 무엇을 주로 쓰는지 적어 보세요.">${esc(bio)}</textarea>
        <p class="hint"><span id="edit-bio-count">${bio.length}</span>/300</p>
      </div>
      <div class="field">
        <label for="edit-link-url">링크</label>
        <input id="edit-link-url" type="url" maxlength="200" placeholder="https://example.com" value="${esc(linkUrl)}" />
      </div>
      <div class="field">
        <label for="edit-link-label">링크 이름</label>
        <input id="edit-link-label" type="text" maxlength="30" placeholder="블로그, 유튜브 등" value="${esc(linkLabel)}" />
      </div>
      <div class="field">
        <label>커버 색</label>
        <div class="swatches">${swatches}</div>
      </div>
      <div class="edit-actions">
        <button type="submit" class="btn primary" id="profile-edit-save">저장</button>
        <button type="button" class="btn" id="profile-edit-cancel">취소</button>
      </div>
      <p class="status" id="profile-edit-status" role="status" aria-live="polite" hidden></p>
    </form>
    <dl class="stats" aria-label="활동 요약">
      <div class="stat"><dt>작성 글</dt><dd>${Number(counts?.posts ?? 0)}</dd></div>
      <div class="stat"><dt>작성 댓글</dt><dd>${Number(counts?.comments ?? 0)}</dd></div>
      <div class="stat"><dt>받은 추천</dt><dd>${Number(counts?.likes ?? 0)}</dd></div>
    </dl>
    ${interestItems ? `<h2>관심 게임</h2><div class="chips">${interestItems}</div>` : ''}
    <div class="tabs" role="tablist" aria-label="활동">
      <button type="button" class="tab" role="tab" id="tab-posts" aria-selected="true" aria-controls="panel-posts">작성 글</button>
      <button type="button" class="tab" role="tab" id="tab-comments" aria-selected="false" aria-controls="panel-comments">작성 댓글</button>
    </div>
    <section id="panel-posts" role="tabpanel" aria-labelledby="tab-posts">
      ${postItems ? `<ul class="list">${postItems}</ul>` : '<div class="empty">아직 작성한 글이 없습니다.</div>'}
    </section>
    <section id="panel-comments" role="tabpanel" aria-labelledby="tab-comments" hidden>
      ${commentItems ? `<ul class="list">${commentItems}</ul>` : '<div class="empty">아직 작성한 댓글이 없습니다.</div>'}
    </section>
    <script>
      (() => {
        const nickname = ${JSON.stringify(nickname)};
        const tabPosts = document.getElementById('tab-posts');
        const tabComments = document.getElementById('tab-comments');
        const panelPosts = document.getElementById('panel-posts');
        const panelComments = document.getElementById('panel-comments');
        const showTab = (comments) => {
          tabPosts.setAttribute('aria-selected', String(!comments));
          tabComments.setAttribute('aria-selected', String(comments));
          panelPosts.hidden = comments;
          panelComments.hidden = !comments;
        };
        tabPosts.addEventListener('click', () => { showTab(false); history.replaceState(null, '', location.pathname); });
        tabComments.addEventListener('click', () => { showTab(true); history.replaceState(null, '', '#comments'); });
        if (location.hash === '#comments') showTab(true);

        // 본인 확인은 세션으로 한다. 남의 프로필에서는 편집 도구가 열리지 않는다.
        fetch('/api/auth/session', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data?.user?.nickname !== nickname) return;
            document.getElementById('owner-tools').hidden = false;
          })
          .catch(() => {});

        const form = document.getElementById('profile-edit');
        const openButton = document.getElementById('profile-edit-open');
        const bioInput = document.getElementById('edit-bio');
        const bioCount = document.getElementById('edit-bio-count');
        bioInput.addEventListener('input', () => { bioCount.textContent = String(bioInput.value.length); });
        openButton.addEventListener('click', () => {
          form.hidden = !form.hidden;
          openButton.setAttribute('aria-expanded', String(!form.hidden));
          if (!form.hidden) bioInput.focus();
        });
        document.getElementById('profile-edit-cancel').addEventListener('click', () => {
          form.hidden = true;
          openButton.setAttribute('aria-expanded', 'false');
        });
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const save = document.getElementById('profile-edit-save');
          const status = document.getElementById('profile-edit-status');
          if (save.disabled) return;
          save.disabled = true;
          save.textContent = '저장 중...';
          status.hidden = true;
          status.classList.remove('error');
          const cover = form.querySelector('input[name="cover_style"]:checked')?.value ?? 'charcoal';
          const res = await fetch('/api/portal/member-profile', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              bio: bioInput.value,
              link_url: document.getElementById('edit-link-url').value,
              link_label: document.getElementById('edit-link-label').value,
              cover_style: cover,
            }),
          }).catch(() => null);
          const data = res ? await res.json().catch(() => null) : null;
          save.disabled = false;
          save.textContent = '저장';
          if (!res?.ok || !data?.ok) {
            status.textContent = data?.error ?? '저장하지 못했습니다. 잠시 뒤 다시 시도하세요.';
            status.classList.add('error');
            status.hidden = false;
            return;
          }
          const bioEl = document.getElementById('profile-bio');
          bioEl.textContent = data.bio || '아직 소개가 없습니다.';
          bioEl.classList.toggle('bio-empty', !data.bio);
          const wrap = document.getElementById('profile-link-wrap');
          const link = document.getElementById('profile-link');
          wrap.hidden = !data.link_url;
          if (data.link_url) {
            link.href = data.link_url;
            document.getElementById('profile-link-label').textContent = data.link_label || data.link_url;
          }
          document.getElementById('profile-cover').className = 'cover cover-' + data.cover_style;
          status.textContent = data.message ?? '프로필을 저장했습니다.';
          status.hidden = false;
        });
      })();
    </script>`);
}
