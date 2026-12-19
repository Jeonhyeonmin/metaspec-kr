// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { satteri } from '@astrojs/markdown-satteri';
import { readdirSync, readFileSync } from 'node:fs';

// SEO: 기사별 lastmod(발행/수정일)와 얇은 기획전(<3편) 사이트맵 제외를 위해 프론트매터를 읽는다.
const postFiles = readdirSync(new URL('./src/content/posts/', import.meta.url)).filter((f) => f.endsWith('.md'));
const postMeta = new Map(); const collectionCounts = { 'steam-deck': 0, 'high-value': 0, 'no-ai': 0, 'pc-optimized': 0 };
const hubMeta = new Map(); const tagCounts = new Map(); const tagMeta = new Map();
const categoryPaths = { '게임 소식': '/category/news/', '게임 리뷰': '/category/reviews/', '트렌드': '/category/trends/', '유출 검증': '/rumors/' };
const bumpHub = (path, iso) => { if (path && iso && (!hubMeta.has(path) || hubMeta.get(path) < iso)) hubMeta.set(path, iso); };
for (const file of postFiles) {
  const text = readFileSync(new URL(`./src/content/posts/${file}`, import.meta.url), 'utf8');
  if (/^status:\s*["']?(?!published)/m.test(text) && !/^status:\s*["']?published/m.test(text)) continue;
  const date = text.match(/^updatedDate:\s*["']?([^"'\n]+)/m)?.[1] ?? text.match(/^pubDate:\s*["']?([^"'\n]+)/m)?.[1];
  const isoDate = date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null;
  if (isoDate) postMeta.set(file.replace(/\.md$/, ''), isoDate);
  const category = text.match(/^category:\s*["']?([^"'\n]+)/m)?.[1]?.trim();
  bumpHub(categoryPaths[category], isoDate);
  if (/^(evidence_level|verification_status):/m.test(text)) bumpHub('/rumors/', isoDate);
  const tags = [...(text.match(/^tags:\s*\[(.*)\]\s*$/m)?.[1] ?? '').matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  for (const tag of tags) {
    tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    if (isoDate && (!tagMeta.has(tag) || tagMeta.get(tag) < isoDate)) tagMeta.set(tag, isoDate);
  }
  if (/steamDeck:.*(완벽|Verified)/.test(text)) collectionCounts['steam-deck']++;
  if (/aiDisclosure:\s*["']?none/.test(text)) collectionCounts['no-ai']++;
  if (/pcPortScorecard/.test(text) && Number(text.match(/steamPositiveRate:\s*(\d+)/)?.[1] ?? 0) >= 85) collectionCounts['pc-optimized']++;
  const price = Number(text.match(/priceKrw:\s*(\d+)/)?.[1] ?? 0); const hours = Number(text.match(/avgPlaytimeHours:\s*([\d.]+)/)?.[1] ?? 0);
  if (price && hours && price / hours <= 500) collectionCounts['high-value']++;
}
const thinCollections = new Set(Object.entries(collectionCounts).filter(([, n]) => n < 3).map(([k]) => `/collections/${k}/`));
for (const [tag, n] of tagCounts) if (n >= 3) bumpHub(`/genre/${encodeURIComponent(tag)}/`, tagMeta.get(tag));
bumpHub('/genre/', [...postMeta.values()].sort().at(-1));
bumpHub('/games/', [...postMeta.values()].sort().at(-1));
// 게임 허브는 기사 있는 게임만 사이트맵에 올린다. 인기 게임 정적 허브 3,000개와
// 카탈로그 SSR 허브는 빈 페이지 색인을 막기 위해 제외한다(게시글 승격 시 추가).
const gamesDb = JSON.parse(readFileSync(new URL('./src/data/games-db.json', import.meta.url), 'utf8'));
const normName = (v) => String(v ?? '').toLocaleLowerCase('ko-KR').replace(/[^a-z0-9가-힣]/g, '');
const seedSlugByName = new Map();
for (const g of gamesDb.games ?? []) for (const n of [g.name, g.nameKo, ...(g.aliases ?? [])]) if (n) seedSlugByName.set(normName(n), g.slug);
const articleGameSlugs = new Set(['gta-6', 'plateup']);
for (const file of postFiles) {
  const text = readFileSync(new URL(`./src/content/posts/${file}`, import.meta.url), 'utf8');
  const name = (text.match(/^game:\s*["']?([^"'\n]+)/m)?.[1] ?? text.match(/^gameTitle:\s*["']?([^"'\n]+)/m)?.[1] ?? '').trim();
  if (!name) continue;
  const slug = seedSlugByName.get(normName(name)) ?? name.toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug) articleGameSlugs.add(slug);
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function chartHtml(raw) {
  let d; try { d = JSON.parse(raw); } catch { return ''; }
  const items = Array.isArray(d.items) ? d.items : [];
  let body = '';
  if (d.type === 'fps-benchmark' && d.resolutions) {
    const target = Number(d.targetFps || 60);
    const keys = Object.keys(d.resolutions);
    const labels = { FHD: 'FHD 1080p', QHD: 'QHD 1440p', '4K': '4K 2160p' };
    const uid = 'fps' + Math.random().toString(36).slice(2, 8);
    const buttons = keys.map((k, i) => `<button type="button" data-fps-btn="${k}" aria-pressed="${i === 0}" style="border:1px solid ${i === 0 ? '#111827' : '#E2E5EA'};background:${i === 0 ? '#111827' : '#FFFFFF'};color:${i === 0 ? '#FFFFFF' : '#374151'};padding:6px 10px;font-size:12px;font-weight:800;cursor:pointer">${esc(labels[k] ?? k)}</button>`).join('');
    const panels = keys.map((k, pi) => {
      const rows = d.resolutions[k] || [];
      const max = Math.max(...rows.map((i) => Number(i.value || 0)), target, 1);
      const bars = rows.map((i) => {
        const v = Number(i.value || 0); const ok = v >= target;
        return `<div style="display:grid;grid-template-columns:minmax(110px,1fr) 2fr 76px;gap:12px;align-items:center;margin:10px 0;opacity:${ok ? 1 : 0.55}"><span style="font-size:13px;font-weight:700">${esc(i.label)}</span><span style="position:relative;height:14px;background:#EEF1F5;display:block"><span data-fps-bar style="display:block;height:100%;width:${v / max * 100}%;background:${i.highlight ? '#FF5500' : '#222222'};transition:width .35s ease"></span><span title="${target} FPS" style="position:absolute;top:-3px;bottom:-3px;left:${target / max * 100}%;border-left:2px dashed #FF5500"></span></span><strong style="text-align:right;font-variant-numeric:tabular-nums">${v} FPS</strong></div>`;
      }).join('');
      return `<div data-fps-panel="${k}" ${pi ? 'hidden' : ''}>${bars}<p style="font-size:12px;color:#6B7280;margin:8px 0 0">점선은 ${target} FPS 방어선입니다.</p></div>`;
    }).join('');
    body = `<div data-fps-chart="${uid}"><div style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:8px">${buttons}</div>${panels}</div>`;
    return `<figure class="chart-card" style="background:#FFFFFF;border:1px solid #E2E5EA;padding:20px;margin:24px 0;border-radius:4px">${d.title ? `<figcaption style="font-weight:800;letter-spacing:-0.02em;margin-bottom:12px">${esc(d.title)}</figcaption>` : ''}${body}${d.source ? `<p style="font-size:12px;color:#6B7280;margin:12px 0 0">${esc(d.source)}</p>` : ''}</figure>`;
  }

  if (d.type === 'ratio') {
    const total = items.reduce((a, i) => a + Number(i.value || 0), 0) || 1;
    const colors = ['#FF5500', '#222222', '#767676', '#DCDCD8'];
    body = `<div style="display:flex;height:16px;width:100%">${items.map((i, x) => `<div style="width:${Number(i.value||0)/total*100}%;background:${i.highlight ? '#FF5500' : colors[x % colors.length]}"></div>`).join('')}</div>`
      + `<ul style="display:flex;flex-wrap:wrap;gap:16px;list-style:none;margin:10px 0 0;padding:0">${items.map((i) => `<li style="font-size:13px"><strong>${esc(i.label)}</strong> <span style="font-variant-numeric:tabular-nums">${esc(i.display ?? i.value)}${i.display ? '' : esc(d.unit ?? '')}</span></li>`).join('')}</ul>`;
  } else if (d.type === 'milestone') {
    body = `<ol style="list-style:none;margin:0;padding:0;border-left:1px solid #DCDCD8">${items.map((i) => `<li style="position:relative;padding:0 0 14px 20px"><span style="position:absolute;left:-5px;top:5px;width:9px;height:9px;background:#FF5500"></span><strong style="font-variant-numeric:tabular-nums">${esc(i.date ?? i.value ?? '')}</strong> <span>${esc(i.label)}</span></li>`).join('')}</ol>`;
  } else {
    const max = Math.max(...items.map((i) => Number(i.value || 0)), 1);
    body = items.map((i) => `<div style="display:grid;grid-template-columns:minmax(120px,1fr) 2fr 96px;gap:12px;align-items:center;margin:10px 0"><span style="font-size:13px;font-weight:700">${esc(i.label)}</span><span style="height:14px;background:#E5E5E0;display:block"><span style="display:block;height:100%;width:${Number(i.value||0)/max*100}%;background:${i.highlight ? '#FF5500' : '#222222'}"></span></span><strong style="text-align:right;font-variant-numeric:tabular-nums">${esc(i.display ?? i.value)}${i.display ? '' : esc(d.unit ?? '')}</strong></div>`).join('');
  }
  return `<figure class="chart-card" style="background:#FFFFFF;border:1px solid #DCDCD8;padding:20px;margin:24px 0;border-radius:0">${d.title ? `<figcaption style="font-weight:800;letter-spacing:-0.02em;margin-bottom:12px">${esc(d.title)}</figcaption>` : ''}${body}${d.source ? `<p style="font-size:12px;color:#767676;margin:12px 0 0">${esc(d.source)}</p>` : ''}</figure>`;
}
const chartPlugin = { name: 'metaspec-chart', code(node, ctx) { if (node.lang === 'chart') ctx.replaceNode(node, { raw: chartHtml(node.value), mdxExpressions: false }); } };
// 본문 이미지: 표시 폭에 맞는 축소본 + width/height 예약 + 지연 로딩으로 LCP·CLS·용량을 줄인다.
const shrinkImage = (url) => {
  if (/steamstatic\.com/.test(url)) return url.replace(/\.1920x1080\.(jpg|png)/i, '.600x338.$1').replace('library_hero.jpg', 'header.jpg');
  if (/img\.itch\.zone/.test(url) && url.includes('/original/')) return `https://images.weserv.nl/?url=${encodeURIComponent(url.replace(/^https:\/\//, ''))}&w=800&output=webp`;
  try { const u = new URL(url); for (const k of ['width', 'w']) { const v = Number(u.searchParams.get(k)); if (v > 800) u.searchParams.set(k, '800'); } if (u.hostname === 'image.api.playstation.com' && !u.searchParams.has('w')) u.searchParams.set('w', '800'); return u.href; } catch { return url; }
};
const imageVariant = (url, width) => {
  if (/img\.itch\.zone/.test(url) && url.includes('/original/')) return `https://images.weserv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ''))}&w=${width}&output=webp`;
  try {
    const u = new URL(url);
    const resize = (widthKey, heightKey) => {
      const originalWidth = Number(u.searchParams.get(widthKey));
      const originalHeight = Number(u.searchParams.get(heightKey));
      u.searchParams.set(widthKey, String(width));
      if (originalWidth > 0 && originalHeight > 0) u.searchParams.set(heightKey, String(Math.round(originalHeight * width / originalWidth)));
      u.searchParams.delete('dpr');
      return u.href;
    };
    if (u.hostname === 'images.weserv.nl') return resize('w', 'h');
    if (u.searchParams.has('width')) return resize('width', 'height');
    if (u.searchParams.has('w')) return resize('w', 'h');
    if (u.hostname === 'image.api.playstation.com') { u.searchParams.set('w', String(width)); return u.href; }
  } catch { return null; }
  return null;
};
const imageSrcset = (url) => {
  const variants = [400, 680, 960].map((w) => [imageVariant(url, w), w]).filter(([u]) => u);
  return variants.length > 1 ? variants.map(([u, w]) => `${esc(u)} ${w}w`).join(', ') : '';
};
const imagePlugin = { name: 'metaspec-image', image(node, ctx) { const srcset = imageSrcset(node.url); ctx.replaceNode(node, { raw: `<img src="${esc(shrinkImage(node.url))}"${srcset ? ` srcset="${srcset}" sizes="(max-width: 720px) 100vw, 680px"` : ''} alt="${esc(node.alt ?? '')}" width="1280" height="720" loading="lazy" decoding="async" />`, mdxExpressions: false }); } };

// https://astro.build/config
export default defineConfig({
  site: 'https://metaspecdaily.com',
  markdown: { processor: satteri({ mdastPlugins: [chartPlugin, imagePlugin] }) },
  redirects: { '/posts/news-23778f5bae63fc6e': '/posts/cd-projekt-ai-tools-human-developers-witcher/', '/posts/news-59a0f0f2c59e29f4': '/posts/half-life-3-missing-game-awards-again/', '/posts/news-6425b25f87272e39': '/posts/bioshock-remake-ken-levine-feedback/', '/posts/news-7eb94153072f271f': '/posts/queens-domain-devs-legend-of-melda-free-game/', '/posts/news-e37e3cdcc769a786': '/posts/injustice-3-official-reveal-trailer/', '/posts/news-e917de7de6664dbe': '/posts/mandrake-river-objects-overfishing-life-sim/', '/posts/review-2288340': '/posts/ace-combat-8-wings-of-theve-review/', '/posts/review-3384600': '/posts/professor-layton-new-world-of-steam-review/', '/posts/review-4150720': '/posts/pukey-goddess-shot-trick-review/', '/posts/review-4530370': '/posts/football-manager-27-review/', '/posts/review-5099290': '/posts/dub-night-live-review/', '/posts/pc-action-optimization-spec-2026': '/posts/pc-action-optimization-spec-guide/', '/posts/larian-divinity-gameplay-april-2027': '/posts/larian-divinity-gameplay-pax-east-2027/' },
  integrations: [sitemap({
    filter: (page) => { const path = new URL(page).pathname; const noindex = ['/login/', '/signup/', '/settings/', '/search/', '/community/write/']; const gameHub = path.match(/^\/games\/([^/]+)\/$/)?.[1]; return !noindex.includes(path) && !(gameHub && !articleGameSlugs.has(gameHub)) && !/^\/games\/[^/]+\/(board|gallery|news|info)\/$/.test(path) && !path.startsWith('/admin/') && !path.startsWith('/sns/') && !path.startsWith('/og/') && !path.startsWith('/compare/') && !thinCollections.has(path); },
    serialize: (item) => { const path = new URL(item.url).pathname; const slug = path.match(/^\/posts\/([^/]+)\/$/)?.[1]; const latestPost = [...postMeta.values()].sort().at(-1); const lastmod = slug ? postMeta.get(slug) : path === '/' ? latestPost : hubMeta.get(path) ?? hubMeta.get(decodeURI(path)); return lastmod ? { ...item, lastmod } : item; },
  })],
});
