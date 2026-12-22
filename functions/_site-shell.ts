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

// BrandLogo.astro와 같은 크기 계산이다. 헤더 28, 서랍 24, 푸터 23.
const brand = (size = 28) => `
  <svg width="${Math.round(size * 36 / 28)}" height="${size}" viewBox="0 0 36 28" aria-hidden="true"><path d="M0 28V0h7l7 11L21 0h7v28h-7V12l-7 9-7-9v16z" fill="currentColor"/><rect x="30" y="0" width="5" height="10" fill="#FF5500"/></svg>
  <span style="font-size:${Math.round(size * 0.72)}px">METASPEC</span>`;

// 정적 페이지 head와 같은 아이콘·테마·폰트. 폰트가 없으면 서버 화면만
// 시스템 폰트로 그려져 상하단까지 다르게 보인다. 캐시된 프로필 이미지도
// 헤더가 그려지기 전에 미리 받아 깜빡임을 막는다.
export function siteShellHead(): string {
  return `<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png?v=4" />
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png?v=4" />
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png?v=4" />
<link rel="icon" href="/favicon.ico?v=4" sizes="48x48" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=4" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=4" />
<link rel="manifest" href="/site.webmanifest?v=4" />
<meta name="theme-color" content="#F2F4F7" />
<meta name="apple-mobile-web-app-title" content="메타스펙" />
<meta name="application-name" content="메타스펙" />
<link rel="alternate" type="application/rss+xml" title="메타스펙 RSS 피드" href="/rss.xml" />
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
<link rel="preload" as="style" onload="this.onload=null;this.rel='stylesheet'" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
<noscript><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" /></noscript>
<script>
  try {
    if (localStorage.getItem('ms_member') === '1') {
      const avatar = localStorage.getItem('ms_member_avatar') ?? '';
      if (/^\\/api\\/portal\\/profile-image\\?token=[0-9a-f-]{36}$/i.test(avatar)) {
        const preload = document.createElement('link');
        preload.rel = 'preload'; preload.as = 'image'; preload.href = avatar;
        preload.setAttribute('fetchpriority', 'high');
        document.head.appendChild(preload);
      }
    }
  } catch {}
</script>`;
}

