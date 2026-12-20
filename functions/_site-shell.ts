// 서버에서 그리는 프로필·게시글 화면도 정적 페이지(BaseLayout)와 같은
// 상단 핵심 메뉴, 햄버거 전체 메뉴 구역, 하단 메뉴를 쓰게 하는 공통 껍데기다.
// 메뉴 구성을 바꿀 때는 BaseLayout과 이곳을 함께 맞춘다.

export type SiteShellActive = 'home' | 'news' | 'reviews' | 'community' | '';

const CORE = [
  { key: 'home', label: '홈', href: '/' },
  { key: 'news', label: '게임 소식', href: '/category/news/' },
  { key: 'reviews', label: '게임 리뷰', href: '/category/reviews/' },
  { key: 'community', label: '커뮤니티', href: '/community/' },
] as const;

const brand = (dark = true) => `
  <svg width="${dark ? 36 : 31}" height="${dark ? 28 : 24}" viewBox="0 0 36 28" aria-hidden="true"><path d="M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z" fill="currentColor"/><rect x="30" y="0" width="5" height="10" fill="#FF5500"/></svg>
  <span>METASPEC</span>`;

export const SITE_SHELL_CSS = `
  [hidden]{display:none!important}
  .site-header{position:sticky;top:0;z-index:40;background:#16191e;color:#fff;border-bottom:1px solid #262b33}
  .shell-inner{max-width:1240px;margin:0 auto;padding:0 16px}
  .header-inner{height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
  .header-left,.header-actions{display:flex;align-items:center;gap:6px;min-width:0}
  .brand{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-size:20px;font-weight:800;letter-spacing:-.03em;line-height:1;white-space:nowrap}
  .brand svg{flex:none}.brand-dark{color:#111827;font-size:17px}
  .icon-button{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:#fff;text-decoration:none;cursor:pointer;position:relative}
  .icon-button svg{width:19px;height:19px}.menu-button{margin-left:-13px}.menu-button svg{width:18px;height:18px}
  .icon-button:hover{color:#ff5500}
  .notification-count{position:absolute;right:3px;top:3px;min-width:16px;border-radius:999px;background:#ff5500;color:#fff;padding:0 4px;font-size:10px;font-weight:800;line-height:16px;text-align:center}
  .desktop-nav{display:none;align-items:center;gap:24px;height:64px}
  .desktop-nav a{height:64px;display:flex;align-items:center;color:#b6bec9;text-decoration:none;font-size:15px;font-weight:700;white-space:nowrap}
  .desktop-nav a:hover,.desktop-nav a.active{color:#fff}.desktop-nav a.active{box-shadow:inset 0 -2px 0 #ff5500}
  .header-account{display:inline-flex;min-height:44px;align-items:center;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:700;white-space:nowrap}
  .header-account.member{display:none}
  .header-account:hover{color:#fff}
  .header-signup{display:none;min-height:44px;align-items:center;color:#fff;text-decoration:none;font-size:14px;font-weight:700;white-space:nowrap}
  .header-signup:hover{color:#ff5500}
  .header-search-form{display:none;position:relative}
  .header-search-form svg{position:absolute;left:10px;top:50%;width:14px;height:14px;transform:translateY(-50%);color:#8a94a3}
  .header-search-form input{height:40px;width:208px;border:1px solid #333a45;border-radius:4px;background:#1f232b;padding:0 12px 0 32px;color:#fff;font:inherit;font-size:14px;outline:none}
  .header-search-form input::placeholder{color:#8a94a3}
  .header-search-form input:focus{border-color:#ff5500}
  .header-profile{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
  .header-profile>span{position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:999px;background:#2a303a;color:#fff;font-size:14px;font-weight:800;box-shadow:inset 0 0 0 1px #3a424e}
  .header-profile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .mobile-nav{display:flex;gap:20px;overflow-x:auto;white-space:nowrap;border-top:1px solid #262b33;scrollbar-width:none}
  .mobile-nav::-webkit-scrollbar{display:none}
  .mobile-nav a{min-height:44px;display:flex;align-items:center;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:700}
  .mobile-nav a.active{color:#fff;box-shadow:inset 0 -2px 0 #ff5500}
  .menu-overlay{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.5)}
  .menu-drawer{position:fixed;inset:0 auto 0 0;z-index:60;width:280px;max-width:82vw;background:#fff;color:#111827;box-shadow:12px 0 32px rgba(22,25,30,.18);display:flex;flex-direction:column}
  .drawer-head{display:flex;align-items:center;justify-content:space-between;padding:16px;border-bottom:1px solid #e2e5ea}
  .drawer-close{min-height:34px;padding:0 6px;border:0;background:transparent;color:#4b5563;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit}
  .menu-drawer nav{flex:1;overflow-y:auto;padding:16px}
  .menu-drawer section+section{margin-top:24px}
  .menu-drawer h2{margin:0;padding:0 0 4px;font-size:12px;font-weight:800;letter-spacing:.08em;color:#8a94a3}
  .menu-drawer ul{list-style:none;margin:0;padding:0}
  .menu-drawer li{border-bottom:1px solid #e2e5ea}
  .menu-drawer section:not(:first-child) ul{border-top:1px solid #e2e5ea}
  .menu-drawer nav a{display:block;padding:13px 0;text-decoration:none;font-size:16px;font-weight:700;color:#111827}
  .menu-drawer nav a:hover{color:#c73e00}
  .site-footer{margin-top:64px;background:#16191e;color:#fff}
  .footer-inner{padding-top:40px;padding-bottom:40px}
  .footer-top{display:flex;flex-direction:column;gap:32px}
  .footer-brand{margin:0;font-size:23px}
  .footer-brand a{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-weight:800;letter-spacing:-.03em}
  .footer-contact{display:flex;flex-wrap:wrap;gap:4px 16px;margin:12px 0 0;font-size:14px;font-weight:700;color:#b6bec9}
  .footer-contact a{text-decoration:none}.footer-contact a:hover{color:#fff}
  .footer-nav{display:grid;grid-template-columns:repeat(2,1fr);gap:32px 48px}
  .footer-col h2{margin:0 0 12px;font-size:14px;font-weight:800;color:#fff}
  .footer-col a{display:block;padding:5px 0;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:700}
  .footer-col a:hover{color:#fff}
  .footer-note{margin:40px 0 0;padding-top:24px;border-top:1px solid #262b33;color:#8a94a3;font-size:12px;line-height:1.7}
  .footer-note a{font-weight:700;text-decoration:none}.footer-note a:hover{color:#ff5500}
  @media(min-width:640px){.footer-nav{grid-template-columns:repeat(3,1fr)}.header-signup{display:inline-flex}}
  @media(min-width:768px){.footer-top{flex-direction:row;align-items:flex-start;justify-content:space-between}}
  @media(min-width:1024px){
    .menu-button{display:none}.desktop-nav{display:flex}.mobile-nav{display:none}
    .header-account.member{display:inline-flex}
  }
  @media(min-width:1280px){.header-search-form{display:block}.header-search-icon{display:none!important}}
`;

