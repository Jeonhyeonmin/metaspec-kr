// 회원 프로필(소개) SSR. 닉네임으로 Supabase 원본을 찾고 활동은 D1 실제
// 집계만 보여준다. 이메일·연령·동의 같은 개인정보는 어떤 경우에도 넣지 않는다.
// 본인에게는 소개·링크·커버를 꾸미는 편집과 설정 진입을 보여준다.
import { supabaseJson, type AuthEnv } from '../api/auth/_lib';
import {
  dateLabel, displayGameName, ensurePortalSchema, portalOpen,
  PROFILE_COVER_STYLES, type PortalEnv,
} from '../api/portal/_lib';
import { siteFooter, siteHeader, siteShellHead, siteShellScript, SITE_SHELL_CSS } from '../_site-shell';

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
${siteShellHead()}
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f2f4f7;color:#16191e;font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif}
  a{color:inherit}
${SITE_SHELL_CSS}
  main{width:100%;max-width:1240px;margin:0 auto;padding:20px 16px 8px}
  [hidden]{display:none!important}
  /* 프로필 카드: 배너와 본문을 한 장으로 묶고, 아바타만 배너에 겹친다.
     닉네임은 흰 본문 위에 있어 배너 색과 상관없이 읽힌다. */
  .profile-card{background:#fff;border:1px solid #e2e5ea;border-radius:4px}
  .cover{height:150px;position:relative;overflow:hidden;border-radius:4px 4px 0 0}
  .cover-charcoal{background:linear-gradient(120deg,#16191e 55%,#2a303a)}
  .cover-orange{background:linear-gradient(120deg,#c73e00,#ff5500 70%)}
  .cover-gray{background:linear-gradient(120deg,#6b7280,#a8b0bc)}
  .cover-green{background:linear-gradient(120deg,#14532d,#22c55e 130%)}
  .cover-blue{background:linear-gradient(120deg,#1e3a5f,#3b82f6 130%)}
  .cover-plum{background:linear-gradient(120deg,#3b1d4e,#8b5cf6 130%)}
  .cover::after{content:"";position:absolute;right:-30px;top:-40px;width:190px;height:190px;border:26px solid rgba(255,255,255,.14);transform:rotate(18deg);pointer-events:none}
  .cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .cover.has-image::after{display:none}
  .profile-body{padding:0 20px 22px}
  .profile-head{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:flex-end;position:relative;z-index:2}
  .avatar{position:relative;width:88px;height:88px;flex:none;margin-top:-40px;border-radius:999px;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:800;overflow:hidden;box-shadow:0 0 0 4px #fff}
  .avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .profile-title{min-width:0;padding-bottom:2px}
  h1{font-size:26px;letter-spacing:-.03em;margin:0;word-break:break-all;line-height:1.2}
  .joined{color:#6b7280;font-size:13px;margin:4px 0 0}
  .owner-tools{display:flex;gap:8px;width:100%;margin-top:10px}
  .owner-tools .btn{flex:1}
  .bio{margin:18px 0 0;font-size:15px;line-height:1.65;white-space:pre-wrap;word-break:break-word;max-width:760px}
  .bio-empty{color:#8a94a3}
  #profile-link-wrap{margin:10px 0 0}
  .profile-link{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:700;color:#c73e00;text-decoration:none;word-break:break-all}
  .profile-link:hover{text-decoration:underline}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 18px;border:1px solid #d5dae1;border-radius:4px;background:#fff;color:#16191e;font-size:14px;font-weight:800;text-decoration:none;cursor:pointer;font-family:inherit}
  .btn:hover{border-color:#a8b0bc}
  .btn.primary{background:#ff5500;border-color:#ff5500;color:#fff}
  .btn.primary:hover{background:#e64c00;border-color:#e64c00}
  .btn[disabled]{opacity:.55;cursor:default}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);margin:22px 0 0;padding-top:18px;border-top:1px solid #e2e5ea}
  .stat{text-align:center}
  .stat + .stat{border-left:1px solid #e2e5ea}
  .stat dt{font-size:13px;color:#6b7280}
  .stat dd{margin:2px 0 0;font-size:22px;font-weight:800;font-variant-numeric:tabular-nums}
  .activity-card{background:#fff;border:1px solid #e2e5ea;border-radius:4px;margin-top:16px;padding:6px 20px 14px}
  h2{font-size:17px;margin:22px 0 10px;letter-spacing:-.02em}
  .chips{display:flex;flex-wrap:wrap;gap:6px}
  .chip{display:inline-flex;padding:7px 11px;background:#f2f4f7;border-radius:4px;font-size:13px;font-weight:700;text-decoration:none}
  .chip:hover{background:#ffe9dd;color:#c73e00}
  .tabs{display:flex;gap:22px;border-bottom:1px solid #d5dae1;margin-top:24px}
  .activity-card > .tabs:first-child{margin-top:14px}
  .tab{border:0;background:none;padding:10px 2px;font-size:15px;font-weight:800;color:#6b7280;cursor:pointer;font-family:inherit;border-bottom:2px solid transparent;margin-bottom:-1px}
  .tab[aria-selected="true"]{color:#16191e;border-bottom-color:#ff5500}
  ul.list{list-style:none;margin:0;padding:0}
  .item{padding:15px 2px;border-bottom:1px solid #eef1f5}
  .item:last-child{border-bottom:0}
  .item a.title{font-weight:700;text-decoration:none;font-size:15px;line-height:1.45}
  .item a.title:hover{color:#c73e00}
  .meta{color:#6b7280;font-size:13px;margin-top:4px;display:flex;flex-wrap:wrap;gap:10px}
  .comment-body{margin:5px 0 0;font-size:14px;line-height:1.6;color:#333a45;word-break:break-word}
  .empty{padding:28px 2px;color:#6b7280;font-size:14px;text-align:center}
  .edit-panel{background:#fff;border:1px solid #e2e5ea;border-radius:4px;padding:20px;margin-top:16px}
  .edit-panel h2{margin:0 0 4px}
  .field{margin-top:16px}
  .field label{display:block;font-size:13px;font-weight:800;margin-bottom:6px}
  .field textarea,.field input[type="url"],.field input[type="text"]{width:100%;border:1px solid #d5dae1;border-radius:4px;padding:10px 12px;font-size:15px;font-family:inherit;background:#fff;color:#16191e}
  .field textarea{resize:vertical;min-height:84px;line-height:1.6}
  .hint{font-size:12px;color:#8a94a3;margin-top:5px}
  .swatches{display:flex;flex-wrap:wrap;gap:8px}
  .swatch{position:relative;cursor:pointer}
  .swatch input{position:absolute;opacity:0;inset:0;cursor:pointer}
  .swatch span{display:block;width:44px;height:32px;border:2px solid transparent;border-radius:4px}
  .swatch input:checked + span{border-color:#16191e;box-shadow:0 0 0 2px #fff inset}
  .swatch input:focus-visible + span{outline:2px solid #ff5500;outline-offset:2px}
  .edit-actions{display:flex;gap:8px;margin-top:18px}
  .status{font-size:14px;margin-top:12px}
  .status.error{color:#b91c1c}
  .btn.small{min-height:38px;padding:0 14px;font-size:13px;flex:none}
  .media-editor{border:1px solid #e2e5ea;border-radius:4px;padding:14px}
  .media-row{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .avatar-preview{position:relative;width:72px;height:72px;flex:none;border-radius:999px;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:800;overflow:hidden}
  .avatar-preview img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .banner-preview{position:relative;width:100%;aspect-ratio:3/1;overflow:hidden;margin-bottom:12px;border-radius:4px}
  .banner-preview img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .media-buttons{display:flex;gap:8px;flex-wrap:wrap}
  .file-input{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden}
  .crop-box{margin-top:14px}
  .crop-frame{position:relative;overflow:hidden;background:#16191e;touch-action:none;cursor:grab;margin:0 auto}
  .crop-frame:active{cursor:grabbing}
  .crop-frame.avatar-crop{width:min(240px,100%);aspect-ratio:1/1;border-radius:999px}
  .crop-frame.banner-crop{width:100%;aspect-ratio:3/1}
  .crop-frame img{position:absolute;left:0;top:0;max-width:none;user-select:none;pointer-events:none}
  .zoom-row{display:flex;align-items:center;gap:10px;margin-top:12px;font-size:13px;font-weight:700;color:#4b5563}
  .zoom-row input{flex:1;accent-color:#ff5500}
  .crop-actions{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
  @media(min-width:768px){
    main{padding:28px 24px 8px}
    .cover{height:200px}
    .profile-body{padding:0 32px 26px}
    .profile-head{gap:8px 20px}
    .avatar{width:112px;height:112px;margin-top:-56px;font-size:42px}
    h1{font-size:32px}
    .owner-tools{width:auto;margin:0 0 2px auto}
    .owner-tools .btn{flex:none}
    .stat{text-align:left;padding-left:24px}
    .stat:first-child{padding-left:0}
    .activity-card{padding:6px 32px 16px}
    .edit-panel{padding:26px 32px}
  }
  @media(min-width:1024px){
    main{padding:32px 32px 8px}
    .cover{height:240px}
    .avatar{width:128px;height:128px;margin-top:-64px;font-size:48px}
    h1{font-size:34px}
    .joined{font-size:14px}
    .bio{font-size:16px}
    .stat dd{font-size:24px}
  }
  .simple{padding-top:40px}
  .kicker{font-size:12px;font-weight:800;letter-spacing:.08em;color:#ff5500;text-transform:uppercase}
</style></head><body>
${siteHeader('community')}
${siteShellScript()}
<main id="main-content">${body}</main>
${siteFooter()}
</body></html>`, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'; img-src 'self' blob:; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; script-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'",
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
  // 댓글 수는 목록과 같은 기준이다. 삭제한 댓글은 물론, 삭제·숨김된 글에
  // 달린 댓글도 세지 않는다. 글만 지우면 댓글 행은 published로 남기 때문이다.
  const [counts, publicProfile, avatarRow, coverRow, posts, comments, interests] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM portal_posts WHERE author_id = ? AND status = 'published') AS posts,
         (SELECT COUNT(*) FROM portal_comments c JOIN portal_posts p ON p.id = c.post_id
           WHERE c.author_id = ? AND c.status = 'published' AND p.status = 'published') AS comments,
         (SELECT COUNT(*) FROM portal_reactions r JOIN portal_posts p ON p.id = r.post_id
           WHERE p.author_id = ? AND p.status = 'published') AS likes`,
    ).bind(userId, userId, userId).first().catch(() => null),
    env.DB.prepare('SELECT bio, link_url, link_label, cover_style FROM member_public_profiles WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare('SELECT public_token FROM member_profile_images WHERE user_id = ?')
      .bind(userId).first().catch(() => null),
    env.DB.prepare('SELECT public_token FROM member_profile_covers WHERE user_id = ?')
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
  const coverToken = /^[0-9a-f-]{36}$/i.test(String(coverRow?.public_token ?? ''))
    ? String(coverRow.public_token)
    : '';
  const avatarUrl = avatarToken ? `/api/portal/profile-image?token=${avatarToken}` : '';
  const coverUrl = coverToken ? `/api/portal/profile-cover?token=${coverToken}` : '';
  const initial = nickname.charAt(0).toUpperCase() || 'M';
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
    <section class="profile-card">
    <div class="cover cover-${coverStyle}${coverUrl ? ' has-image' : ''}" id="profile-cover" aria-hidden="true">${coverUrl
      ? `<img id="profile-cover-image" src="${coverUrl}" alt="" onerror="this.remove()" />`
      : ''}</div>
    <div class="profile-body">
    <div class="profile-head">
      <span class="avatar" id="profile-avatar" aria-hidden="true"><span>${esc(initial)}</span>${avatarUrl
        ? `<img id="profile-avatar-image" src="${avatarUrl}" alt="" onerror="this.remove()" />`
        : ''}</span>
      <div class="profile-title">
        <h1>${esc(nickname)}</h1>
        ${joined ? `<p class="joined">${esc(joined)} 가입</p>` : ''}
      </div>
    <div class="owner-tools" id="owner-tools" hidden>
      <button type="button" class="btn primary" id="profile-edit-open" aria-expanded="false">프로필 꾸미기</button>
      <a class="btn" href="/settings/">설정</a>
      <a class="btn" href="/community/write/">글쓰기</a>
    </div>
    </div>
    <p class="bio${bio ? '' : ' bio-empty'}" id="profile-bio">${bio ? esc(bio) : '아직 소개가 없습니다.'}</p>
    <p id="profile-link-wrap"${linkUrl ? '' : ' hidden'}>
      <a class="profile-link" id="profile-link" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer nofollow">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
        <span id="profile-link-label">${esc(linkLabel || linkUrl)}</span>
      </a>
    </p>
    <dl class="stats" aria-label="활동 요약">
      <div class="stat"><dt>작성 글</dt><dd>${Number(counts?.posts ?? 0)}</dd></div>
      <div class="stat"><dt>작성 댓글</dt><dd>${Number(counts?.comments ?? 0)}</dd></div>
      <div class="stat"><dt>받은 추천</dt><dd>${Number(counts?.likes ?? 0)}</dd></div>
    </dl>
    </div>
    </section>
    <form class="edit-panel" id="profile-edit" hidden>
      <h2>프로필 꾸미기</h2>
      <p class="joined">프로필 이미지, 배너, 소개와 링크는 다른 회원에게 공개됩니다.</p>
      <div class="field">
        <label>프로필 이미지</label>
        <div class="media-editor">
          <div class="media-row">
            <span class="avatar-preview" id="avatar-preview" aria-hidden="true"><span>${esc(initial)}</span>${avatarUrl
              ? `<img id="avatar-preview-image" src="${avatarUrl}" alt="" onerror="this.remove()" />`
              : ''}</span>
            <div class="media-buttons">
              <button type="button" class="btn small" id="avatar-choose">사진 선택</button>
              <button type="button" class="btn small" id="avatar-delete"${avatarUrl ? '' : ' hidden'}>삭제</button>
            </div>
          </div>
          <input class="file-input" id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" aria-label="프로필 이미지 파일" />
          <div class="crop-box" id="avatar-crop-box" hidden>
            <div class="crop-frame avatar-crop" id="avatar-crop-frame"><img id="avatar-crop-image" alt="" draggable="false" /></div>
            <p class="hint">끌어서 위치를 맞추고 크기를 조절하세요.</p>
            <div class="zoom-row"><span>크기</span><input id="avatar-zoom" type="range" min="1" max="3" step="0.01" value="1" aria-label="프로필 이미지 크기" /></div>
            <div class="crop-actions">
              <button type="button" class="btn small primary" id="avatar-save">이 이미지로 바꾸기</button>
              <button type="button" class="btn small" id="avatar-crop-cancel">취소</button>
            </div>
          </div>
          <p class="status" id="avatar-status" role="status" aria-live="polite" hidden></p>
        </div>
      </div>
      <div class="field">
        <label>배너</label>
        <div class="media-editor">
          <div class="banner-preview cover-${coverStyle}" id="banner-preview" aria-hidden="true">${coverUrl
            ? `<img id="banner-preview-image" src="${coverUrl}" alt="" onerror="this.remove()" />`
            : ''}</div>
          <div class="media-buttons">
            <button type="button" class="btn small" id="banner-choose">배너 선택</button>
            <button type="button" class="btn small" id="banner-delete"${coverUrl ? '' : ' hidden'}>삭제</button>
          </div>
          <input class="file-input" id="banner-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" aria-label="배너 이미지 파일" />
          <div class="crop-box" id="banner-crop-box" hidden>
            <div class="crop-frame banner-crop" id="banner-crop-frame"><img id="banner-crop-image" alt="" draggable="false" /></div>
            <p class="hint">끌어서 위치를 맞추고 크기를 조절하세요. 가로로 긴 이미지가 잘 어울립니다.</p>
            <div class="zoom-row"><span>크기</span><input id="banner-zoom" type="range" min="1" max="3" step="0.01" value="1" aria-label="배너 이미지 크기" /></div>
            <div class="crop-actions">
              <button type="button" class="btn small primary" id="banner-save">이 배너로 바꾸기</button>
              <button type="button" class="btn small" id="banner-crop-cancel">취소</button>
            </div>
          </div>
          <p class="status" id="banner-status" role="status" aria-live="polite" hidden></p>
        </div>
      </div>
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
        <label>배너 색</label>
        <div class="swatches">${swatches}</div>
        <p class="hint">배너 이미지가 없을 때 보이는 색입니다.</p>
      </div>
      <div class="edit-actions">
        <button type="submit" class="btn primary" id="profile-edit-save">저장</button>
        <button type="button" class="btn" id="profile-edit-cancel">취소</button>
      </div>
      <p class="status" id="profile-edit-status" role="status" aria-live="polite" hidden></p>
    </form>
    <section class="activity-card">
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
        // 프로필 이미지와 배너는 여기서 바로 자르고 바꾼다. 회원 설정에는
        // 이 기능이 없다. 자른 결과만 서버로 보내고 서버가 다시 검증한다.
        const setBoxImage = (box, id, url) => {
          if (!box) return;
          box.querySelector('img')?.remove();
          if (!url) return;
          const img = document.createElement('img');
          img.id = id;
          img.src = url;
          img.alt = '';
          img.addEventListener('error', () => img.remove());
          box.appendChild(img);
        };
        const setupMediaEditor = (config) => {
          const choose = document.getElementById(config.prefix + '-choose');
          const fileInput = document.getElementById(config.prefix + '-file');
          const deleteButton = document.getElementById(config.prefix + '-delete');
          const cropBox = document.getElementById(config.prefix + '-crop-box');
          const frame = document.getElementById(config.prefix + '-crop-frame');
          const cropImage = document.getElementById(config.prefix + '-crop-image');
          const zoom = document.getElementById(config.prefix + '-zoom');
          const save = document.getElementById(config.prefix + '-save');
          const cancel = document.getElementById(config.prefix + '-crop-cancel');
          const status = document.getElementById(config.prefix + '-status');
          let objectUrl = '';
          let baseScale = 1;
          let offsetX = 0;
          let offsetY = 0;
          const showStatus = (message, error) => {
            status.textContent = message;
            status.classList.toggle('error', Boolean(error));
            status.hidden = !message;
          };
          const clampOffsets = () => {
            const scale = baseScale * Number(zoom.value || 1);
            const width = cropImage.naturalWidth * scale;
            const height = cropImage.naturalHeight * scale;
            offsetX = Math.min(0, Math.max(frame.clientWidth - width, offsetX));
            offsetY = Math.min(0, Math.max(frame.clientHeight - height, offsetY));
          };
          const renderCrop = () => {
            if (!cropImage.naturalWidth) return;
            const scale = baseScale * Number(zoom.value || 1);
            clampOffsets();
            cropImage.style.width = (cropImage.naturalWidth * scale) + 'px';
            cropImage.style.height = (cropImage.naturalHeight * scale) + 'px';
            cropImage.style.transform = 'translate(' + offsetX + 'px,' + offsetY + 'px)';
          };
          const closeCrop = () => {
            cropBox.hidden = true;
            fileInput.value = '';
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = '';
            cropImage.removeAttribute('src');
          };
          choose.addEventListener('click', () => fileInput.click());
          cancel.addEventListener('click', closeCrop);
          fileInput.addEventListener('change', () => {
            const file = fileInput.files?.[0];
            if (!file) return;
            if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
              showStatus('JPEG, PNG, WebP, GIF 이미지만 올릴 수 있습니다.', true);
              fileInput.value = '';
              return;
            }
            if (file.size > 12 * 1024 * 1024) {
              showStatus('원본 이미지는 12MB까지 선택할 수 있습니다.', true);
              fileInput.value = '';
              return;
            }
            showStatus('', false);
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            objectUrl = URL.createObjectURL(file);
            cropImage.onload = () => {
              cropBox.hidden = false;
              zoom.value = '1';
              baseScale = Math.max(
                frame.clientWidth / cropImage.naturalWidth,
                frame.clientHeight / cropImage.naturalHeight,
              );
              offsetX = (frame.clientWidth - cropImage.naturalWidth * baseScale) / 2;
              offsetY = (frame.clientHeight - cropImage.naturalHeight * baseScale) / 2;
              renderCrop();
            };
            cropImage.onerror = () => {
              closeCrop();
              showStatus('이미지를 읽지 못했습니다. 다른 파일을 선택하세요.', true);
            };
            cropImage.src = objectUrl;
          });
          zoom.addEventListener('input', renderCrop);
          let dragging = null;
          frame.addEventListener('pointerdown', (event) => {
            dragging = { x: event.clientX, y: event.clientY, offsetX, offsetY };
            frame.setPointerCapture(event.pointerId);
          });
          frame.addEventListener('pointermove', (event) => {
            if (!dragging) return;
            offsetX = dragging.offsetX + event.clientX - dragging.x;
            offsetY = dragging.offsetY + event.clientY - dragging.y;
            renderCrop();
          });
          const endDrag = () => { dragging = null; };
          frame.addEventListener('pointerup', endDrag);
          frame.addEventListener('pointercancel', endDrag);
          save.addEventListener('click', async () => {
            if (save.disabled || !cropImage.naturalWidth) return;
            save.disabled = true;
            const originalLabel = save.textContent;
            save.textContent = '바꾸는 중...';
            showStatus('', false);
            try {
              const scale = baseScale * Number(zoom.value || 1);
              const canvas = document.createElement('canvas');
              canvas.width = config.outputWidth;
              canvas.height = config.outputHeight;
              const context = canvas.getContext('2d');
              context.fillStyle = '#ffffff';
              context.fillRect(0, 0, canvas.width, canvas.height);
              context.drawImage(
                cropImage,
                -offsetX / scale,
                -offsetY / scale,
                frame.clientWidth / scale,
                frame.clientHeight / scale,
                0, 0, canvas.width, canvas.height,
              );
              const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
              if (!blob) throw new Error('이미지를 만들지 못했습니다.');
              const body = new FormData();
              body.append('file', blob, config.prefix + '.webp');
              const res = await fetch(config.endpoint, { method: 'POST', credentials: 'same-origin', body });
              const data = await res.json().catch(() => null);
              if (!res.ok || !data?.url) throw new Error(data?.error ?? '바꾸지 못했습니다. 잠시 뒤 다시 시도하세요.');
              config.apply(data.url);
              deleteButton.hidden = false;
              closeCrop();
              showStatus(data.message ?? '바꿨습니다.', false);
            } catch (error) {
              showStatus(error?.message ?? '바꾸지 못했습니다. 잠시 뒤 다시 시도하세요.', true);
            } finally {
              save.disabled = false;
              save.textContent = originalLabel;
            }
          });
          deleteButton.addEventListener('click', async () => {
            if (deleteButton.disabled) return;
            if (!confirm(config.label + '를 삭제할까요?')) return;
            deleteButton.disabled = true;
            const originalLabel = deleteButton.textContent;
            deleteButton.textContent = '삭제 중...';
            showStatus('', false);
            const res = await fetch(config.endpoint, { method: 'DELETE', credentials: 'same-origin' }).catch(() => null);
            const data = res ? await res.json().catch(() => null) : null;
            deleteButton.disabled = false;
            deleteButton.textContent = originalLabel;
            if (!res?.ok) {
              showStatus(data?.error ?? '삭제하지 못했습니다. 잠시 뒤 다시 시도하세요.', true);
              return;
            }
            config.apply('');
            deleteButton.hidden = true;
            closeCrop();
            showStatus(data?.message ?? '삭제했습니다.', false);
          });
        };
        setupMediaEditor({
          prefix: 'avatar',
          label: '프로필 이미지',
          endpoint: '/api/portal/profile-image',
          outputWidth: 512,
          outputHeight: 512,
          apply: (url) => {
            setBoxImage(document.getElementById('profile-avatar'), 'profile-avatar-image', url);
            setBoxImage(document.getElementById('avatar-preview'), 'avatar-preview-image', url);
            setBoxImage(document.getElementById('header-profile-image'), '', url);
            try {
              if (url) localStorage.setItem('ms_member_avatar', url);
              else localStorage.removeItem('ms_member_avatar');
            } catch {}
          },
        });
        setupMediaEditor({
          prefix: 'banner',
          label: '배너 이미지',
          endpoint: '/api/portal/profile-cover',
          outputWidth: 1500,
          outputHeight: 500,
          apply: (url) => {
            const cover = document.getElementById('profile-cover');
            setBoxImage(cover, 'profile-cover-image', url);
            cover?.classList.toggle('has-image', Boolean(url));
            setBoxImage(document.getElementById('banner-preview'), 'banner-preview-image', url);
          },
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
          const coverEl = document.getElementById('profile-cover');
          coverEl.className = 'cover cover-' + data.cover_style + (coverEl.querySelector('img') ? ' has-image' : '');
          document.getElementById('banner-preview').className = 'banner-preview cover-' + data.cover_style;
          status.textContent = data.message ?? '프로필을 저장했습니다.';
          status.hidden = false;
        });
      })();
    </script>`);
}