export const SITE_SHELL_CSS = `
  [hidden]{display:none!important}
  /* 본문이 짧아도 푸터가 화면 중간에서 끝나고 아래에 빈 회색 공간이
     남지 않게, 푸터를 화면 하단에 붙인다. */
  html{min-height:100%}body{display:flex;flex-direction:column;min-height:100dvh}
  main{flex:1 0 auto;width:100%}
  .skip-link{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.skip-link:focus{width:auto;height:auto;clip:auto;left:16px;top:12px;z-index:70;background:#16191e;color:#fff;padding:8px 12px;font-size:14px;font-weight:700;text-decoration:none}
  .site-header{position:sticky;top:0;z-index:40;background:#16191e;color:#fff;border-bottom:1px solid #262b33;box-shadow:inset 0 3px 0 #ff5500}
  .shell-inner{width:100%;max-width:1240px;margin:0 auto;padding-left:16px;padding-right:16px}
  .header-inner{height:64px;display:flex;align-items:center;justify-content:space-between;gap:12px}
  .header-left{display:flex;align-items:center;gap:10px;min-width:0;flex:none}.header-actions{display:flex;align-items:center;gap:8px;min-width:0;flex:none}
  .brand{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-weight:800;letter-spacing:-.025em;line-height:1;white-space:nowrap}.header-left .brand{padding:4px 0}
  .brand svg{flex:none}.brand-dark{color:#111827;font-size:17px}
  .icon-button{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;border:0;background:transparent;color:#fff;text-decoration:none;cursor:pointer;position:relative}
  .icon-button svg{width:19px;height:19px}.header-search-icon svg{width:18px;height:18px}.menu-button{margin-left:-13px}.menu-button svg{width:18px;height:18px}
  .icon-button:hover{color:#ff5500}
  .notification-count{position:absolute;right:3px;top:3px;min-width:16px;border-radius:999px;background:#ff5500;color:#fff;padding:0 4px;font-size:10px;font-weight:800;line-height:16px;text-align:center}
  .desktop-nav{display:none;align-items:center;gap:20px;height:64px}
  .desktop-nav a{height:64px;display:flex;align-items:center;padding:0 2px;color:#b6bec9;text-decoration:none;font-size:15px;font-weight:700;letter-spacing:-.01em;line-height:1;white-space:nowrap;transition:color 120ms ease}
  .desktop-nav a:hover,.desktop-nav a.active{color:#fff}.desktop-nav a.active{box-shadow:inset 0 -2px 0 #ff5500}
  .header-account{display:inline-flex;min-height:44px;align-items:center;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:700;white-space:nowrap}
  .header-account.member{display:none}
  .header-account:hover{color:#fff}
  .header-signup{display:none;min-height:44px;align-items:center;color:#fff;text-decoration:none;font-size:14px;font-weight:700;white-space:nowrap}
  .header-signup:hover{color:#ff5500}
  .header-search-form{display:none;position:relative}
  .header-search-form svg{position:absolute;left:8px;top:50%;width:14px;height:14px;transform:translateY(-50%);color:#8a94a3}
  .header-search-form input{height:40px;width:208px;border:1px solid #333a45;border-radius:4px;background:#1f232b;padding:0 8px 0 28px;color:#fff;font:inherit;font-size:14px;outline:none}
  .header-search-form input::placeholder{color:#8a94a3}
  .header-search-form input:focus{border-color:#ff5500}
  .search-results{position:absolute;right:0;top:100%;z-index:40;width:320px;border:1px solid #e2e5ea;background:#fff;color:#16191e}
  .search-results .group{border-bottom:1px solid #e2e5ea;padding:8px 12px;font-size:12px;font-weight:700;color:#5b6472;margin:0}
  .search-results .group:not(:first-child){border-top:1px solid #e2e5ea}
  .search-results a.result{display:flex;align-items:center;gap:10px;padding:8px 12px;font-size:14px;font-weight:700;color:#16191e;text-decoration:none}
  .search-results a.result:hover{background:#f2f4f7}
  .search-results img{width:64px;aspect-ratio:16/9;flex:none;border-radius:3px;background:#16191e;object-fit:cover}
  .search-results .count{color:#5b6472;font-variant-numeric:tabular-nums}
  .search-results .chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 12px;margin:0}
  .search-results .chips a{border:1px solid #e2e5ea;background:#fff;padding:2px 8px;font-size:13px;font-weight:700;color:#2b3038;text-decoration:none}
  .search-results .chips a:hover{border-color:#16191e;color:#16191e}
  .search-results .empty{padding:12px;font-size:14px;color:#5b6472;margin:0}
  .header-profile{width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
  .header-profile>span{position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;border-radius:999px;background:#2a303a;color:#fff;font-size:14px;font-weight:800;box-shadow:inset 0 0 0 1px #3a424e}
span img.ms-frame-art{position:absolute;left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);height:auto;max-width:none;object-fit:contain;border-radius:0;pointer-events:none;z-index:2}
.ms-frame-art.frame-orange{width:156%}
.ms-frame-art.frame-gold{width:167%}
.ms-frame-art.frame-holo{width:187%}
  
@keyframes ms-frame-pulse{0%,100%{filter:brightness(1)}50%{filter:brightness(1.18)}}
@keyframes ms-deco-float{0%,100%{transform:translateY(0) rotate(-4deg)}50%{transform:translateY(-2px) rotate(4deg)}}
.ms-avatar-deco{animation:ms-deco-float 2.8s ease-in-out infinite;position:absolute;right:-5px;top:-6px;width:16px;height:16px;color:#ffb25e;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));pointer-events:none;z-index:1}
  .ms-avatar-deco svg{width:100%;height:100%;display:block}
  .header-profile img:not(.ms-frame-art){position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:999px}
  .mobile-nav{display:flex;gap:20px;overflow-x:auto;white-space:nowrap;border-top:1px solid #262b33;scrollbar-width:none}
  .mobile-nav::-webkit-scrollbar{display:none}
  .mobile-nav a{min-height:44px;display:flex;align-items:center;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:700}
  .mobile-nav a.active{color:#fff;box-shadow:inset 0 -2px 0 #ff5500}
  .menu-overlay{position:fixed;inset:0;z-index:50;background:rgba(0,0,0,.5)}
  .menu-drawer{position:fixed;inset:0 auto 0 0;z-index:60;width:280px;max-width:82vw;background:#fff;color:#111827;border-right:1px solid #e2e5ea;display:flex;flex-direction:column}
  .drawer-head{display:flex;align-items:center;justify-content:space-between;padding:16px;border-bottom:1px solid #e2e5ea}
  .drawer-close{padding:4px 8px;border:0;background:transparent;color:#4b5563;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit}
  .menu-drawer nav{flex:1;overflow-y:auto;padding:16px}
  .menu-drawer section+section{margin-top:24px}
  .menu-drawer h2{margin:0;padding:4px 0;font-size:12px;font-weight:800;letter-spacing:.08em;color:#8a94a3}
  .menu-drawer ul{list-style:none;margin:0;padding:0}
  .menu-drawer li{border-bottom:1px solid #e2e5ea}
  .menu-drawer section:not(:first-child) ul{border-top:1px solid #e2e5ea}
  .menu-drawer nav a{display:block;padding:12px 0;text-decoration:none;font-size:16px;font-weight:700;color:#111827}.menu-drawer nav a.account-link{font-size:15px}.menu-drawer nav a.sub-link{font-size:14px;padding-left:12px;color:#4b5563}
  .menu-drawer nav a:hover{color:#c73e00}
  .menu-parent{display:flex;align-items:center}.menu-parent a{flex:1}
  .menu-toggle{width:44px;height:44px;border:0;background:transparent;color:#8a94a3;cursor:pointer;display:flex;align-items:center;justify-content:center;font-family:inherit}
  .menu-toggle svg{transition:transform .2s}.menu-toggle[aria-expanded="true"] svg{transform:rotate(180deg)}
  .menu-children{background:#f7f8fa;border-top:1px solid #e2e5ea}
  .menu-children li:last-child{border-bottom:0}
  /* shell-inner 여백은 좌우만 지정한다. padding 단축으로 쓰면 PC 너비의
     미디어 쿼리가 뒤에 있어 footer-inner 상하 여백(40px)을 0으로 덮는다. */
  .site-footer{margin-top:auto;background:#16191e;color:#fff}
  /* shell-inner(좌우 여백)와 같은 요소라, 상하 여백은 더 구체적인
     선택자로 고정한다. 그래야 너비별 규칙 순서가 바뀌어도 40px가 남는다. */
  .site-footer .footer-inner{padding-top:40px;padding-bottom:40px}
  .footer-top{display:flex;flex-direction:column;gap:32px}
  .footer-brand{margin:0;font-size:24px;line-height:32px}
  .footer-brand a{display:inline-flex;align-items:center;gap:8px;color:#fff;text-decoration:none;font-weight:800;letter-spacing:-.025em}
  .footer-about{max-width:384px;margin:12px 0 0;color:#b6bec9;font-size:14px;line-height:1.625}.footer-about a{color:#fff;font-weight:700;text-decoration:none}.footer-about a:hover{color:#ff5500}
  .footer-contact{display:flex;flex-wrap:wrap;gap:4px 16px;line-height:20px;margin:12px 0 0;font-size:14px;font-weight:700;color:#b6bec9}
  .footer-contact a{text-decoration:none}.footer-contact a:hover{color:#fff}
  .footer-nav{display:grid;grid-template-columns:repeat(2,1fr);gap:32px 48px}
  .footer-col h2{margin:0 0 12px;font-size:12px;font-weight:800;letter-spacing:.06em;color:#8a94a3}
  .footer-col a{display:flex;min-height:36px;align-items:center;color:#b6bec9;text-decoration:none;font-size:14px;font-weight:600}
  .footer-col a:hover{color:#fff}
  .footer-note{margin:40px 0 0;padding-top:24px;border-top:1px solid #262b33;color:#8a94a3;font-size:12px;line-height:1.625}
  .footer-note a{font-weight:700;text-decoration:none}.footer-note a:hover{color:#ff5500}
  @media(min-width:640px){.footer-nav{grid-template-columns:repeat(3,1fr)}.header-signup{display:inline-flex}}
  @media(min-width:768px){.shell-inner{padding-left:24px;padding-right:24px}.footer-top{flex-direction:row;align-items:flex-start;justify-content:space-between}.footer-nav{flex:0 1 560px}}
  @media(min-width:1024px){
    .shell-inner{padding-left:32px;padding-right:32px}.header-inner{gap:16px}.menu-button{display:none}.desktop-nav{display:flex}.mobile-nav{display:none}
    .header-account.member{display:inline-flex}
  }
  @media(min-width:1280px){.desktop-nav{gap:24px}.header-search-form{display:block}.header-search-icon{display:none!important}}
`;

