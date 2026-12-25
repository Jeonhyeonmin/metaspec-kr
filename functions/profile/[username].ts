// 회원 프로필(소개) SSR. 닉네임으로 Supabase 원본을 찾고 활동은 D1 실제
// 집계만 보여준다. 이메일·연령·동의 같은 개인정보는 어떤 경우에도 넣지 않는다.
// 본인에게는 소개·링크·커버를 꾸미는 편집과 설정 진입을 보여준다.
import { supabaseJson, type AuthEnv } from '../api/auth/_lib';
import {
  badgesFromStats, collectGrowthStats, dateLabel, displayGameName, ensurePortalSchema, levelForXp, portalOpen,
  PROFILE_COVER_STYLES, syncMemberGrowth, xpFromStats, type GrowthStats, type PortalEnv,
} from '../api/portal/_lib';
import { siteFooter, siteHeader, siteShellHead, siteShellScript, SITE_SHELL_CSS } from '../_site-shell';
import { SHOP_COSMETICS_ENABLED } from '../api/portal/_shop';
// 게임 일정은 캘린더와 같은 정적 데이터를 쓴다. 관심 게임 일정만 골라 보여준다.
import scheduleData from '../../src/data/schedule.json';
import eventsData from '../../src/data/events.json';
import calendarData from '../../src/data/calendar.json';

type Env = AuthEnv & PortalEnv;

const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string
));

const COVER_LABELS: Record<string, string> = {
  charcoal: '차콜', orange: '오렌지', gray: '그레이', green: '그린', blue: '블루', plum: '플럼',
};

// 관심 게임 대표 이미지는 게임 DB 공식 헤더만 쓴다. 기사 이미지는 쓰지 않는다.
// 스팀에 없어 DB 헤더가 없는 게임은 공식 키아트를 수동 지정한다(허브와 같은 규칙).
const MANUAL_GAME_IMAGES: Record<string, string> = {
  'gta-6': 'https://cms-static-prod.ros.rockstargames.com/images/18izrhn535ym/4Y9ndYVEuDqZwNHX8BBQDw/bb6935bf1cfe88539720ba62536f1278/5JWPvGRU4Kht1msf5Dz8tD.jpg?w=1200&fm=webp',
};
const GAME_IMAGE_HOSTS = new Set([
  'shared.akamai.steamstatic.com', 'is1-ssl.mzstatic.com', 'cms-static-prod.ros.rockstargames.com',
]);
function officialGameImage(slug: string, value: unknown): string {
  const manual = MANUAL_GAME_IMAGES[slug];
  if (manual) return manual;
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:' && GAME_IMAGE_HOSTS.has(url.hostname) ? url.href : '';
  } catch { return ''; }
}

interface UpcomingItem {
  date: string; until?: string; title: string; type: string; gameSlug: string; link?: string;
}