export function siteHeader(active: SiteShellActive = ''): string {
  const desktop = CORE.slice(1).map((item) => (
    `<a href="${item.href}"${item.key === active ? ' class="active" aria-current="page"' : ''}>${item.label}</a>`
  )).join('');
  const mobile = CORE.map((item) => (
    `<a href="${item.href}"${item.key === active ? ' class="active" aria-current="page"' : ''}>${item.label}</a>`
  )).join('');
  return `<header class="site-header">
    <div class="shell-inner header-inner">
      <div class="header-left">
        <button class="icon-button menu-button" id="menu-open" type="button" aria-label="전체 메뉴 열기" aria-expanded="false">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>
        <a class="brand" href="/" aria-label="METASPEC 메타스펙 홈">${brand()}</a>
      </div>
      <nav class="desktop-nav" aria-label="카테고리">${desktop}</nav>
      <div class="header-actions">
        <form class="header-search-form" action="/search/" method="get" role="search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input name="q" type="search" placeholder="검색" autocomplete="off" aria-label="기사 검색" />
        </form>
        <a class="icon-button header-search-icon" href="/search/" aria-label="검색"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></a>
        <a class="icon-button" id="header-bell" href="/settings/#notifications" aria-label="알림" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg><span class="notification-count" id="header-notification-count" hidden></span></a>
        <a class="header-account" id="header-account" href="/login/">로그인</a>
        <a class="header-profile" id="header-profile" href="/login/" aria-label="로그인" hidden><span id="header-profile-image">M</span></a>
        <a class="header-signup" id="header-signup" href="/signup/">회원가입</a>
      </div>
    </div>
    <nav class="shell-inner mobile-nav" aria-label="핵심 메뉴">${mobile}</nav>
    <div class="menu-overlay" id="menu-overlay" hidden></div>
    <aside class="menu-drawer" id="menu-drawer" role="dialog" aria-modal="true" aria-label="전체 메뉴" hidden>
      <div class="drawer-head">
        <a class="brand brand-dark" href="/" aria-label="메타스펙 홈">${brand(false)}</a>
        <button class="drawer-close" id="menu-close" type="button">닫기</button>
      </div>
      <nav aria-label="전체 메뉴">
        <section aria-labelledby="menu-section-content">
          <h2 id="menu-section-content">콘텐츠</h2>
          <ul>
            <li><a href="/">홈</a></li>
            <li><a href="/category/news/">게임 소식</a></li>
            <li><a href="/category/reviews/">게임 리뷰</a></li>
          </ul>
        </section>
        <section aria-labelledby="menu-section-community">
          <h2 id="menu-section-community">커뮤니티</h2>
          <ul><li><a href="/community/">커뮤니티</a></li></ul>
        </section>
        <section aria-labelledby="menu-section-game-info">
          <h2 id="menu-section-game-info">게임 정보</h2>
          <ul>
            <li><a href="/score/">메타스펙 스코어</a></li>
            <li><a href="/calendar/">게임 일정</a></li>
          </ul>
        </section>
        <section aria-labelledby="menu-section-participate">
          <h2 id="menu-section-participate">참여</h2>
          <ul>
            <li><a href="/preregistration/">사전예약</a></li>
            <li><a href="/events/">이벤트</a></li>
          </ul>
        </section>
        <section aria-labelledby="menu-section-account">
          <h2 id="menu-section-account">내 계정</h2>
          <ul>
            <li id="drawer-notifications-item" hidden><a href="/settings/#notifications" id="drawer-notifications">알림</a></li>
            <li><a href="/login/" id="drawer-account">로그인</a></li>
            <li id="drawer-signup-item"><a href="/signup/">회원가입</a></li>
          </ul>
        </section>
      </nav>
    </aside>
  </header>`;
}