export function siteHeader(active: SiteShellActive = ''): string {
  const desktop = CORE.slice(1).map((item) => (
    `<a href="${item.href}"${item.key === active ? ' class="active" aria-current="page"' : ''}>${item.label}</a>`
  )).join('');
  const mobile = CORE.map((item) => (
    `<a href="${item.href}"${item.key === active ? ' class="active" aria-current="page"' : ''}>${item.label}</a>`
  )).join('');
  return `<a href="#main-content" class="skip-link">본문으로 건너뛰기</a>
  <header class="site-header" data-pagefind-ignore>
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
          <input id="site-search" name="q" type="search" role="combobox" aria-expanded="false" aria-controls="search-results" aria-autocomplete="list" placeholder="검색" autocomplete="off" aria-label="기사 검색" />
          <div id="search-results" class="search-results" role="listbox" aria-label="검색 제안" hidden></div>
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
        <a class="brand brand-dark" href="/" aria-label="메타스펙 홈">${brand(24)}</a>
        <button class="drawer-close" id="menu-close" type="button">닫기</button>
      </div>
      <nav aria-label="전체 메뉴">
        <ul>
          <li><a href="/">홈</a></li>
          <li><a href="/category/news/">게임 소식</a></li>
          <li><a href="/category/reviews/">게임 리뷰</a></li>
          <li><div class="menu-parent"><a href="/community/">커뮤니티</a><button type="button" class="menu-toggle" data-menu-toggle data-menu-prefixes="/community/,/badges/" aria-expanded="false" aria-controls="menu-children-community" aria-label="커뮤니티 하위 메뉴 열기"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div><ul id="menu-children-community" class="menu-children" hidden><li><a class="sub-link" href="/community/free/">자유 게시판</a></li><li><a class="sub-link" href="/community/question/">질문 게시판</a></li><li><a class="sub-link" href="/community/guide/">공략 게시판</a></li><li><a class="sub-link" href="/community/info/">정보 게시판</a></li><li><a class="sub-link" href="/community/discussion/">토론 게시판</a></li><li><a class="sub-link" href="/community/write/">글쓰기</a></li><li><a class="sub-link" href="/badges/">배지 도감</a></li></ul></li>
          <li><div class="menu-parent"><a href="/games/">게임 정보</a><button type="button" class="menu-toggle" data-menu-toggle data-menu-prefixes="/games/,/score/,/calendar/" aria-expanded="false" aria-controls="menu-children-game-info" aria-label="게임 정보 하위 메뉴 열기"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div><ul id="menu-children-game-info" class="menu-children" hidden><li><a class="sub-link" href="/games/">게임 목록</a></li><li><a class="sub-link" href="/score/">메타스펙 스코어</a></li><li><a class="sub-link" href="/calendar/">게임 일정</a></li></ul></li>
          <li><div class="menu-parent"><a href="/events/">참여</a><button type="button" class="menu-toggle" data-menu-toggle data-menu-prefixes="/events/,/preregistration/,/quests/,/shop/" aria-expanded="false" aria-controls="menu-children-participate" aria-label="참여 하위 메뉴 열기"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div><ul id="menu-children-participate" class="menu-children" hidden><li><a class="sub-link" href="/preregistration/">사전예약</a></li><li><a class="sub-link" href="/events/">이벤트</a></li><li><a class="sub-link" href="/quests/">퀘스트</a></li><li><a class="sub-link" href="/shop/">상점</a></li></ul></li>
          <li><a href="/search/">검색</a></li>
          <li><a href="/about/">사이트 소개</a></li>
        </ul>
        <section aria-labelledby="menu-section-account">
          <h2 id="menu-section-account">내 계정</h2>
          <ul>
            <li id="drawer-notifications-item" hidden><a class="account-link" href="/settings/#notifications" id="drawer-notifications">알림</a></li>
            <li><a class="account-link" href="/login/" id="drawer-account">로그인</a></li>
            <li id="drawer-signup-item"><a class="account-link" href="/signup/">회원가입</a></li>
          </ul>
        </section>
      </nav>
    </aside>
  </header>`;
}