/** 관심 게임의 다가오는 일정. 캘린더와 같은 데이터에서 게임이 연결된 것만 고른다. */
function upcomingSchedule(slugs: Set<string>, releaseDates: Map<string, string>, today: string): UpcomingItem[] {
  const items: UpcomingItem[] = [];
  const add = (item: UpcomingItem) => {
    if (!slugs.has(item.gameSlug)) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return;
    if ((item.until && /^\d{4}-\d{2}-\d{2}$/.test(item.until) ? item.until : item.date) < today) return;
    if (items.some((v) => v.date === item.date && v.title === item.title && v.gameSlug === item.gameSlug)) return;
    items.push(item);
  };
  for (const e of scheduleData as any[]) {
    add({ date: String(e.date ?? ''), until: e.until, title: String(e.title ?? ''), type: String(e.type ?? '일정'), gameSlug: String(e.gameSlug ?? ''), link: e.link });
  }
  for (const e of eventsData as any[]) {
    add({ date: String(e.at ?? '').slice(0, 10), until: e.until, title: String(e.name ?? ''), type: String(e.type ?? '행사'), gameSlug: String(e.gameSlug ?? ''), link: e.link });
  }
  for (const e of calendarData as any[]) {
    add({ date: String(e.date ?? ''), until: e.until, title: String(e.game ?? ''), type: String(e.type ?? '일정'), gameSlug: String(e.gameSlug ?? ''), link: e.link });
  }
  // 일정 데이터에 없어도 출시일이 미래면 출시 일정으로 보여준다. 지어낸 날짜는 아니다.
  for (const [slug, releaseDate] of releaseDates) {
    if (releaseDate > today && !items.some((v) => v.gameSlug === slug && /출시/.test(v.type))) {
      items.push({ date: releaseDate, title: '출시', type: '출시', gameSlug: slug });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'ko')).slice(0, 5);
}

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
  main{width:100%;max-width:1240px;margin:0 auto;padding:0 16px 64px}
  .cover{height:112px;margin:0 -16px;position:relative;overflow:hidden}
  .cover-charcoal{background:linear-gradient(120deg,#16191e 55%,#2a303a)}
  .cover-orange{background:linear-gradient(120deg,#c73e00,#ff5500 70%)}
  .cover-gray{background:linear-gradient(120deg,#6b7280,#a8b0bc)}
  .cover-green{background:linear-gradient(120deg,#14532d,#22c55e 130%)}
  .cover-blue{background:linear-gradient(120deg,#1e3a5f,#3b82f6 130%)}
  .cover-plum{background:linear-gradient(120deg,#3b1d4e,#8b5cf6 130%)}
  .cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  /* 아바타만 배너에 겹치고 닉네임·가입일은 아바타 아래에 둔다.
     옆에 두면 배너 경계와 아바타 높이에 끼어 위치가 애매해진다. */
  .profile-head{display:flex;flex-direction:column;align-items:flex-start;position:relative;z-index:2}
  .avatar{position:relative;width:80px;height:80px;flex:none;margin-top:-40px;margin-bottom:12px;margin-left:10px;border-radius:999px;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:800;box-shadow:0 0 0 3px #fff,0 2px 10px rgba(22,25,30,.18)}
  .avatar.has-frame{box-shadow:0 2px 10px rgba(22,25,30,.18)}
  .avatar img:not(.ms-frame-art){position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:999px;z-index:1}
  .avatar.has-frame img:not(.ms-frame-art){inset:3%;width:94%;height:94%}
  .profile-title{min-width:0;margin-top:12px}
  h1{font-size:24px;font-weight:800;display:inline;letter-spacing:-.03em;margin:0;word-break:break-all;line-height:1.2}
  .joined{display:flex;flex-wrap:wrap;gap:3px 9px;color:#6b7280;font-size:12.5px;margin:5px 0 0}
  .level-text{color:#2b3038;font-weight:700}
  .level-text b{color:#c73e00;font-weight:800}
  .bio{margin:10px 0 0;font-size:15px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
  .bio-empty{color:#8a94a3}
  .profile-link{display:inline-flex;align-items:center;gap:5px;margin-top:7px;font-size:13px;font-weight:700;color:#c73e00;text-decoration:none;word-break:break-all}
  .profile-link:hover{text-decoration:underline;text-underline-offset:3px}
  #profile-link-wrap{margin:0}
  .owner-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}
  .owner-tools .btn{min-height:32px;padding:0 11px;font-size:13px}
  .owner-tools .btn.primary{background:#16191e;border-color:#16191e}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 16px;border:1px solid #d5dae1;background:#fff;color:#16191e;font-size:14px;font-weight:800;text-decoration:none;cursor:pointer;font-family:inherit;transition:border-color .15s,background .15s,color .15s}
  .btn:hover{border-color:#16191e}
  .btn.primary:hover{background:#e64a00;border-color:#e64a00}
  .owner-tools .btn.primary:hover{background:#2a303a;border-color:#2a303a}
  .btn.primary{background:#ff5500;border-color:#ff5500;color:#fff}
  .btn[disabled]{opacity:.55;cursor:default}
  /* 숫자 요약은 큰 카드 3개 대신 한 줄로 둔다. 카드 안쪽 빈 공간을 없앤다. */
  .stats{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 20px;margin:16px 0 0;padding-top:14px;border-top:1px solid #e2e5ea}
  .stat{display:flex;align-items:baseline;gap:5px}
  .stat dt{font-size:12.5px;color:#6b7280;white-space:nowrap}.stat dd{order:-1;margin:0;font-size:17px;font-weight:800;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
  /* 본문 제목 규칙이 푸터 메뉴 제목(h2)까지 건드리지 않게 main으로 한정한다. */
  main h2{display:flex;align-items:center;gap:7px;font-size:15px;font-weight:800;margin:44px 0 12px;letter-spacing:-.02em}
  main h2::before{content:"";flex:none;width:7px;height:7px;background:#ff5500}
  .interest-grid{display:block}
  .interest-card{display:flex;align-items:center;gap:16px;padding:16px 0;border-bottom:1px solid #e2e5ea;text-decoration:none}
  .interest-card:hover .interest-name{color:#c73e00}
  .interest-card:focus-visible{outline:2px solid #ff5500;outline-offset:2px}
  .interest-thumb{position:relative;flex:none;width:128px;aspect-ratio:460/215;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;overflow:hidden}
  .interest-thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .interest-body{display:block;min-width:0}
  .interest-name{display:block;font-size:15px;transition:color .15s;font-weight:800;line-height:1.35;word-break:keep-all}
  .interest-meta{display:flex;flex-wrap:wrap;gap:3px 10px;margin-top:3px;font-size:12px;color:#6b7280}
  .interest-score{color:#c73e00;font-weight:800}
  .interest-arrow{margin-left:auto;flex:none;color:#b6bdc8;font-size:15px;transition:color .15s,transform .15s}
  .interest-card:hover .interest-arrow{color:#ff5500;transform:translateX(2px)}
  .schedule-list{list-style:none;margin:0;padding:0}
  .schedule-item{display:flex;gap:12px;align-items:flex-start;padding:12px 0;text-decoration:none}
  .schedule-item{border-bottom:1px solid #e2e5ea}
  .schedule-item:hover .schedule-title{color:#c73e00}
  .schedule-date{flex:none;text-align:center;min-width:52px}
  .schedule-date strong{display:block;font-size:14px;font-variant-numeric:tabular-nums}
  .schedule-date span{display:block;font-size:11px;font-weight:800;color:#c73e00;margin-top:2px}
  .schedule-title{font-size:14px;font-weight:700;line-height:1.45}
  .schedule-meta{font-size:12px;color:#6b7280;margin-top:3px}
  .tabs{display:flex;gap:20px;border-bottom:1px solid #d5dae1;margin-top:44px;overflow-x:auto}
  .tab{border:0;background:none;padding:9px 1px;font-size:15px;transition:color .15s;font-weight:800;color:#6b7280;cursor:pointer;font-family:inherit;border-bottom:2px solid transparent;margin-bottom:-1px}
  .tab[aria-selected="true"]{color:#16191e;border-bottom-color:#ff5500}
  ul.list{list-style:none;margin:0;padding:0}
  #guestbook-count{color:#8a94a3;font-size:13px;font-weight:700}
  .item{padding:13px 0;border-bottom:1px solid #e2e5ea}
  .item a.title{font-weight:700;text-decoration:none;font-size:15.5px;transition:color .15s;line-height:1.45}
  .item a.title:hover{color:#c73e00}
  .meta{color:#6b7280;font-size:12.5px;margin-top:5px;display:flex;flex-wrap:wrap;gap:4px 9px}
  .comment-body{margin:5px 0 0;font-size:14px;line-height:1.6;color:#333a45;word-break:break-word}
  .empty{padding:20px 0;color:#8a94a3;font-size:13.5px}
  .edit-panel{background:#fff;border:1px solid #e2e5ea;padding:18px;margin-top:16px}
  .edit-panel h2{margin:0 0 4px;padding:0;border:0;font-size:16px}
  .edit-panel h2::before{content:none}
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
  .btn.small{min-height:36px;padding:0 12px;font-size:13px}
  .media-editor{border:1px solid #e2e5ea;padding:14px}
  .media-row{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .avatar-preview{position:relative;width:72px;height:72px;flex:none;border-radius:999px;background:#2a303a;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:800;overflow:hidden}
  .avatar-preview img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .banner-preview{position:relative;width:100%;aspect-ratio:3/1;overflow:hidden;margin-bottom:12px}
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
  .profile-layout{display:block}
  .level-card{margin-top:13px}
  .level-top{display:flex;align-items:baseline;gap:6px}
  .level-num{font-size:12.5px;font-weight:700;color:#2b3038}
  .level-name{font-size:12.5px;font-weight:700;color:#c73e00}
  .level-xp{margin-left:auto;font-size:12px;color:#8a94a3;font-variant-numeric:tabular-nums}
  .xp-bar{height:5px;background:#e6e9ee;margin-top:7px;overflow:hidden}
  .xp-fill{height:100%;background:linear-gradient(90deg,#ff5500,#ff7a1a)}
  .level-hint{font-size:12px;color:#8a94a3;margin:5px 0 0}
  /* 뱃지: 어두운 세로 직사각형 카드 안에 마름모 메달과 이름, 획득 상태를
     함께 넣고 좌우로 넘겨 본다. 획득은 색 그대로+체크, 미획득은 흑백+자물쇠. */
  .badge-head{display:flex;align-items:center;gap:8px;margin:44px 0 4px}
  .badge-head h2{margin:0;padding:0;border:0}
  .badge-codex-link{font-size:12px;font-weight:700;color:#8a94a3;text-decoration:none}.badge-codex-link:hover{text-decoration:underline;text-underline-offset:3px}
  .badge-count{font-size:13px;font-weight:800;color:#8a94a3;font-variant-numeric:tabular-nums}
  .badge-nav{margin-left:auto;display:flex;gap:6px}
  .badge-nav button{width:28px;height:28px;border:1px solid transparent;background:transparent;color:#8a94a3;transition:color .15s,border-color .15s;font-size:16px;line-height:1;cursor:pointer;font-family:inherit}
  .badge-nav button:hover{border-color:#d5dae1;color:#16191e}
  .badge-rail{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;padding:14px 0 10px;scrollbar-width:none;-webkit-overflow-scrolling:touch}
  .badge-rail::-webkit-scrollbar{display:none}
  .badge{position:relative;flex:0 0 118px;scroll-snap-align:start;display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 8px 12px;background:#1d2026;border:1px solid #2c3038;cursor:pointer;font-family:inherit;text-align:center}
  .badge-art{display:block;width:96px;height:96px;padding:3px;background:linear-gradient(145deg,#3a3f47,#23262d);transition:transform .15s}
  .badge-art[data-rarity="희귀"]{background:linear-gradient(145deg,#6b7684,#454d59)}
  .badge-art[data-rarity="영웅"]{background:linear-gradient(145deg,#e8ecf1,#9aa3ae 55%,#c9ced6)}
  .badge-art[data-rarity="전설"]{background:linear-gradient(145deg,#ff7a26,#c23e00)}
  .badge-art[data-rarity="신화"]{background:linear-gradient(145deg,#e6eaef,#b9c6d4 30%,#ff5500 55%,#d9cfd8 80%,#e6eaef)}
  .badge img{width:100%;height:100%;object-fit:cover;display:block}
  .badge:hover{border-color:#3d434f}
  .badge:hover .badge-art{transform:translateY(-2px)}
  .badge .badge-name{font-size:12.5px;font-weight:800;line-height:1.3;color:#e8ebf0;word-break:keep-all}
  .badge .badge-progress{margin-top:auto;font-size:11px;line-height:1.45;color:#8a94a3;font-variant-numeric:tabular-nums;white-space:pre-line}
  .badge.earned .badge-progress{color:#ff8a3d;font-weight:800}
  .badge .badge-date{font-size:10.5px;line-height:1.4;color:#8a94a3;font-variant-numeric:tabular-nums}
  .badge:not(.earned) .badge-name{color:#aeb6c2}
  .badge:not(.earned) img{filter:grayscale(1) brightness(.72)}
  .badge:focus-visible,.badge-nav button:focus-visible,.tab:focus-visible,.btn:focus-visible{outline:2px solid #ff5500;outline-offset:2px}
  dialog.badge-dialog{border:1px solid #343943;background:#23262d;padding:22px;max-width:min(320px,calc(100vw - 32px));color:#f2f4f7;font-family:inherit;text-align:center}
  dialog.badge-dialog::backdrop{background:rgba(22,25,30,.55)}
  .badge-dialog-art{display:block;width:176px;height:176px;padding:4px;margin:0 auto 12px;background:linear-gradient(145deg,#3a3f47,#23262d)}
  .badge-dialog-art[data-rarity="희귀"]{background:linear-gradient(145deg,#6b7684,#454d59)}
  .badge-dialog-art[data-rarity="영웅"]{background:linear-gradient(145deg,#e8ecf1,#9aa3ae 55%,#c9ced6)}
  .badge-dialog-art[data-rarity="전설"]{background:linear-gradient(145deg,#ff7a26,#c23e00)}
  .badge-dialog-art[data-rarity="신화"]{background:linear-gradient(145deg,#e6eaef,#b9c6d4 30%,#ff5500 55%,#d9cfd8 80%,#e6eaef)}
  .badge-dialog img{width:100%;height:100%;object-fit:cover;display:block}
  .badge-dialog img.locked{filter:grayscale(1) brightness(.72)}
  .badge-dialog h3{margin:0 0 4px;font-size:18px}
  .badge-dialog .badge-rarity{font-size:12px;font-weight:800;color:#ffb25e;margin:0 0 8px}
  .badge-dialog p{margin:6px 0;font-size:14px;line-height:1.6;color:#c6ccd6}
  .badge-dialog #badge-dialog-progress{white-space:pre-line}
  .badge-dialog .edit-actions{justify-content:center}

span img.ms-frame-art{position:absolute;left:50%;top:50%;right:auto;bottom:auto;transform:translate(-50%,-50%);height:auto;max-width:none;object-fit:contain;border-radius:0;pointer-events:none;z-index:3}
.ms-frame-art.frame-orange{width:122%}
.ms-frame-art.frame-gold{width:126%}
.ms-frame-art.frame-holo{width:132%}
  
@keyframes ms-frame-pulse{0%,100%{filter:brightness(1)}50%{filter:brightness(1.18)}}
@keyframes ms-deco-float{0%,100%{transform:translateY(0) rotate(-4deg)}50%{transform:translateY(-2px) rotate(4deg)}}
.avatar-deco{animation:ms-deco-float 2.8s ease-in-out infinite;position:absolute;right:-7px;top:-9px;width:30px;height:30px;color:#ffb25e;z-index:2;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
  .avatar-deco svg{width:100%;height:100%}
  .cover.banner-grid{background:linear-gradient(135deg,#2a1a12,#16191e 70%)}.cover.banner-grid::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,transparent 0 15px,rgba(255,122,26,.32) 15px 16px),repeating-linear-gradient(90deg,transparent 0 15px,rgba(255,122,26,.32) 15px 16px),repeating-linear-gradient(0deg,transparent 0 7px,rgba(255,255,255,.07) 7px 8px)}
  .cover.banner-holo{background:linear-gradient(115deg,#dfe6ee,#b9c6d4 25%,#e8d9e8 45%,#cfe3dd 65%,#f0e6cf 85%,#dfe6ee);background-size:220% 100%;animation:ms-aurora 7s ease-in-out infinite}.cover.banner-holo::after{content:"";position:absolute;inset:0;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.45) 50%,transparent 70%);background-size:220% 100%;animation:ms-aurora 7s ease-in-out infinite}
  h1.name-orange{color:#ff5500}
  .cover.banner-ember{background:radial-gradient(90% 140% at 15% 0%,rgba(94,200,255,.5),transparent 55%),radial-gradient(90% 140% at 85% 10%,rgba(180,94,255,.5),transparent 55%),linear-gradient(120deg,#123a3a,#1b1e3a 55%,#3a1b2e)}.cover.banner-ember::after{content:"";position:absolute;inset:0;background:linear-gradient(115deg,transparent 25%,rgba(94,224,138,.35) 45%,rgba(94,200,255,.3) 60%,transparent 80%);background-size:220% 100%;animation:ms-aurora 7s ease-in-out infinite}
  @keyframes ms-aurora{0%,100%{background-position:0% 0}50%{background-position:100% 0}}
  h1.name-holo{background:linear-gradient(90deg,#ff5a5a,#ffb25e,#ffe95e,#5ee08a,#5ec8ff,#b45eff);background-size:220% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:ms-aurora 6s ease-in-out infinite}
  @media(prefers-reduced-motion:reduce){.cover.banner-ember::after,h1.name-holo{animation:none}}
  h1.name-gradient{background:linear-gradient(90deg,#b8860b,#ffd700 40%,#fff2b0 55%,#d4af37);-webkit-background-clip:text;background-clip:text;color:transparent}
  .qa-card{margin-top:44px}
  .qa-head{display:flex;align-items:baseline;gap:8px;margin:0 0 16px}
  .qa-head h2{margin:0}
  .qa-head span{font-size:12px;font-weight:800;color:#8a94a3}
  .qa-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
  .qa-game{display:block;text-decoration:none;border:1px solid #e2e5ea;background:#fff;overflow:hidden;border-radius:4px}
  .qa-game:hover{border-color:#c9d0da}
  .qa-game:hover .qa-name{color:#c73e00}
  .qa-thumb{position:relative;display:block;aspect-ratio:460/215;background:#16191e;overflow:hidden}
  .qa-thumb img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .qa-thumb::after{content:"";position:absolute;inset:auto 0 0;height:44%;background:linear-gradient(transparent,rgba(10,12,16,.72))}
  .qa-tag{position:absolute;left:10px;bottom:10px;z-index:1;display:inline-flex;align-items:center;gap:6px;background:rgba(16,19,24,.86);color:#fff;font-size:11.5px;font-weight:800;padding:4px 8px}
  .qa-tag i{width:6px;height:6px;background:#ff5500;flex:none}
  .qa-thumb-name{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;color:#fff;font-size:17px;font-weight:800;word-break:keep-all}
  .qa-body{display:block;padding:14px 16px 16px}
  .qa-q{display:block;font-size:11.5px;font-weight:800;letter-spacing:.02em;color:#8a94a3;margin:0}
  .qa-name{display:block;margin-top:3px;font-size:16px;font-weight:800;line-height:1.35;color:#16191e;word-break:keep-all;transition:color .15s}
  .qa-platform{grid-column:1/-1;border:1px solid #e2e5ea;background:#fff;padding:18px;border-radius:4px}
  .qa-platform .qa-q{margin-bottom:12px}
  .qa-chips{display:flex;flex-wrap:wrap;gap:8px}
  .qa-chip{display:inline-flex;align-items:center;gap:7px;border:1px solid #d5dae1;background:#f2f4f7;padding:7px 13px;font-size:13px;font-weight:800;color:#16191e;border-radius:999px}
  .qa-chip svg,.qa-pick button svg{flex:none;width:16px;height:16px}
  .qa-chip.platform{background:#16191e;border-color:#16191e;color:#fff}
  .qa-chip.platform svg{color:#ff7a1a}
  @media(max-width:560px){.qa-grid{grid-template-columns:1fr}.qa-thumb{aspect-ratio:460/200}}
  .qa-pick-group{margin-top:10px}
  .qa-pick-label{display:block;font-size:12.5px;font-weight:800;color:#5b6572;margin-bottom:7px}
  .qa-pick{display:flex;flex-wrap:wrap;gap:8px}
  .qa-pick button{display:inline-flex;align-items:center;gap:7px;border:1px solid #d5dae1;background:#fff;padding:9px 14px;font-size:13.5px;font-weight:800;color:#3c434e;border-radius:999px;font-family:inherit;cursor:pointer;transition:background .12s,color .12s,border-color .12s}
  .qa-pick button:hover{border-color:#16191e;color:#16191e}
  .qa-pick button[aria-pressed="true"]{background:#16191e;border-color:#16191e;color:#fff}
  .qa-pick button[aria-pressed="true"] svg{color:#ff7a1a}
  .game-picker{position:relative}
  .game-picker-results{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);max-height:280px;overflow-y:auto;border:1px solid #d5dae1;background:#fff;box-shadow:0 12px 28px rgba(22,25,30,.16)}
  .game-picker-results button{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-bottom:1px solid #eef0f3;background:#fff;text-align:left;font-family:inherit;cursor:pointer}
  .game-picker-results button:hover{background:#f2f4f7}
  .game-picker-results img{flex:none;width:76px;aspect-ratio:460/215;object-fit:cover;background:#16191e}
  .game-picker-results span{font-size:14px;font-weight:700;color:#16191e}
  .game-selected{display:flex;align-items:center;gap:10px;border:1px solid #d5dae1;background:#f7f8fa;padding:8px 10px}
  .game-selected img{flex:none;width:76px;aspect-ratio:460/215;object-fit:cover;background:#16191e}
  .game-selected strong{flex:1;font-size:14.5px;font-weight:800;color:#16191e;word-break:keep-all}
  .game-selected button{flex:none;border:1px solid #d5dae1;background:#fff;padding:6px 10px;font-size:12.5px;font-weight:800;font-family:inherit;cursor:pointer}
  .qa-selects{display:flex;gap:8px}
  .qa-selects select{flex:1;min-width:0}
  .qa-empty{padding:10px 0;font-size:13px;color:#8a94a3;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .follow-row{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:14px}
  .follow-counts{display:flex;gap:14px}
  .follow-counts button{border:0;background:none;padding:0;font-family:inherit;cursor:pointer;font-size:13.5px;color:#5b6572}
  .follow-counts b{color:#16191e;font-size:15px}
  .follow-btn{border:1px solid #16191e;background:#16191e;color:#fff;padding:8px 18px;font-size:13.5px;font-weight:800;font-family:inherit;cursor:pointer;border-radius:4px;text-decoration:none}
  .follow-btn[aria-pressed="true"]{background:#fff;color:#16191e}
  .follow-btn:disabled{opacity:.55;cursor:wait}
  .follow-list{margin-top:12px;border:1px solid #e2e5ea;background:#fff;padding:6px 14px}
  .follow-list h3{font-size:13px;font-weight:800;margin:10px 0 4px;color:#16191e}
  .follow-list ul{list-style:none;margin:0;padding:0}
  .follow-list li{padding:8px 0;border-bottom:1px solid #eef0f3;font-size:14px;font-weight:700}
  .follow-list li:last-child{border-bottom:0}
  .follow-list a{color:#16191e;text-decoration:none}
  .follow-list a:hover{color:#c73e00}
  .follow-list .empty{padding:10px 0;font-size:13px;color:#8a94a3}
  .guestbook-form{margin-top:14px}
  .guestbook-form textarea{width:100%;border:1px solid #d5dae1;padding:10px 12px;font-size:15px;font-family:inherit;resize:vertical;min-height:64px;line-height:1.6}
  .guestbook-actions{display:flex;align-items:center;gap:10px;margin-top:10px}
  .guestbook-count{font-size:12px;color:#8a94a3;margin-left:auto;font-variant-numeric:tabular-nums}
  .gb-item{padding:11px 0;border-bottom:1px solid #e2e5ea}
  .gb-head{display:flex;align-items:center;gap:8px}
  .gb-author{font-weight:800;font-size:14px;text-decoration:none}
  .gb-author:hover{color:#c73e00}
  .gb-date{font-size:12px;color:#8a94a3}
  .gb-delete{margin-left:auto;border:0;background:none;color:#8a94a3;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;padding:4px}
  .gb-delete:hover{color:#b91c1c}
  .gb-body{margin:6px 0 0;font-size:14px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
  .more-row{padding:16px 0;text-align:center}
  @media(min-width:768px){
    main{padding:0 24px 64px}
    .cover{height:160px;margin:0 -24px}
    .avatar{width:96px;height:96px;margin-top:-46px;font-size:38px}
    .interest-thumb{width:140px}
    .badge{flex-basis:132px}
    .badge-art{width:108px;height:108px}
    .profile-title{margin-top:14px}
    h1{font-size:31px}
    .bio{max-width:760px}
    .edit-panel{padding:24px}
  }
  @media(min-width:1024px){
    main{padding:0 32px 64px}
    .cover{height:200px;margin:0 -32px}
    .avatar{width:112px;height:112px;margin-top:-54px;font-size:44px}
    .profile-layout{display:grid;grid-template-columns:360px minmax(0,1fr);gap:36px;align-items:start}
    .profile-main .qa-card{margin-top:44px}
    .profile-main .tabs{margin-top:44px}
    .profile-title{margin-top:16px}
    h1{font-size:34px}
    .joined{font-size:14px}
    .bio{font-size:16px}
    .stat dd{font-size:16px}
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
      // 관심 게임 공식 썸네일(스팀·앱스토어·Rockstar 공식)만 외부 이미지로 허용한다.
      'content-security-policy': "default-src 'self'; img-src 'self' blob: https://shared.akamai.steamstatic.com https://is1-ssl.mzstatic.com https://cms-static-prod.ros.rockstargames.com; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; script-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'",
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
  const [publicProfile, avatarRow, coverRow, posts, comments, interests, guestbook, followCounts, equippedItems] = await Promise.all([
    env.DB.prepare('SELECT bio, link_url, link_label, cover_style, qa_current_game, qa_waiting_game, qa_platform, qa_current_slug, qa_waiting_slug, qa_current_thumb, qa_waiting_thumb FROM member_public_profiles WHERE user_id = ?')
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
    // 공식 썸네일·출시일은 게임 DB, 메타스펙 스코어는 켜진 게임만 붙인다.
    // 테이블이 없는 환경에서도 프로필이 깨지지 않게 단계별로 물러난다.
    (async () => {
      const queries = [
        `SELECT i.game_slug, i.game_name, g.name AS db_name, g.header_image AS thumbnail,
                g.release_date AS release_date, s.enabled AS score_enabled, s.score AS score
         FROM member_interest_games i
         LEFT JOIN games g ON g.slug = i.game_slug
         LEFT JOIN metaspec_score_games s ON s.slug = i.game_slug
         WHERE i.user_id = ? ORDER BY i.updated_at DESC LIMIT 12`,
        `SELECT i.game_slug, i.game_name, g.name AS db_name, g.header_image AS thumbnail,
                g.release_date AS release_date
         FROM member_interest_games i
         LEFT JOIN games g ON g.slug = i.game_slug
         WHERE i.user_id = ? ORDER BY i.updated_at DESC LIMIT 12`,
        `SELECT game_slug, game_name FROM member_interest_games
         WHERE user_id = ? ORDER BY updated_at DESC LIMIT 12`,
      ];
      for (const sql of queries) {
        const rows = await env.DB.prepare(sql).bind(userId).all().catch(() => null);
        if (rows) return rows;
      }
      return null;
    })(),
    env.DB.prepare(
      `SELECT id, author_id, author_nickname, body, created_at FROM member_guestbook
       WHERE owner_id = ? AND status = 'published' ORDER BY id DESC LIMIT 11`,
    ).bind(userId).all().catch(() => null),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM member_follows WHERE following_id = ?) AS followers,
              (SELECT COUNT(*) FROM member_follows WHERE follower_id = ?) AS following`,
    ).bind(userId, userId).first().catch(() => null),
    env.DB.prepare('SELECT item_key, slot FROM member_items WHERE user_id = ? AND equipped = 1')
      .bind(userId).all().catch(() => null),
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
  // 상점에서 장착한 꾸미기 아이템. 카탈로그에 있는 키만 화면에 반영한다.
  const EQUIP_STYLES: Record<string, string> = {
    'frame-orange': 'frame-orange', 'frame-gold': 'frame-gold', 'frame-holo': 'frame-holo',
    'banner-grid': 'banner-grid', 'banner-holo': 'banner-holo', 'banner-ember': 'banner-ember',
    'name-orange': 'name-orange', 'name-gradient': 'name-gradient', 'name-holo': 'name-holo',
  };
  const equipped: Record<string, string> = {};
  for (const row of SHOP_COSMETICS_ENABLED ? (equippedItems?.results ?? []) : []) {
    const style = EQUIP_STYLES[String(row.item_key)];
    if (style) equipped[String(row.slot)] = style;
  }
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
  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  // D1 games 테이블이 비어 있거나 행이 없으면 썸네일·출시일이 전부 비어
  // 카드가 첫 글자만 보인다. 그때는 게임 허브·검색과 같은 공식 썸네일을
  // 담은 정적 검색 색인을 폴백으로 쓴다(기사 이미지는 색인에도 없다).
  const interestRows = interests?.results ?? [];
  const needsIndexFallback = interestRows.some((item: any) =>
    !officialGameImage(String(item.game_slug ?? ''), item.thumbnail)
    || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.release_date ?? '')));
  const indexBySlug = new Map<string, any>();
  const indexByName = new Map<string, any>();
  if (needsIndexFallback && interestRows.length) {
    const index = await fetch(new URL('/search-index.json', context.request.url), {
      cf: { cacheTtl: 300, cacheEverything: true },
    } as RequestInit).then((res) => (res.ok ? res.json() : null)).catch(() => null);
    const nameKey = (value: unknown) =>
      String(value ?? '').toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
    for (const game of Array.isArray(index?.games) ? index.games : []) {
      if (game?.slug) indexBySlug.set(String(game.slug), game);
      for (const label of [game?.name, game?.nameKo]) {
        const key = nameKey(label);
        if (key && !indexByName.has(key)) indexByName.set(key, game);
      }
    }
  }
  const interestGames = interestRows.flatMap((item: any) => {
    const slug = String(item.game_slug ?? '');
    const name = displayGameName(slug, item.db_name || item.game_name);
    if (!slug || !name) return [];
    const fallback = indexBySlug.get(slug)
      ?? indexByName.get(name.toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, ''))
      ?? indexByName.get(String(item.game_name ?? '').toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, ''));
    const releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.release_date ?? ''))
      ? String(item.release_date)
      : /^\d{4}-\d{2}-\d{2}$/.test(String(fallback?.releaseDate ?? ''))
        ? String(fallback.releaseDate) : '';
    const score = Number(item.score_enabled) === 1 && Number.isFinite(Number(item.score)) && item.score != null
      ? (Number(item.score) / 10).toFixed(1) : '';
    const image = officialGameImage(slug, item.thumbnail)
      || officialGameImage(slug, fallback?.thumb);
    return [{ slug, name, releaseDate, score, image }];
  });
  const interestItems = interestGames.map((game) => {
    const meta = [
      game.score ? `<span class="interest-score">메타스펙 스코어 ${esc(game.score)}</span>` : '',
      game.releaseDate
        ? `<span>${esc(game.releaseDate.replaceAll('-', '.'))} ${game.releaseDate > todayKst ? '출시 예정' : '출시'}</span>`
        : '',
    ].filter(Boolean).join('');
    return `<a class="interest-card" href="/games/${encodeURIComponent(game.slug)}/">
      <span class="interest-thumb" aria-hidden="true"><span>${esc(game.name.charAt(0).toUpperCase())}</span>${game.image
        ? `<img src="${esc(game.image)}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />`
        : ''}</span>
      <span class="interest-body">
        <span class="interest-name">${esc(game.name)}</span>
        ${meta ? `<span class="interest-meta">${meta}</span>` : ''}
      </span>
      <span class="interest-arrow" aria-hidden="true">→</span>
    </a>`;
  }).join('');
  const interestNameBySlug = new Map(interestGames.map((game) => [game.slug, game.name]));
  const upcomingItems = upcomingSchedule(
    new Set(interestGames.map((game) => game.slug)),
    new Map(interestGames.filter((g) => g.releaseDate).map((g) => [g.slug, g.releaseDate])),
    todayKst,
  ).map((item) => {
    const days = Math.round((Date.parse(`${item.date}T00:00:00Z`) - Date.parse(`${todayKst}T00:00:00Z`)) / 86400000);
    const dday = item.date <= todayKst && item.until && item.until >= todayKst
      ? '진행 중' : days === 0 ? '오늘' : `D-${days}`;
    const href = item.link && /^\/(posts|games|calendar)\//.test(item.link)
      ? item.link : `/games/${encodeURIComponent(item.gameSlug)}/`;
    return `<li><a class="schedule-item" href="${esc(href)}">
      <span class="schedule-date"><strong>${esc(item.date.slice(5).replace('-', '/'))}</strong><span>${esc(dday)}</span></span>
      <span>
        <span class="schedule-title">${esc(item.title)}</span>
        <span class="schedule-meta" style="display:block">${esc(interestNameBySlug.get(item.gameSlug) ?? '')} ${esc(item.type)}${item.until && item.until !== item.date ? ` · ${esc(item.until.slice(5).replace('-', '/'))}까지` : ''}</span>
      </span>
    </a></li>`;
  }).join('');


  const qaAnswers = [
    { q: '요즘 빠져있는 게임', a: String(publicProfile?.qa_current_game ?? '') },
    { q: '가장 기다리는 출시작', a: String(publicProfile?.qa_waiting_game ?? '') },
    { q: '선호 플랫폼 / 플레이 성향', a: String(publicProfile?.qa_platform ?? '') },
  ];
  const growthStats = await collectGrowthStats(
    env, userId, profile.created_at ?? null, publicProfile, Boolean(avatarToken), Boolean(coverToken),
  );
  const counts = {
    posts: growthStats.posts, comments: growthStats.comments, likes: growthStats.likes,
  };
  const growth = await syncMemberGrowth(env, userId, growthStats);
  const xp = growth?.xp ?? xpFromStats(growthStats);
  const badges = growth?.badges ?? badgesFromStats(growthStats);
  const level = levelForXp(xp);
  const xpNeeded = level.nextLevelXp - level.xp;
  const earnedBadges = badges.filter((badge) => badge.earned)
    .sort((a, b) => String(b.earnedAt ?? '').localeCompare(String(a.earnedAt ?? '')));
  const earnedBadgeCount = earnedBadges.length;
  // 전시대에는 획득한 배지만 보여준다. 잠긴 배지는 배지 도감에서만 안내한다.
  const badgeItems = earnedBadges.map((badge) => {
    const earnedAt = badge.earnedAt
      ? String(badge.earnedAt).slice(0, 16).replace('T', ' ').replaceAll('-', '.') : '';
    const earnedDate = earnedAt.slice(0, 10);
    return `
    <button type="button" class="badge earned" data-badge
      data-name="${esc(badge.name)}" data-condition="${esc(badge.condition)}"
      data-description="${esc(badge.description)}" data-xp="${badge.xp}"
      data-progress="${esc(badge.progressText)}" data-earned="1"
      data-image="${esc(badge.image)}" data-rarity="${esc(badge.rarity)}"
      data-earned-at="${esc(earnedAt)}"
      aria-label="${esc(badge.name)} 배지 획득${earnedDate ? `, ${earnedDate}` : ''}">
      <span class="badge-art" data-rarity="${esc(badge.rarity)}"><img src="${esc(badge.image)}" alt="" width="320" height="320" loading="lazy" /></span>
      <span class="badge-name">${esc(badge.name)}</span>
      <span class="badge-progress">획득 · ${badge.xp} XP</span>
      ${earnedDate ? `<span class="badge-date">${esc(earnedDate)} 획득</span>` : ''}
    </button>`;
  }).join('');
  const qaGameCard = (label: string, name: string, slug: string, thumb: string) => {
    if (!name.trim()) return '';
    const inner = `<span class="qa-thumb">${thumb
      ? `<img src="${esc(thumb)}" alt="${esc(name)} 대표 이미지" loading="lazy" onerror="this.remove()" />`
      : `<span class="qa-thumb-name">${esc(name)}</span>`}<span class="qa-tag"><i></i>${esc(label)}</span></span>
      <span class="qa-body"><span class="qa-name">${esc(name)}</span></span>`;
    return slug
      ? `<a class="qa-game" href="/games/${encodeURIComponent(slug)}/">${inner}</a>`
      : `<div class="qa-game">${inner}</div>`;
  };

  // 플랫폼은 실제 기기·로고 계열, 성향은 의미가 바로 읽히는 아이콘을 쓴다.
  const QA_ICONS: Record<string, string> = {
    'PC': '<rect x="3" y="4" width="18" height="12" rx="1"/><path d="M9 20h6M12 16v4"/>',
    '모바일': '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
    'PlayStation': '<path d="M7 4l3.5 6H3.5z"/><circle cx="17" cy="7" r="3"/><path d="M5 14l6 6M11 14l-6 6"/><rect x="14.5" y="14.5" width="5" height="5"/>',
    'Xbox': '<circle cx="12" cy="12" r="9"/><path d="M6.5 6.5c3 2 8 2 11 0M6.5 17.5c3-2 8-2 11 0M8 5l8 14M16 5L8 19"/>',
    'Nintendo Switch': '<path d="M8 3v18M16 3v18M8 3h8v18H8z"/><circle cx="5.5" cy="8" r="1.4"/><circle cx="18.5" cy="15" r="1.4"/>',
    '여러 플랫폼': '<rect x="3" y="5" width="13" height="9" rx="1"/><rect x="14" y="11" width="7" height="10" rx="1.5"/>',
    '솔로 플레이': '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.5-3.5 4-5 7-5s5.5 1.5 7 5"/>',
    '멀티플레이': '<circle cx="9" cy="8.5" r="3"/><path d="M3 19c1.2-3 3.2-4.5 6-4.5s4.8 1.5 6 4.5"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16.5 14.7c2.2.3 3.7 1.7 4.5 4.3"/>',
    '경쟁 위주': '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3.2 3M17 6h3a3 3 0 0 1-3.2 3"/>',
    '스토리 위주': '<path d="M12 6c-2-1.5-4.5-2-8-2v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V4c-3.5 0-6 .5-8 2z"/><path d="M12 6v14"/>',
    '수집·육성': '<path d="M12 21v-8"/><path d="M12 13c0-3.5-2.5-6-7-6 0 4.5 2.5 6.5 7 6z"/><path d="M12 10c0-3 2-5.5 6-5.5 0 4-2 5.8-6 5.5z"/>',
    '짧게 즐기기': '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2.5h6"/>',
    '하드코어': '<path d="M12 3c1 3-2 4.5-2 7a4 4 0 0 0 8 0c0-1.5-.7-2.8-1.5-4C15.3 7.6 14 9 13 9c.8-2 .2-4.2-1-6z"/><path d="M6.5 13.5A6 6 0 1 0 12 21a6 6 0 0 0 5.5-7.5"/>',
    '가볍게 즐기기': '<path d="M20 4c-6 0-12 4-13.5 12L4 20l4.5-2.5C16.5 16 20 10 20 4z"/><path d="M6.5 17.5C9 12 13 8.5 17 6"/>',
  };
  const qaIcon = (label: string) => QA_ICONS[label]
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${QA_ICONS[label]}</svg>`
    : '';
  const QA_PLATFORMS = ['PC', '모바일', 'PlayStation', 'Xbox', 'Nintendo Switch', '여러 플랫폼'];
  const qaPlatformParts = qaAnswers[2].a.split('·').map((part) => part.trim()).filter(Boolean);
  const qaRows = (qaAnswers[0].a.trim() || qaAnswers[1].a.trim() || qaAnswers[2].a.trim())
    ? `<div class="qa-head"><h2>게이머 3문 3답</h2><span>취향 카드</span></div><div class="qa-grid">
        ${qaGameCard('요즘 빠져있는 게임', qaAnswers[0].a, String(publicProfile?.qa_current_slug ?? ''), String(publicProfile?.qa_current_thumb ?? ''))}
        ${qaGameCard('가장 기다리는 출시작', qaAnswers[1].a, String(publicProfile?.qa_waiting_slug ?? ''), String(publicProfile?.qa_waiting_thumb ?? ''))}
        ${qaAnswers[2].a.trim() ? `<div class="qa-platform"><span class="qa-q">선호 플랫폼 / 플레이 성향</span><span class="qa-chips">${qaPlatformParts.map((part) => `<span class="qa-chip${QA_PLATFORMS.includes(part) ? ' platform' : ''}">${qaIcon(part)}${esc(part)}</span>`).join('')}</span></div>` : ''}
      </div>`
    : '';
  const guestbookRows = (guestbook?.results ?? []).slice(0, 10);
  const guestbookHasMore = (guestbook?.results ?? []).length > 10;
  const guestbookCount = growthStats.guestbookCount;
  const guestbookItems = guestbookRows.map((entry: any) => {
    const author = String(entry.author_nickname ?? '');
    const authorHref = entry.author_id && /^[가-힣a-zA-Z0-9_]{2,12}$/.test(author)
      ? `/profile/${author}/` : '';
    return `<li class="gb-item" data-guestbook-id="${Number(entry.id)}" data-author="${esc(author)}">
      <div class="gb-head">${authorHref
        ? `<a class="gb-author" href="${authorHref}">${esc(author)}</a>`
        : `<span class="gb-author">${esc(author)}</span>`}
        <span class="gb-date">${esc(dateLabel(entry.created_at))}</span>
        <button type="button" class="gb-delete" data-guestbook-delete hidden>삭제</button></div>
      <p class="gb-body">${esc(entry.body)}</p>
    </li>`;
  }).join('');

  const swatches = PROFILE_COVER_STYLES.map((style) => `
    <label class="swatch" title="${esc(COVER_LABELS[style])}">
      <input type="radio" name="cover_style" value="${style}"${style === coverStyle ? ' checked' : ''} />
      <span class="cover-${style}" aria-label="${esc(COVER_LABELS[style])}"></span>
    </label>`).join('');

  return shell(nickname, `
    <div class="cover cover-${coverStyle}${coverUrl ? ' has-image' : ''}${equipped.banner_deco ? ` ${equipped.banner_deco}` : ''}" id="profile-cover" aria-hidden="true">${coverUrl
      ? `<img id="profile-cover-image" src="${coverUrl}" alt="" onerror="this.remove()" />`
      : ''}</div>
    <div class="profile-layout">
    <div class="profile-side">
    <div class="profile-head">
      <span class="avatar${equipped.frame ? ' has-frame' : ''}" id="profile-avatar" aria-hidden="true">${equipped.frame ? `<img class="ms-frame-art ${equipped.frame}" src="/shop-art/${{ 'frame-orange': 'frame-ember-ring', 'frame-gold': 'frame-gold-ring', 'frame-holo': 'frame-holo-ring' }[equipped.frame]}.webp" alt="" />` : ''}<span>${esc(initial)}</span>${avatarUrl
        ? `<img id="profile-avatar-image" src="${avatarUrl}" alt="" onerror="this.remove()" />`
        : ''}</span>
      <div class="profile-title">
        <h1${equipped.name_deco ? ` class="${equipped.name_deco}"` : ''}>${esc(nickname)}</h1>
        <p class="joined"><span class="level-text"><b>Lv.${level.level}</b> ${esc(level.name)}</span>${joined ? `<span>${esc(joined)} 가입</span>` : ''}</p>
      </div>
    </div>
    <p class="bio${bio ? '' : ' bio-empty'}" id="profile-bio">${bio ? esc(bio) : '아직 소개가 없습니다.'}</p>
    <p id="profile-link-wrap"${linkUrl ? '' : ' hidden'}>
      <a class="profile-link" id="profile-link" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer nofollow">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
        <span id="profile-link-label">${esc(linkLabel || linkUrl)}</span>
      </a>
    </p>
    <div class="follow-row">
      <span class="follow-counts">
        <button type="button" data-follow-list="followers"><b id="followers-count">${Number(followCounts?.followers ?? 0)}</b> 팔로워</button>
        <button type="button" data-follow-list="following"><b id="following-count">${Number(followCounts?.following ?? 0)}</b> 팔로잉</button>
      </span>
      <button type="button" class="follow-btn" id="follow-btn" aria-pressed="false" hidden>팔로우</button>
      <a class="follow-btn" id="follow-login" href="/login/?next=${encodeURIComponent(`/profile/${nickname}/`)}" hidden>팔로우</a>
    </div>
    <div class="follow-list" id="follow-list" hidden></div>
    <div class="owner-tools" id="owner-tools" hidden>
      <button type="button" class="btn primary" id="profile-edit-open" aria-expanded="false">프로필 꾸미기</button>
      <a class="btn" href="/settings/">설정</a>
      <a class="btn" href="/community/write/">글쓰기</a>
    </div>
    <form class="edit-panel" id="profile-edit" hidden>
      <h2>프로필 꾸미기</h2>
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
        <textarea id="edit-bio" maxlength="300" placeholder="소개">${esc(bio)}</textarea>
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
        <label for="edit-qa-current-search">요즘 빠져있는 게임</label>
        <div class="game-picker" data-game-picker="current" data-name="${esc(qaAnswers[0].a)}" data-slug="${esc(String(publicProfile?.qa_current_slug ?? ''))}" data-thumb="${esc(String(publicProfile?.qa_current_thumb ?? ''))}">
          <div class="game-selected" data-picker-selected hidden>
            <img data-picker-thumb alt="" />
            <strong data-picker-name></strong>
            <button type="button" data-picker-clear>바꾸기</button>
          </div>
          <input id="edit-qa-current-search" type="search" placeholder="출시된 게임 이름 검색" autocomplete="off" data-picker-search />
          <div class="game-picker-results" data-picker-results hidden></div>
        </div>
      </div>
      <div class="field">
        <label for="edit-qa-waiting-search">가장 기다리는 출시작</label>
        <div class="game-picker" data-game-picker="waiting" data-name="${esc(qaAnswers[1].a)}" data-slug="${esc(String(publicProfile?.qa_waiting_slug ?? ''))}" data-thumb="${esc(String(publicProfile?.qa_waiting_thumb ?? ''))}">
          <div class="game-selected" data-picker-selected hidden>
            <img data-picker-thumb alt="" />
            <strong data-picker-name></strong>
            <button type="button" data-picker-clear>바꾸기</button>
          </div>
          <input id="edit-qa-waiting-search" type="search" placeholder="출시 예정 게임 이름 검색" autocomplete="off" data-picker-search />
          <div class="game-picker-results" data-picker-results hidden></div>
        </div>
      </div>
      <div class="field">
        <label>선호 플랫폼 / 플레이 성향</label>
        <div class="qa-pick-group">
          <span class="qa-pick-label">플랫폼 · 여러 개 선택 가능</span>
          <div class="qa-pick" data-qa-pick="platform">
            ${QA_PLATFORMS.map((option) =>
              `<button type="button" data-qa-value="${esc(option)}" aria-pressed="${qaPlatformParts.includes(option)}">${qaIcon(option)}${esc(option)}</button>`).join('')}
          </div>
        </div>
        <div class="qa-pick-group">
          <span class="qa-pick-label">플레이 성향 · 여러 개 선택 가능</span>
          <div class="qa-pick" data-qa-pick="style">
            ${['솔로 플레이', '멀티플레이', '경쟁 위주', '스토리 위주', '수집·육성', '짧게 즐기기', '하드코어', '가볍게 즐기기'].map((option) =>
              `<button type="button" data-qa-value="${esc(option)}" aria-pressed="${qaPlatformParts.includes(option)}">${qaIcon(option)}${esc(option)}</button>`).join('')}
          </div>
        </div>
      </div>
      <div class="field">
        <label>배너 색</label>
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
    <section class="level-card" aria-label="레벨과 경험치">
      <div class="level-top">
        <span class="level-num">다음 레벨까지 ${xpNeeded} XP</span>
        <span class="level-xp">${level.xp} / ${level.nextLevelXp} XP</span>
      </div>
      <div class="xp-bar" role="progressbar" aria-label="다음 레벨까지 진행도"
        aria-valuemin="${level.levelStartXp}" aria-valuemax="${level.nextLevelXp}" aria-valuenow="${level.xp}">
        <div class="xp-fill" style="width:${Math.round(level.progress * 100)}%"></div>
      </div>
    </section>
    ${interestItems ? `<h2>관심 게임</h2><div class="interest-grid">${interestItems}</div>` : ''}
    ${upcomingItems ? `<h2>다가오는 일정</h2><ul class="schedule-list">${upcomingItems}</ul>` : ''}
    <div class="badge-head">
      <h2>배지 전시대</h2><span class="badge-count">${earnedBadgeCount} / ${badges.length}</span>
      <a class="badge-codex-link" href="/badges/?member=${encodeURIComponent(nickname)}">배지 도감</a>
      ${earnedBadgeCount ? `<span class="badge-nav">
        <button type="button" id="badge-prev" aria-label="이전 배지">‹</button>
        <button type="button" id="badge-next" aria-label="다음 배지">›</button>
      </span>` : ''}
    </div>
    ${earnedBadgeCount
      ? `<div class="badge-rail" id="badge-rail" aria-label="획득한 배지, 좌우로 넘겨 볼 수 있습니다">${badgeItems}</div>`
      : `<p class="empty">아직 획득한 배지가 없습니다. <a href="/badges/?member=${encodeURIComponent(nickname)}">배지 도감</a>에서 획득 조건을 확인하세요.</p>`}
    </div>
    <div class="profile-main">
    <section class="qa-card" aria-label="게이머 3문 3답" id="qa-card">
      ${qaRows || `<div class="qa-empty" id="qa-empty">아직 3문 3답이 없습니다.
        <span id="qa-write-wrap" hidden><button type="button" class="btn small" id="qa-write">3문 3답 작성하기</button></span></div>`}
    </section>
    <div class="tabs" role="tablist" aria-label="활동">
      <button type="button" class="tab" role="tab" id="tab-posts" aria-selected="true" aria-controls="panel-posts">작성 글</button>
      <button type="button" class="tab" role="tab" id="tab-comments" aria-selected="false" aria-controls="panel-comments">작성 댓글</button>
      <button type="button" class="tab" role="tab" id="tab-guestbook" aria-selected="false" aria-controls="panel-guestbook">방명록 <span id="guestbook-count">${guestbookCount}</span></button>
    </div>
    <section id="panel-posts" role="tabpanel" aria-labelledby="tab-posts">
      ${postItems ? `<ul class="list">${postItems}</ul>` : '<div class="empty">아직 작성한 글이 없습니다.</div>'}
    </section>
    <section id="panel-comments" role="tabpanel" aria-labelledby="tab-comments" hidden>
      ${commentItems ? `<ul class="list">${commentItems}</ul>` : '<div class="empty">아직 작성한 댓글이 없습니다.</div>'}
    </section>
    <section id="panel-guestbook" role="tabpanel" aria-labelledby="tab-guestbook" hidden>
      <div class="guestbook-form" id="guestbook-login">
        <p class="qa-empty" style="padding:0">로그인하면 방명록을 남길 수 있습니다.
          <a class="btn small" href="/login/?next=${encodeURIComponent(`/profile/${nickname}/#guestbook`)}">로그인</a></p>
      </div>
      <form class="guestbook-form" id="guestbook-form" hidden>
        <label for="guestbook-body" style="font-size:13px;font-weight:800;display:block;margin-bottom:6px">방명록 남기기</label>
        <textarea id="guestbook-body" maxlength="200" placeholder="짧은 인사말을 남겨 보세요."></textarea>
        <div class="guestbook-actions">
          <button type="submit" class="btn primary small" id="guestbook-submit">남기기</button>
          <span class="guestbook-count"><span id="guestbook-char-count">0</span>/200</span>
        </div>
        <p class="status" id="guestbook-status" role="status" aria-live="polite" hidden></p>
      </form>
      <p class="empty" id="guestbook-owner-note" hidden>내 프로필 방명록입니다. 받은 인사말을 여기서 확인할 수 있습니다.</p>
      <ul class="list" id="guestbook-list">${guestbookItems}</ul>
      <div class="empty" id="guestbook-empty"${guestbookItems ? ' hidden' : ''}>아직 받은 방명록이 없습니다.</div>
      <div class="more-row" id="guestbook-more-wrap"${guestbookHasMore ? '' : ' hidden'}>
        <button type="button" class="btn small" id="guestbook-more">더 보기</button>
      </div>
    </section>
    </div>
    </div>
    <dialog class="badge-dialog" id="badge-dialog" aria-labelledby="badge-dialog-name">
      <span class="badge-dialog-art" id="badge-dialog-art"><img id="badge-dialog-image" src="" alt="" width="320" height="320" /></span>
      <h3 id="badge-dialog-name"></h3>
      <p class="badge-rarity" id="badge-dialog-rarity"></p>
      <p id="badge-dialog-condition"></p>
      <p id="badge-dialog-progress"></p>
      <p id="badge-dialog-earned"></p>
      <div class="edit-actions"><button type="button" class="btn small" id="badge-dialog-close">닫기</button></div>
    </dialog>
    <script>
      (() => {
        const nickname = ${JSON.stringify(nickname)};
        const tabs = [
          ['posts', document.getElementById('tab-posts'), document.getElementById('panel-posts')],
          ['comments', document.getElementById('tab-comments'), document.getElementById('panel-comments')],
          ['guestbook', document.getElementById('tab-guestbook'), document.getElementById('panel-guestbook')],
        ];
        const showTab = (name) => {
          for (const [key, tab, panel] of tabs) {
            tab.setAttribute('aria-selected', String(key === name));
            panel.hidden = key !== name;
          }
        };
        for (const [key, tab] of tabs) {
          tab.addEventListener('click', () => {
            showTab(key);
            history.replaceState(null, '', key === 'posts' ? location.pathname : '#' + key);
          });
        }
        if (location.hash === '#comments') showTab('comments');
        if (location.hash === '#guestbook') showTab('guestbook');

        // 뱃지 상세: 이름·조건·진행도·획득일을 모달로 보여준다.
        const badgeDialog = document.getElementById('badge-dialog');
        document.querySelectorAll('[data-badge]').forEach((button) => {
          button.addEventListener('click', () => {
            const dialogImage = document.getElementById('badge-dialog-image');
            dialogImage.src = button.dataset.image;
            dialogImage.classList.toggle('locked', !button.dataset.earned);
            document.getElementById('badge-dialog-art').dataset.rarity = button.dataset.rarity;
            document.getElementById('badge-dialog-name').textContent = button.dataset.name;
            document.getElementById('badge-dialog-rarity').textContent = button.dataset.rarity + ' 배지 · ' + button.dataset.xp + ' XP';
            document.getElementById('badge-dialog-condition').textContent = button.dataset.description;
            document.getElementById('badge-dialog-progress').textContent = '진행도: ' + button.dataset.progress;
            document.getElementById('badge-dialog-earned').textContent = button.dataset.earned
              ? '획득' + (button.dataset.earnedAt ? ' · ' + button.dataset.earnedAt : '')
              : '아직 획득하지 못했습니다.';
            if (typeof badgeDialog.showModal === 'function') badgeDialog.showModal();
            else badgeDialog.setAttribute('open', '');
          });
        });
        document.getElementById('badge-dialog-close').addEventListener('click', () => badgeDialog.close());
        const badgeRail = document.getElementById('badge-rail');
        const scrollBadges = (dir) => badgeRail?.scrollBy({ left: dir * 260, behavior: 'smooth' });
        document.getElementById('badge-prev')?.addEventListener('click', () => scrollBadges(-1));
        document.getElementById('badge-next')?.addEventListener('click', () => scrollBadges(1));
        badgeDialog.addEventListener('click', (event) => {
          if (event.target === badgeDialog) badgeDialog.close();
        });

        // 본인 확인은 세션으로 한다. 남의 프로필에서는 편집 도구가 열리지 않는다.
        let viewerNickname = '';
        fetch('/api/auth/session', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            viewerNickname = data?.user?.nickname ?? '';
            const isOwner = viewerNickname === nickname;
            if (isOwner) {
              document.getElementById('owner-tools').hidden = false;
              const qaWriteWrap = document.getElementById('qa-write-wrap');
              if (qaWriteWrap) qaWriteWrap.hidden = false;
              document.getElementById('guestbook-owner-note').hidden = false;
              document.getElementById('guestbook-empty').textContent = '아직 받은 방명록이 없습니다.';
            }
            if (viewerNickname && !isOwner) {
              document.getElementById('guestbook-login').hidden = true;
              document.getElementById('guestbook-form').hidden = false;
              document.getElementById('guestbook-empty').textContent = '첫 방명록을 남겨보세요.';
            }
            if (viewerNickname) {
              document.getElementById('guestbook-login').hidden = true;
              refreshGuestbookDeleteButtons();
            }
            setupFollow(viewerNickname, isOwner);
          })
          .catch(() => {});

        // 팔로우: 본인 프로필에는 버튼이 없고, 비로그인은 로그인으로 유도한다.
        const setupFollow = async (viewer, isOwner) => {
          const btn = document.getElementById('follow-btn');
          const loginLink = document.getElementById('follow-login');
          if (isOwner) return;
          if (!viewer) { loginLink.hidden = false; return; }
          btn.hidden = false;
          const setState = (following, counts) => {
            btn.setAttribute('aria-pressed', String(Boolean(following)));
            btn.textContent = following ? '팔로잉' : '팔로우';
            if (counts) {
              document.getElementById('followers-count').textContent = String(counts.followers ?? 0);
              document.getElementById('following-count').textContent = String(counts.following ?? 0);
            }
          };
          const state = await fetch('/api/portal/follows?nickname=' + encodeURIComponent(nickname), { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null)).catch(() => null);
          if (state) setState(state.viewer_following, state.counts);
          btn.addEventListener('click', async () => {
            if (btn.disabled) return;
            const following = btn.getAttribute('aria-pressed') === 'true';
            btn.disabled = true;
            const res = await fetch('/api/portal/follows', {
              method: 'POST', credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ nickname, action: following ? 'unfollow' : 'follow' }),
            }).catch(() => null);
            const data = res ? await res.json().catch(() => null) : null;
            btn.disabled = false;
            if (res?.ok && data) setState(data.following, data.counts);
          });
        };
        document.querySelectorAll('[data-follow-list]').forEach((button) => {
          button.addEventListener('click', async () => {
            const box = document.getElementById('follow-list');
            const type = button.dataset.followList;
            if (!box.hidden && box.dataset.type === type) { box.hidden = true; return; }
            box.hidden = false;
            box.dataset.type = type;
            box.textContent = '불러오는 중...';
            const data = await fetch('/api/portal/follows?nickname=' + encodeURIComponent(nickname) + '&type=' + type)
              .then((r) => (r.ok ? r.json() : null)).catch(() => null);
            box.textContent = '';
            const title = document.createElement('h3');
            title.textContent = type === 'followers' ? '팔로워' : '팔로잉';
            box.appendChild(title);
            if (!data?.members?.length) {
              const empty = document.createElement('p');
              empty.className = 'empty';
              empty.textContent = type === 'followers' ? '아직 팔로워가 없습니다.' : '아직 팔로우한 회원이 없습니다.';
              box.appendChild(empty);
              return;
            }
            const ul = document.createElement('ul');
            for (const member of data.members) {
              const li = document.createElement('li');
              const a = document.createElement('a');
              a.href = member.href;
              a.textContent = member.nickname;
              li.appendChild(a);
              ul.appendChild(li);
            }
            box.appendChild(ul);
          });
        });

        // 방명록: 본문은 항상 텍스트로만 넣는다(HTML 해석 없음).
        const guestbookList = document.getElementById('guestbook-list');
        const guestbookEmpty = document.getElementById('guestbook-empty');
        const guestbookCountEl = document.getElementById('guestbook-count');
        const refreshGuestbookDeleteButtons = () => {
          guestbookList.querySelectorAll('[data-guestbook-id]').forEach((item) => {
            const button = item.querySelector('[data-guestbook-delete]');
            if (button) button.hidden = !(viewerNickname === nickname || viewerNickname === item.dataset.author);
          });
        };
        const renderGuestbookEntry = (entry) => {
          const li = document.createElement('li');
          li.className = 'gb-item';
          li.dataset.guestbookId = String(entry.id);
          li.dataset.author = entry.author;
          const head = document.createElement('div');
          head.className = 'gb-head';
          const author = document.createElement(entry.author_profile_href ? 'a' : 'span');
          author.className = 'gb-author';
          if (entry.author_profile_href) author.href = entry.author_profile_href;
          author.textContent = entry.author;
          const date = document.createElement('span');
          date.className = 'gb-date';
          date.textContent = entry.date_label ?? '';
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'gb-delete';
          del.dataset.guestbookDelete = '';
          del.textContent = '삭제';
          del.hidden = !(viewerNickname === nickname || viewerNickname === entry.author);
          head.append(author, date, del);
          const body = document.createElement('p');
          body.className = 'gb-body';
          body.textContent = entry.body;
          li.append(head, body);
          return li;
        };
        const guestbookForm = document.getElementById('guestbook-form');
        const guestbookBody = document.getElementById('guestbook-body');
        const guestbookStatus = document.getElementById('guestbook-status');
        guestbookBody.addEventListener('input', () => {
          document.getElementById('guestbook-char-count').textContent = String(guestbookBody.value.length);
        });
        guestbookForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const submit = document.getElementById('guestbook-submit');
          if (submit.disabled) return;
          submit.disabled = true;
          submit.textContent = '남기는 중...';
          guestbookStatus.hidden = true;
          guestbookStatus.classList.remove('error');
          const res = await fetch('/api/portal/guestbook', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ owner_nickname: nickname, body: guestbookBody.value }),
          }).catch(() => null);
          const data = res ? await res.json().catch(() => null) : null;
          submit.disabled = false;
          submit.textContent = '남기기';
          if (!res?.ok || !data?.entry) {
            guestbookStatus.textContent = data?.error ?? '남기지 못했습니다. 잠시 뒤 다시 시도하세요.';
            guestbookStatus.classList.add('error');
            guestbookStatus.hidden = false;
            return;
          }
          guestbookList.prepend(renderGuestbookEntry(data.entry));
          guestbookEmpty.hidden = true;
          guestbookCountEl.textContent = String(Number(guestbookCountEl.textContent || 0) + 1);
          guestbookBody.value = '';
          document.getElementById('guestbook-char-count').textContent = '0';
          guestbookStatus.textContent = data.message ?? '방명록을 남겼습니다.';
          guestbookStatus.hidden = false;
        });
        guestbookList.addEventListener('click', async (event) => {
          const button = event.target.closest('[data-guestbook-delete]');
          if (!button || button.disabled) return;
          const item = button.closest('[data-guestbook-id]');
          if (!item || !confirm('이 방명록을 지울까요?')) return;
          button.disabled = true;
          const res = await fetch('/api/portal/guestbook', {
            method: 'DELETE',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: Number(item.dataset.guestbookId) }),
          }).catch(() => null);
          if (!res?.ok) {
            button.disabled = false;
            const data = res ? await res.json().catch(() => null) : null;
            alert(data?.error ?? '지우지 못했습니다. 잠시 뒤 다시 시도하세요.');
            return;
          }
          item.remove();
          guestbookCountEl.textContent = String(Math.max(0, Number(guestbookCountEl.textContent || 0) - 1));
          if (!guestbookList.children.length) guestbookEmpty.hidden = false;
        });
        document.getElementById('guestbook-more').addEventListener('click', async (event) => {
          const button = event.currentTarget;
          if (button.disabled) return;
          const items = guestbookList.querySelectorAll('[data-guestbook-id]');
          const before = items.length ? items[items.length - 1].dataset.guestbookId : '';
          button.disabled = true;
          button.textContent = '불러오는 중...';
          const res = await fetch('/api/portal/guestbook?owner=' + encodeURIComponent(nickname)
            + (before ? '&before=' + encodeURIComponent(before) : ''), { credentials: 'same-origin' }).catch(() => null);
          const data = res ? await res.json().catch(() => null) : null;
          button.disabled = false;
          button.textContent = '더 보기';
          if (!res?.ok || !Array.isArray(data?.entries)) {
            alert(data?.error ?? '불러오지 못했습니다. 잠시 뒤 다시 시도하세요.');
            return;
          }
          for (const entry of data.entries) guestbookList.appendChild(renderGuestbookEntry(entry));
          if (!data.has_more) document.getElementById('guestbook-more-wrap').hidden = true;
        });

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
        const qaWrite = document.getElementById('qa-write');
        if (qaWrite) qaWrite.addEventListener('click', () => {
          form.hidden = false;
          openButton.setAttribute('aria-expanded', 'true');
          document.getElementById('edit-qa-current-search')?.focus();
          form.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

        // 플랫폼·성향 칩은 중복 선택 토글이다.
        document.querySelectorAll('[data-qa-pick] button').forEach((button) => {
          button.addEventListener('click', () => {
            button.setAttribute('aria-pressed', button.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
          });
        });
        // 3문 3답 게임 선택: 게임 DB 검색 색인에서 공식 썸네일이 있는 게임만 고른다.
        // 기다리는 출시작은 아직 출시하지 않은 게임만, 요즘 빠져있는 게임은 출시된 게임만 보여준다.
        const pickerState = { current: { name: '', slug: '', thumb: '' }, waiting: { name: '', slug: '', thumb: '' } };
        let pickerGames = null;
        const loadPickerGames = () => {
          if (!pickerGames) {
            pickerGames = fetch('/search-index.json').then((r) => r.json())
              .then((index) => (index.games ?? []).filter((g) => g.thumb)).catch(() => []);
          }
          return pickerGames;
        };
        document.querySelectorAll('[data-game-picker]').forEach((picker) => {
          const key = picker.dataset.gamePicker;
          const selected = picker.querySelector('[data-picker-selected]');
          const search = picker.querySelector('[data-picker-search]');
          const results = picker.querySelector('[data-picker-results]');
          const render = () => {
            const state = pickerState[key];
            selected.hidden = !state.name;
            search.hidden = Boolean(state.name);
            if (state.name) {
              picker.querySelector('[data-picker-name]').textContent = state.name;
              const thumb = picker.querySelector('[data-picker-thumb]');
              thumb.src = state.thumb || '';
              thumb.style.display = state.thumb ? '' : 'none';
            }
          };
          pickerState[key] = { name: picker.dataset.name || '', slug: picker.dataset.slug || '', thumb: picker.dataset.thumb || '' };
          render();
          picker.querySelector('[data-picker-clear]').addEventListener('click', () => {
            pickerState[key] = { name: '', slug: '', thumb: '' };
            render();
            search.value = '';
            search.focus();
          });
          search.addEventListener('input', async () => {
            const q = search.value.trim().toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
            if (q.length < 1) { results.hidden = true; return; }
            const games = await loadPickerGames();
            const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
            const matched = games.filter((g) => {
              if (!g.search.includes(q)) return false;
              const release = /^\\d{4}-\\d{2}-\\d{2}$/.test(g.releaseDate ?? '') ? g.releaseDate : '';
              return key === 'waiting' ? release > today : (!release || release <= today);
            }).sort((a, b) => key === 'waiting'
              ? String(a.releaseDate).localeCompare(String(b.releaseDate))
              : (b.ccu ?? 0) - (a.ccu ?? 0)).slice(0, 8);
            results.textContent = '';
            for (const game of matched) {
              const button = document.createElement('button');
              button.type = 'button';
              const img = document.createElement('img');
              img.src = game.thumb; img.alt = ''; img.loading = 'lazy';
              const label = document.createElement('span');
              const releaseLabel = /^\\d{4}-\\d{2}-\\d{2}$/.test(game.releaseDate ?? '')
                ? ' · ' + game.releaseDate.replaceAll('-', '.') + (key === 'waiting' ? ' 출시 예정' : ' 출시') : '';
              label.textContent = (game.nameKo && game.nameKo !== game.name ? game.name + ' (' + game.nameKo + ')' : game.name) + releaseLabel;
              button.append(img, label);
              button.addEventListener('click', () => {
                pickerState[key] = { name: game.name, slug: game.slug, thumb: game.thumb };
                results.hidden = true;
                render();
              });
              results.appendChild(button);
            }
            results.hidden = matched.length === 0;
          });
          search.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 150));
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
              qa_current_game: pickerState.current.name,
              qa_waiting_game: pickerState.waiting.name,
              qa_current_slug: pickerState.current.slug,
              qa_waiting_slug: pickerState.waiting.slug,
              qa_current_thumb: pickerState.current.thumb,
              qa_waiting_thumb: pickerState.waiting.thumb,
              qa_platform: Array.from(document.querySelectorAll('[data-qa-pick] button[aria-pressed="true"]'))
                .map((button) => button.dataset.qaValue).join(' · '),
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
          location.reload();
          return;
          status.textContent = data.message ?? '프로필을 저장했습니다.';
          status.hidden = false;
        });
      })();
    </script>`);
}
