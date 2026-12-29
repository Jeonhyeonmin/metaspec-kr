// 인스타그램 캐러셀 확정 템플릿 (2026-12-26)
// 1080x1350, 왼쪽 정렬, 오렌지 바, 작은 부제(42px), 큰 제목(108px 고정),
// 핵심 수치 오렌지, 옅은 하단 그라데이션, 텍스트 그림자 없음.
// 하단 중앙 METASPEC은 첫 장에만. 배경 이미지는 장마다 달라야 하며
// 중복·좌우 반전 금지 — distinctImages가 URL 기준으로 중복을 제거한다.
const div = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });

export const INSTAGRAM_SLIDE_COUNT = 5;

/** 본문 이미지 + 표지에서 서로 다른 배경만 순서대로 뽑는다. */
export function distinctImages(body = '', coverImage = null, limit = INSTAGRAM_SLIDE_COUNT) {
  const urls = [];
  const text = String(body || '');
  const re = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)|<img[^>]+src=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(text))) urls.push(m[1] || m[2]);
  if (coverImage) urls.unshift(coverImage);
  const seen = new Set();
  const out = [];
  for (const raw of urls) {
    const url = String(raw || '').trim();
    if (!/^https?:\/\//.test(url)) continue;
    // 같은 이미지의 크기 파라미터 차이도 중복으로 본다.
    const key = url.split('?')[0].replace(/\.\d+x\d+\./, '.');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
    if (out.length >= limit) break;
  }
  return out;
}

function cleanText(s) {
  return String(s || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 기사에서 슬라이드 문구를 뽑는다. 1장=제목, 이후=소제목+첫 문장. */
function shortPhrase(text, max) {
  const words = cleanText(text).split(' ').filter(Boolean);
  let out = '';
  for (const w of words) { if ((out + ' ' + w).trim().length > max) break; out = (out + ' ' + w).trim(); }
  return out || cleanText(text).slice(0, max);
}
export function slideTexts({ title, description, gameTitle, category, body = '', metrics = [] }, count = INSTAGRAM_SLIDE_COUNT) {
  // 기준 게시물(아크 레이더스/FFR): 부제=맥락 한 줄, 제목=2줄 짧은 후킹.
  // 기사 전체 제목을 108px로 넣으면 5줄이 되어 템플릿이 무너진다.
  const full = cleanText(title);
  const colon = full.split(/[:：]/);
  const coverSubtitle = colon.length > 1 ? shortPhrase(colon[0], 26) : shortPhrase(gameTitle || category || '게임 소식', 26);
  const coverTitle = shortPhrase(colon.length > 1 ? colon.slice(1).join(' ') : full, 19);
  const slides = [{ subtitle: coverSubtitle, title: coverTitle, body: '' }];
  const sections = String(body || '').split(/\n(?=#{2,3}\s)/);
  for (const section of sections) {
    if (slides.length >= count) break;
    const head = section.match(/^#{2,3}\s+(.+)$/m);
    const withoutHead = head ? section.replace(head[0], '') : section;
    const paragraphs = withoutHead.split(/\n\s*\n/).map(cleanText).filter((p) =>
      p.length >= 30 && !/이미지 출처|출처:/.test(p) && !/^https?:/.test(p));
    if (!paragraphs.length) continue;
    const first = paragraphs[0];
    const sentence = (first.match(/^[^.。!?]+[.。!?]/) || [first.slice(0, 60)])[0].trim();
    slides.push({
      subtitle: cleanText(head?.[1] || category || '게임 소식').slice(0, 28),
      title: shortPhrase(sentence.replace(/[.。]$/, ''), 26),
      body: first.slice(0, 120),
    });
  }
  for (const metric of Array.isArray(metrics) ? metrics : []) {
    if (slides.length >= count) break;
    if (!metric?.label || !metric?.value) continue;
    slides.push({
      subtitle: cleanText(metric.label).slice(0, 28),
      title: shortPhrase(metric.value, 26),
      body: cleanText(description).slice(0, 120),
    });
  }
  const closings = [
    { subtitle: '메타스펙 정리', title: '핵심은 숫자로 확인하세요', body: cleanText(description).slice(0, 120) },
    { subtitle: '여러분의 생각은', title: '댓글로 알려주세요', body: '저장해 두고 나중에 다시 확인하세요.' },
  ];
  for (const closing of closings) {
    if (slides.length >= count) break;
    if (!slides.some((slide) => slide.title === closing.title)) slides.push(closing);
  }
  return slides.slice(0, count);
}

/** 숫자 토큰만 오렌지로 칠한 제목 노드. */
function titleNode(title, size = 108) {
  const words = String(title || '').split(/\s+/).filter(Boolean);
  return div({ flexWrap: 'wrap', fontSize: `${size}px`, lineHeight: 1.12, letterSpacing: '-2px', color: '#FFFFFF' },
    words.map((w) => div({
      marginRight: `${Math.round(size * 0.2)}px`,
      color: /\d/.test(w) ? '#FF5500' : '#FFFFFF',
    }, w)));
}

export function buildInstagramSlide({ subtitle, title, body, imageUrl, index, total, source }) {
  const first = index === 0;
  const children = [];
  if (imageUrl) {
    children.push({ type: 'img', props: { src: imageUrl, width: 1080, height: 1350, style: { position: 'absolute', top: 0, left: 0, width: '1080px', height: '1350px', objectFit: 'cover' } } });
  }
  children.push(div({
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '920px',
    backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.88))',
  }, ''));
  if (!first) {
    children.push(div({
      position: 'absolute', top: '48px', left: '0px', width: '1016px',
      justifyContent: 'flex-end', fontSize: '36px', color: 'rgba(255,255,255,0.85)',
    }, `${index + 1} / ${total}`));
  }
  const block = [
    div({ width: '64px', height: '10px', backgroundColor: '#FF5500', marginBottom: '34px' }, ''),
    div({ fontSize: '42px', lineHeight: 1.3, color: 'rgba(255,255,255,0.92)', marginBottom: '22px' }, subtitle || ''),
    titleNode(title, first ? 108 : 72),
  ];
  if (!first && body) {
    block.push(div({
      fontSize: '40px', lineHeight: 1.45, color: 'rgba(255,255,255,0.9)', marginTop: '36px',
    }, body));
  }
  if (!first && source) {
    block.push(div({
      fontSize: '30px', color: 'rgba(255,255,255,0.65)', marginTop: '40px',
    }, `이미지 출처: ${source}`));
  }
  children.push(div({
    position: 'absolute', left: '64px', right: '64px', bottom: first ? '150px' : '72px',
    flexDirection: 'column',
  }, block));
  if (first) {
    children.push(div({
      position: 'absolute', left: '0px', width: '1080px', bottom: '52px',
      justifyContent: 'center', fontSize: '38px', letterSpacing: '6px', color: '#FFFFFF',
    }, 'METASPEC'));
  }
  return div({
    position: 'relative', width: '1080px', height: '1350px',
    backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden',
  }, children);
}