export function siteFooter(): string {
  return `<footer class="site-footer">
    <div class="shell-inner footer-inner">
      <div class="footer-top">
        <div>
          <p class="footer-brand"><a href="/" aria-label="메타스펙 홈">${brand(false)}</a></p>
          <p class="footer-contact">
            <a href="https://x.com/metaspecdaily" rel="me noopener" target="_blank">X @metaspecdaily</a>
            <a href="mailto:contact@metaspecdaily.com">contact@metaspecdaily.com</a>
          </p>
        </div>
        <nav class="footer-nav" aria-label="사이트 안내">
          <div class="footer-col"><h2>주요 메뉴</h2><a href="/community/">커뮤니티</a><a href="/score/">메타스펙 스코어</a><a href="/calendar/">게임 일정</a><a href="/search/">검색</a></div>
          <div class="footer-col"><h2>콘텐츠</h2><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a></div>
          <div class="footer-col"><h2>운영 정책</h2><a href="/about/">사이트 소개</a><a href="/privacy/">개인정보처리방침</a><a href="/terms/">이용약관</a><a href="/contact/">문의하기</a></div>
        </nav>
      </div>
      <p class="footer-note">© 2026 <a href="/">메타스펙</a>. 편집인 전현민. 게임명, 상표와 원천 데이터의 권리는 각 개발사, 퍼블리셔 및 Valve(Steam)에 있습니다.</p>
    </div>
  </footer>`;
}