export function siteFooter(): string {
  return `<footer class="site-footer" data-pagefind-ignore>
    <div class="shell-inner footer-inner">
      <div class="footer-top">
        <div>
          <p class="footer-brand"><a href="/" aria-label="메타스펙 홈">${brand(23)}</a></p>
          <p class="footer-about"><a href="/">메타스펙</a>은 게임 소식과 리뷰, 게임별 정보와 커뮤니티를 데이터로 분석해 제공하는 게임 포털입니다.</p>
          <p class="footer-contact">
            <a href="https://x.com/metaspecdaily" rel="me noopener" target="_blank">X @metaspecdaily</a>
            <!--email_off--><a href="mailto:contact@metaspecdaily.com">contact@metaspecdaily.com</a><!--/email_off-->
          </p>
        </div>
        <nav class="footer-nav" aria-label="사이트 안내">
          <div class="footer-col"><h2>메뉴</h2><a href="/category/news/">게임 소식</a><a href="/category/reviews/">게임 리뷰</a><a href="/community/">커뮤니티</a><a href="/score/">메타스펙 스코어</a><a href="/calendar/">게임 일정</a></div>
          <div class="footer-col"><h2>안내</h2><a href="/about/">사이트 소개</a><a href="/privacy/">개인정보처리방침</a><a href="/terms/">이용약관</a><a href="/contact/">문의하기</a></div>
        </nav>
      </div>
      <p class="footer-note">© 2026 <a href="/">메타스펙</a>. 편집인 전현민.</p>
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
    document.querySelectorAll('[data-menu-toggle]').forEach((button) => {
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      const setOpen = (open) => {
        button.setAttribute('aria-expanded', String(open));
        if (panel) panel.hidden = !open;
      };
      button.addEventListener('click', () => setOpen(button.getAttribute('aria-expanded') !== 'true'));
      const prefixes = (button.dataset.menuPrefixes || '').split(',').filter(Boolean);
      if (prefixes.some((prefix) => location.pathname.startsWith(prefix))) setOpen(true);
    });
    openButton?.addEventListener('click', () => setMenu(true));
    closeButton?.addEventListener('click', () => setMenu(false));
    overlay?.addEventListener('click', () => setMenu(false));
    addEventListener('keydown', (event) => { if (event.key === 'Escape' && drawer && !drawer.hidden) setMenu(false); });


    // 서랍 안에서는 Tab이 밖으로 새지 않게 한다. 정적 페이지와 같은 동작이다.
    addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || !drawer || drawer.hidden) return;
      const items = Array.from(drawer.querySelectorAll('a[href],button:not([disabled])'))
        .filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });

    // 데스크톱 검색 제안. 정적 페이지 헤더와 같은 색인과 같은 구성이다.
    const searchInput = document.getElementById('site-search');
    const searchBox = document.getElementById('search-results');
    let searchIndex = null;
    const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    searchInput?.addEventListener('input', async () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) { if (searchBox) searchBox.hidden = true; searchInput.setAttribute('aria-expanded', 'false'); return; }
      searchIndex ??= await fetch('/search-index.json').then((r) => r.json()).catch(() => ({ games: [], posts: [] }));
      const compactQ = q.replace(/[^a-z0-9가-힣]/g, '');
      const games = searchIndex.games.filter((g) => (g.search ?? g.name.toLowerCase()).includes(compactQ)).slice(0, 3);
      const posts = searchIndex.posts.filter((post) => (post.title + ' ' + post.game + ' ' + (post.gameAliases ?? []).join(' ') + ' ' + post.tags.join(' ')).toLowerCase().includes(q)).slice(0, 6);
      const matchedSlugs = new Set(games.map((g) => g.slug));
      const related = searchIndex.games.filter((g) => !matchedSlugs.has(g.slug)).map((g) => {
        let score = 0;
        for (const m of games) {
          if (g.developer && g.developer === m.developer) score += 3;
          score += (g.genres ?? []).filter((x) => (m.genres ?? []).includes(x)).length * 2;
          if (g.name.split(/[:\s]/)[0] === m.name.split(/[:\s]/)[0]) score += 2;
        }
        return { g, score };
      }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (b.g.ccu ?? 0) - (a.g.ccu ?? 0)).slice(0, 4).map((x) => x.g);
      if (!searchBox) return;
      searchBox.innerHTML =
        (games.length ? '<p class="group">관련 게임</p>' + games.map((g) => '<a class="result" href="' + (g.hub ? '/games/' + g.slug + '/' : '/search/?q=' + encodeURIComponent(g.name)) + '">' + (g.thumb ? '<img src="' + escHtml(g.thumb) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<span>' + escHtml(g.name) + ' <span class="count">기사 ' + g.count + '건</span></span></a>').join('') : '') +
        (related.length ? '<p class="group">연관 게임</p><p class="chips">' + related.map((g) => '<a href="/games/' + g.slug + '/">' + escHtml(g.name) + '</a>').join('') + '</p>' : '') +
        (posts.length ? '<p class="group">기사</p>' + posts.map((post) => '<a class="result" href="/posts/' + post.id + '/">' + (post.thumb ? '<img src="' + escHtml(post.thumb) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '<span><span class="count">' + escHtml(post.category) + '</span> ' + escHtml(post.title) + '</span></a>').join('') : '') ||
        '<p class="empty">검색 결과가 없습니다.</p>';
      searchBox.hidden = false;
      searchInput.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('form[role="search"]') && searchBox) searchBox.hidden = true;
    });

    // 모바일 좌우 스와이프로 핵심 메뉴를 넘긴다. 정적 페이지와 같은 규칙이다.
    (() => {
      const routes = ['/', '/category/news/', '/category/reviews/', '/community/'];
      const path = location.pathname;
      const current = routes.findIndex((r) => (r === '/' ? path === '/' : path.startsWith(r)));
      if (current < 0 || matchMedia('(min-width: 1024px)').matches) return;
      let startX = 0, startY = 0, tracking = false;
      const main = document.querySelector('#main-content');
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const reset = (animate) => {
        if (!main) return;
        main.style.transition = animate && !reduced ? 'transform 220ms ease' : '';
        main.style.transform = '';
        if (animate) setTimeout(() => { main.style.transition = ''; }, 240);
      };
      addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        tracking = !e.target.closest('input,textarea,select,[data-no-swipe],#menu-drawer,table') &&
          !(drawer && !drawer.hidden);
        if (tracking) {
          let el = e.target;
          while (el && el !== document.body) {
            if (el.scrollWidth > el.clientWidth + 4 && getComputedStyle(el).overflowX !== 'visible') { tracking = false; break; }
            el = el.parentElement;
          }
        }
        startX = t.clientX; startY = t.clientY;
      }, { passive: true });
      addEventListener('touchmove', (e) => {
        if (!tracking || !main || reduced) return;
        const t = e.touches[0];
        const dx = t.clientX - startX, dy = t.clientY - startY;
        if (Math.abs(dy) > Math.abs(dx)) { reset(true); return; }
        const next = current + (dx < 0 ? 1 : -1);
        const edge = next < 0 || next >= routes.length;
        main.style.transition = 'none';
        main.style.transform = 'translateX(' + dx * (edge ? 0.12 : 0.35) + 'px)';
      }, { passive: true });
      addEventListener('touchend', (e) => {
        if (!tracking) return; tracking = false;
        const t = e.changedTouches[0];
        const dx = t.clientX - startX, dy = t.clientY - startY;
        const next = current + (dx < 0 ? 1 : -1);
        if (Math.abs(dx) < 72 || Math.abs(dy) > 56 || next < 0 || next >= routes.length) { reset(true); return; }
        if (main && !reduced) {
          main.style.transition = 'transform 200ms ease, opacity 200ms ease';
          main.style.transform = 'translateX(' + (dx < 0 ? -48 : 48) + 'px)';
          main.style.opacity = '0.35';
          setTimeout(() => { location.href = routes[next]; }, 190);
        } else {
          location.href = routes[next];
        }
      }, { passive: true });
      addEventListener('touchcancel', () => { tracking = false; reset(true); }, { passive: true });
    })();

    const avatarPattern = /^\\/api\\/portal\\/profile-image\\?token=[0-9a-f-]{36}$/i;
    let equippedFrame = '', equippedDeco = '';
    try {
      equippedFrame = localStorage.getItem('ms_member_frame') ?? '';
      equippedDeco = localStorage.getItem('ms_member_deco') ?? '';
    } catch {}
    const decoPaths = {'deco-crown':'M3 8l4.5 4L12 5l4.5 7L21 8l-1.6 10H4.6z','deco-star':'M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z','deco-flame':'M12 2c1 3.4-2.2 5-2.2 7.8a4.4 4.4 0 0 0 8.8 0c0-1.6-.8-3-1.6-4.3C16.2 7 14.8 8.4 13.6 8.4 14.5 6.2 13.8 3.8 12 2z'};
    const applyAvatarDecor = () => {
      const box = document.getElementById('header-profile-image');
      if (!box) return;
      box.querySelector('.ms-frame-art')?.remove();
      const frameArt = {'frame-orange':'frame-ember-ring','frame-gold':'frame-gold-ring','frame-holo':'frame-holo-ring'}[equippedFrame];
      if (frameArt) {
        const art = document.createElement('img');
        art.className = 'ms-frame-art ' + equippedFrame; art.src = '/shop-art/' + frameArt + '.webp'; art.alt = '';
        box.appendChild(art);
      }
      box.querySelector('.ms-avatar-deco')?.remove();
      if (decoPaths[equippedDeco]) {
        const badge = document.createElement('span');
        badge.className = 'ms-avatar-deco';
        badge.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="' + decoPaths[equippedDeco] + '"/></svg>';
        box.appendChild(badge);
      }
    };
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
          applyAvatarDecor();
        });
        probe.src = avatar;
      } else if (!shown || !nickname) {
        box.textContent = initial;
      }
      applyAvatarDecor();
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
            localStorage.removeItem('ms_member_frame');
            localStorage.removeItem('ms_member_deco');
          } catch {}
          equippedFrame = ''; equippedDeco = '';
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
              if (image.frame) localStorage.setItem('ms_member_frame', image.frame);
              else localStorage.removeItem('ms_member_frame');
              if (image.deco) localStorage.setItem('ms_member_deco', image.deco);
              else localStorage.removeItem('ms_member_deco');
            } catch {}
            equippedFrame = image.frame ?? ''; equippedDeco = image.deco ?? '';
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
