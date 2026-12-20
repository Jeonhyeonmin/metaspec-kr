// 카탈로그 전용 게임의 SSR 허브. 인기 게임은 정적 허브가 먼저 응답하고(next 통과),
// 정적 파일이 없을 때만 D1 카탈로그에서 찾아 화면을 만든다.
// 빈 허브가 검색 색인을 오염시키지 않도록 noindex로 내보낸다.
// 기사·게시글이 생긴 게임은 정적 허브로 승격돼 사이트맵에 오른다.
// 상하단은 홈페이지와 같은 공통 껍데기를 쓴다.
import { siteFooter, siteHeader, siteShellHead, siteShellScript, SITE_SHELL_CSS } from '../../_site-shell';

interface Env { DB: D1Database }
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const hasHangul = (v?: string | null) => Boolean(v && /[가-힣]/.test(v));

const PROMO_DESC = /(확장되었습니다|업데이트(가|를|로| 출시| 공개)|새로운 (시즌|업데이트|모드|콘텐츠)|시즌\s*\d|DLC|이벤트 (개최|진행)|할인|무료 배포|사전 예약|지금 바로)/;
// 스토어 짧은 소개는 업데이트 홍보로 바뀌는 게임이 있어 공식 설명 본문에서 뽑는다.
function officialDescription(d: any): string | null {
  const raw = String(d.about_the_game ?? d.detailed_description ?? '')
    .replace(/<br\s*\/?>/g, '\n').replace(/<\/(p|h\d|li)>/g, '\n').replace(/<[^>]+>/g, '');
  const picked: string[] = [];
  for (const line of raw.split('\n')) {
    const para = line.replace(/\s+/g, ' ').trim();
    if (para.length < 50 || !hasHangul(para)) continue;
    if (!picked.length && PROMO_DESC.test(para)) continue;
    picked.push(para);
    if (picked.join(' ').length >= 180) break;
  }
  let desc = picked.join(' ').trim();
  if (!desc) {
    const short = String(d.short_description ?? '').replace(/<[^>]+>/g, '').trim();
    desc = PROMO_DESC.test(short) ? '' : short;
  }
  if (desc.length > 300) {
    const cut = desc.slice(0, 300);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('다. '));
    desc = end > 120 ? cut.slice(0, end + 1) : cut.trimEnd() + '…';
  }
  return hasHangul(desc) ? desc : null;
}

async function enrich(env: Env, row: any) {
  // 상세 정보는 열람 시점에 한 번만 받아 저장한다. 한국어 소개가 없으면 영어 원문은 버린다.
  try {
    const res = await fetch(`https://store.steampowered.com/api/appdetails?appids=${row.app_id}&cc=KR&l=koreana`);
    const json: any = await res.json();
    const d = json?.[String(row.app_id)]?.data;
    if (!d) return null;
    const detail = {
      developer: d.developers?.[0] ?? null,
      publisher: d.publishers?.[0] ?? null,
      genres: (d.genres ?? []).map((g: any) => g.description).filter(Boolean),
      platforms: [d.platforms?.windows && 'Windows', d.platforms?.mac && 'macOS', d.platforms?.linux && 'Linux'].filter(Boolean),
      releaseDate: d.release_date?.date ?? null,
      headerImage: d.header_image ?? null,
      description: officialDescription(d),
      type: d.type ?? null,
    };
    await env.DB.prepare('UPDATE steam_catalog SET detail_json = ?1, type = COALESCE(?2, type), enriched_at = ?3 WHERE app_id = ?4')
      .bind(JSON.stringify(detail), detail.type, new Date().toISOString(), row.app_id).run();
    return detail;
  } catch { return null; }
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const next = await context.next();
  if (next.status !== 404) return next;
  const slug = String(context.params.slug ?? '');
  let row: any = null;
  try {
    row = await context.env.DB.prepare('SELECT * FROM steam_catalog WHERE slug = ?1 LIMIT 1').bind(slug).first();
  } catch { return next; }
  if (!row) return next;
  const detail = row.detail_json ? JSON.parse(row.detail_json) : await enrich(context.env, row);
  const title = row.name_ko && row.name_ko !== row.name ? `${row.name} (${row.name_ko})` : row.name;
  const facts = detail ? [
    ['개발사', detail.developer], ['퍼블리셔', detail.publisher],
    ['장르', detail.genres?.join(' · ')], ['플랫폼', detail.platforms?.join(' · ')],
    ['출시일', detail.releaseDate],
  ].filter(([, v]) => v) : [];
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} | 메타스펙 게임 허브</title>
<meta name="robots" content="noindex,follow">
<link rel="canonical" href="https://metaspecdaily.com/games/${esc(slug)}/">
${siteShellHead()}
<style>*{box-sizing:border-box}body{margin:0;font-family:'Pretendard Variable',Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;background:#F2F4F7;color:#16191E}a{color:inherit}
${SITE_SHELL_CSS}
main{max-width:880px;margin:0 auto;padding:24px 16px 64px}.card{background:#fff;border:1px solid #E2E5EA;padding:20px;margin-top:16px}main>img{width:100%;aspect-ratio:460/215;object-fit:cover;display:block}h1{font-size:28px;margin:16px 0 4px;letter-spacing:-.03em}.ko{color:#5B6472;font-weight:700}dl{display:grid;grid-template-columns:110px 1fr;gap:8px 16px}dt{font-weight:800}dd{margin:0}a.btn{display:inline-block;background:#16191E;color:#fff;padding:10px 14px;text-decoration:none;font-weight:800;margin-right:8px}</style>
</head><body>${siteHeader()}${siteShellScript()}<main id="main-content">
${detail?.headerImage ? `<img src="${esc(detail.headerImage)}" alt="${esc(row.name)} 대표 이미지">` : ''}
<h1>${esc(row.name)}</h1>${row.name_ko && row.name_ko !== row.name ? `<p class="ko">${esc(row.name_ko)}</p>` : ''}
${hasHangul(detail?.description) ? `<p>${esc(detail.description)}</p>` : ''}
<div class="card"><h2>게임 정보</h2>${facts.length ? `<dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '<p>확인된 기본 정보가 아직 없습니다.</p>'}
<p><a class="btn" href="https://store.steampowered.com/app/${row.app_id}/" rel="noopener">스팀 상점</a><a class="btn" href="/community/">커뮤니티</a></p>
<p>아직 이 게임을 다룬 기사가 없습니다. 기사가 발행되면 이 허브에 모입니다.</p></div>
</main>${siteFooter()}</body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
};