// 헤더 바로 뒤에서 실행한다. 기기 캐시로 먼저 채워 기본 프로필과 로그인
// 버튼이 잠깐 보이는 깜빡임을 막고, 세션 확인 뒤 최신 값으로 맞춘다.
export function siteShellScript(): string {
  return `<script>
  (() => {
    const drawer = document.getElementById('menu-drawer');
    const overlay = document.getElementById('menu-overlay');
    const openButton = document.getElementById('menu-open');
    const closeButton = document.getElementById('menu-close');
    const setMenu = (open) => {
      if (!drawer || !overlay) return;
      drawer.hidden = !open;
      overlay.hidden = !open;
      openButton?.setAttribute('aria-expanded', String(open));
      document.body.style.overflow = open ? 'hidden' : '';
      if (open) closeButton?.focus(); else openButton?.focus();
    };
    openButton?.addEventListener('click', () => setMenu(true));
    closeButton?.addEventListener('click', () => setMenu(false));
    overlay?.addEventListener('click', () => setMenu(false));
    addEventListener('keydown', (event) => { if (event.key === 'Escape' && drawer && !drawer.hidden) setMenu(false); });

    const avatarPattern = /^\\/api\\/portal\\/profile-image\\?token=[0-9a-f-]{36}$/i;
    const applyMember = (nickname, avatar) => {
      const ownProfile = nickname ? '/profile/' + encodeURIComponent(nickname) + '/' : '/login/';
      const bell = document.getElementById('header-bell');
      if (bell) bell.hidden = !nickname;
      const account = document.getElementById('header-account');
      if (account) {
        account.href = ownProfile;
        account.textContent = nickname ? nickname + '님' : '로그인';
        account.classList.toggle('member', Boolean(nickname));
      }
      const profile = document.getElementById('header-profile');
      if (profile) {
        profile.hidden = !nickname;
        profile.href = ownProfile;
        profile.setAttribute('aria-label', nickname ? nickname + ' 프로필' : '로그인');
      }
      const signup = document.getElementById('header-signup');
      if (signup) signup.hidden = Boolean(nickname);
      const drawerAccount = document.getElementById('drawer-account');
      if (drawerAccount) { drawerAccount.href = ownProfile; drawerAccount.textContent = nickname ? nickname + '님' : '로그인'; }
      const notificationsItem = document.getElementById('drawer-notifications-item');
      if (notificationsItem) notificationsItem.hidden = !nickname;
      const signupItem = document.getElementById('drawer-signup-item');
      if (signupItem) signupItem.hidden = Boolean(nickname);
      const box = document.getElementById('header-profile-image');
      if (!box) return;
      const initial = (nickname || 'M').trim().charAt(0).toUpperCase() || 'M';
      const shown = box.querySelector('img')?.getAttribute('src') ?? '';
      if (avatar && avatarPattern.test(avatar)) {
        if (shown === avatar) return;
        const probe = new Image();
        probe.addEventListener('load', () => {
          box.textContent = initial;
          const img = document.createElement('img');
          img.src = avatar; img.alt = ''; img.decoding = 'sync';
          img.setAttribute('fetchpriority', 'high');
          img.addEventListener('error', () => img.remove());
          box.appendChild(img);
        });
        probe.src = avatar;
      } else if (!shown || !nickname) {
        box.textContent = initial;
      }
    };

    let cachedNickname = '', cachedAvatar = '';
    try {
      if (localStorage.getItem('ms_member') === '1') {
        cachedNickname = localStorage.getItem('ms_member_nickname') ?? '';
        cachedAvatar = localStorage.getItem('ms_member_avatar') ?? '';
      }
    } catch {}
    if (cachedNickname) applyMember(cachedNickname, cachedAvatar);

    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        const nickname = data.user?.nickname ?? '';
        if (!nickname) {
          try {
            localStorage.removeItem('ms_member');
            localStorage.removeItem('ms_member_nickname');
            localStorage.removeItem('ms_member_avatar');
          } catch {}
          applyMember('', '');
          return;
        }
        try {
          localStorage.setItem('ms_member', '1');
          localStorage.setItem('ms_member_nickname', nickname);
        } catch {}
        applyMember(nickname, cachedAvatar);
        fetch('/api/portal/profile-image', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((image) => {
            if (!image || !('url' in image)) return;
            try {
              if (image.url) localStorage.setItem('ms_member_avatar', image.url);
              else localStorage.removeItem('ms_member_avatar');
            } catch {}
            applyMember(nickname, image.url ?? '');
          }).catch(() => {});
        let notificationCheckedAt = 0;
        try { notificationCheckedAt = Number(sessionStorage.getItem('ms-notification-checked-at') ?? 0); } catch {}
        if (Date.now() - notificationCheckedAt <= 60000) return;
        try { sessionStorage.setItem('ms-notification-checked-at', String(Date.now())); } catch {}
        fetch('/api/portal/notifications', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((notifications) => {
            const unread = Number(notifications?.unread ?? 0);
            const badge = document.getElementById('header-notification-count');
            if (badge) { badge.hidden = !unread; badge.textContent = unread > 99 ? '99+' : String(unread); }
            const drawerLink = document.getElementById('drawer-notifications');
            if (drawerLink) drawerLink.textContent = unread ? '알림 ' + unread : '알림';
          }).catch(() => {});
      }).catch(() => {});
  })();
  </script>`;
}
