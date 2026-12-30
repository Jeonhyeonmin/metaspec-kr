// 인스타그램 캐러셀 확정 템플릿 v4 (2026-12-29 사용자 승인, v3 개선판), 기준: 아크 레이더스/파이널 판타지 레저넌스 첫 게시물)
// 전체 규격은 docs/INSTAGRAM_CAROUSEL_TEMPLATE.md. 임의 변경 금지 — 바꾸려면 시안을 먼저 보고받는다.
// 1080x1350, 표지 1장+본문 3장+결론 1장=5장 고정, 마지막에 영상. 왼쪽 64px 정렬.
// 폰트 Pretendard: 표지 제목 SemiBold 108px 자간 -3px 줄 피치 131px, 본문 제목 SemiBold 72px 자간 -2px 피치 96px,
// 부제 Medium 42px 자간 -0.5px, 본문 Regular 40px 자간 -0.5px 피치 56px. Bold(700) 사용 금지.
// 오렌지 바 48x7 #FF5500, 핵심 수치만 오렌지, 하단 그라데이션 780px(0 -> 0.32@42% -> 0.82), 텍스트 그림자 없음.
// 하단 중앙 METASPEC(SemiBold 30px)은 표지에만. 페이지 번호 Regular 28px 우상단, 출처 Regular 24px.
// 배경: 장마다 다른 이미지, 중복·좌우 반전·팬 크롭 재사용 금지. 게임 UI 글자·카드·버튼이
// 하단 텍스트 영역과 겹치는 배경은 쓰지 않는다 — 글자 없는 구역으로 크롭하고, 없으면 다른 배경을 고른다.
// 지표 행은 본문 장 안에만 넣고 배경 글자 위에 얹지 않는다. 데이터 행 비율 막대는 넣지 않는다(사용자 지시).
// v4 개선: 하단 그라데이션에 왼쪽 페이드(rgba(4,5,8,0.34), 72% 지점에서 소멸)를 겹쳐 복잡한 배경에서도
// 본문·질문이 읽히게 한다(그림자 없음). 배경은 초점 위치를 골라 크롭하고 채도·대비·선명도를 소폭 올린다.
// 표지 제목은 핵심 수치를 직접 드러내는 2줄 후킹으로 쓴다. 기사 전체 제목을 그대로 넣지 않는다.
// 본문 2~3줄, 결론 장에 선택지 질문(오렌지 강조)+프로필 링크 안내.
export const INSTAGRAM_TEMPLATE_V4 = Object.freeze({
  width: 1080, height: 1350, slideCount: 5, lastSlideVideo: true,
  marginX: 64, orange: '#FF5500', bar: { width: 48, height: 7 },
  coverTitle: { font: 'Pretendard SemiBold', size: 108, letterSpacing: -3, linePitch: 131 },
  bodyTitle: { font: 'Pretendard SemiBold', size: 72, letterSpacing: -2, linePitch: 96 },
  subtitle: { font: 'Pretendard Medium', size: 42, letterSpacing: -0.5 },
  body: { font: 'Pretendard Regular', size: 40, letterSpacing: -0.5, linePitch: 56 },
  gradient: { height: 780, stops: [[0, 0], [0.42, 0.32], [1, 0.82]] },
  leftFade: { color: 'rgba(4,5,8,0.34)', fadeTo: '72%' },
  metrics: { valueSize: 44, labelSize: 34, labelOffsetX: 330, rowHeight: 76, ratioBar: false },
  question: { size: 42 },
  background: { distinctPerSlide: true, noFlip: true, noTextOverlap: true },
});
export const INSTAGRAM_TEMPLATE_V3 = INSTAGRAM_TEMPLATE_V4;
const div = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });

export const INSTAGRAM_SLIDE_COUNT = 5;

/* 배경 검수 자동화: 게임 UI 글자·카드·메뉴가 하단 텍스트와 겹칠 가능성이
   높은 이미지를 뒤로 미룬다. URL과 대체 텍스트의 신호로 점수를 매기며,
   키아트·아트워크는 앞으로, HUD·메뉴·인벤토리·카드 선택 화면은 뒤로 보낸다.
   후보가 부족하면 버리지 않고 순서만 바꾼다(장수 5장 고정 유지). */
export function backgroundRiskScore(url = '', alt = '') {
  const s = `${url} ${alt}`.toLowerCase();
  let score = 0;
  if (/(keyart|key-art|artwork|capsule|header|cover|poster|wallpaper|키아트|아트워크|포스터)/.test(s)) score -= 3;
  if (/(hud|\bui\b|menu|inventory|character[-_ ]?select|deck|card|map|minimap|quest|dialog|메뉴|인벤토리|카드|덱|캐릭터 선택|지도|퀘스트|대화창|상점|설정 화면)/.test(s)) score += 4;
  if (/(screenshot|스크린샷|인게임|게임 화면|플레이 화면)/.test(s)) score += 1;
  return score;
}

/** 본문 이미지 + 표지에서 서로 다른 배경만 검수 점수 순으로 뽑는다. */
export function distinctImages(body = '', coverImage = null, limit = INSTAGRAM_SLIDE_COUNT) {
  const candidates = [];
  const text = String(body || '');
  const re = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)|<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(text))) candidates.push({ url: m[2] || m[3], alt: m[1] || '' });
  if (coverImage) candidates.unshift({ url: coverImage, alt: 'cover' });
  const seen = new Set();
  const unique = [];
  candidates.forEach(({ url: raw, alt }, order) => {
    const url = String(raw || '').trim();
    if (!/^https?:\/\//.test(url)) return;
    // satori와 resvg가 디코딩하지 못하는 형식은 후보 단계에서 제외한다.
    if (/\.(avif|webp)(\?|$)/i.test(url)) return;
    // 같은 이미지의 크기 파라미터 차이도 중복으로 본다.
    const key = url.split('?')[0].replace(/\.\d+x\d+\./, '.');
    if (seen.has(key)) return;
    seen.add(key);
    unique.push({ url, alt, order, risk: backgroundRiskScore(url, alt) });
  });
  // 표지(첫 후보)는 표지 장 배경으로 고정한다. 나머지는 위험도가
  // 낮고 앞 장면과 종류가 겹치지 않는 순서로 골라 배경을 골고루 쓴다.
  const [first, ...rest] = unique;
  const sceneOf = (x) => {
    const hay = `${x.url} ${x.alt || ''}`.toLowerCase();
    if (/(hud|menu|inventory|deck|card|ui|메뉴|인벤토리|카드|덱)/.test(hay)) return 'ui';
    if (/(combat|battle|boss|전투|보스|행군)/.test(hay)) return 'combat';
    if (/(keyart|key-art|artwork|poster|키아트|아트워크)/.test(hay)) return 'key_art';
    if (/(character|캐릭터|인물)/.test(hay)) return 'character';
    return 'scene';
  };
  const picked = first ? [first] : [];
  const sceneCounts = new Map();
  const pool = [...rest];
  while (picked.length < limit && pool.length) {
    let bestIdx = 0;
    let bestScore = Infinity;
    pool.forEach((x, idx) => {
      const score = x.risk * 10 + (sceneCounts.get(sceneOf(x)) || 0) * 6 + x.order * 0.01;
      if (score < bestScore) { bestScore = score; bestIdx = idx; }
    });
    const [next] = pool.splice(bestIdx, 1);
    picked.push(next);
    sceneCounts.set(sceneOf(next), (sceneCounts.get(sceneOf(next)) || 0) + 1);
  }
  return picked.map((x) => x.url);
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
  // 기준 게시물(아크 레이더스/FFR) 형식 그대로: 표지 1장 + 본문 3장 + 결론 1장 = 5장.
  // 부제=맥락 한 줄, 제목=2줄 짧은 후킹, 본문=2~3줄, 마지막 장=결론+질문+프로필 링크.
  const full = cleanText(title);
  const colon = full.split(/[:：]/);
  const coverSubtitle = colon.length > 1 ? shortPhrase(colon[0], 26) : shortPhrase(gameTitle || category || '게임 소식', 26);
  const coverTitle = shortPhrase(colon.length > 1 ? colon.slice(1).join(' ') : full, 19);
  const slides = [{ subtitle: coverSubtitle, title: coverTitle, body: '' }];
  const bodySlots = Math.max(0, count - 2);
  const sections = String(body || '').split(/\n(?=#{2,3}\s)/);
  const sectionSlides = [];
  for (const section of sections) {
    const head = section.match(/^#{2,3}\s+(.+)$/m);
    const withoutHead = head ? section.replace(head[0], '') : section;
    const paragraphs = withoutHead.split(/\n\s*\n/).map(cleanText).filter((p) =>
      p.length >= 30 && !/이미지 출처|출처:/.test(p) && !/^https?:/.test(p));
    if (!paragraphs.length) continue;
    const first = paragraphs[0];
    const sentence = (first.match(/^.*?(?:(?<!\d)[.。!?](?!\d)|$)/) || [first.slice(0, 60)])[0].trim();
    sectionSlides.push({
      subtitle: cleanText(head?.[1] || category || '게임 소식').slice(0, 28),
      title: shortPhrase(sentence.replace(/[.。]$/, ''), 26),
      body: shortBody(first),
    });
  }
  slides.push(...sectionSlides.slice(0, bodySlots));
  const cleanMetrics = (Array.isArray(metrics) ? metrics : [])
    .filter((m) => m?.label && m?.value)
    .slice(0, 3)
    .map((m) => ({ label: cleanText(m.label).slice(0, 28), value: cleanText(m.value).slice(0, 20) }));
  if (cleanMetrics.length && slides.length > 1) {
    // 기준 게시물처럼 수치는 본문 장 안에 데이터 행으로 넣는다. 별도 장으로 빼지 않는다.
    slides[1] = { ...slides[1], metrics: cleanMetrics, body: shortBody(slides[1].body, 56) };
  }
  const descSentences = cleanText(description).split(/(?<=[.。!?])\s+/).filter((p) => p.length >= 20);
  let fill = 0;
  while (slides.length < count - 1) {
    const extra = sectionSlides[bodySlots + fill] || (descSentences[fill] ? {
      subtitle: cleanText(category || '게임 소식').slice(0, 28),
      title: shortPhrase(descSentences[fill].replace(/[.。]$/, ''), 26),
      body: shortBody(descSentences[fill]),
    } : null);
    if (!extra || slides.some((slide) => slide.title === extra.title)) break;
    slides.push(extra); fill += 1;
  }
  const fillers = ['핵심만 다시 보면', '숫자로 보면 이렇다', '놓치면 안 되는 부분'];
  while (slides.length < count - 1) {
    slides.push({ subtitle: '메타스펙 정리', title: fillers[slides.length % fillers.length], body: shortBody(description) });
  }
  const lastSection = sectionSlides[sectionSlides.length - 1];
  slides.push({
    subtitle: '그래서',
    title: lastSection && !slides.some((slide) => slide.title === lastSection.title)
      ? lastSection.title : '결론은 이렇다',
    body: shortBody(description || lastSection?.body || ''),
    question: '여러분은 어떻게 보세요?',
    profileLink: true,
  });
  return slides.slice(0, count);
}

function shortBody(text, max = 84) {
  const clean = cleanText(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('다. '), cut.lastIndexOf(' '));
  return (end > 30 ? cut.slice(0, end + 1) : cut).trim();
}

/** 숫자 토큰만 오렌지로 칠한 제목 노드. */
function titleNode(title, size = 108) {
  const cover = size >= 108;
  const words = String(title || '').split(/\s+/).filter(Boolean);
  return div({ flexWrap: 'wrap', fontSize: `${size}px`, fontWeight: 600, lineHeight: cover ? 131 / 108 : 96 / 72, letterSpacing: cover ? '-3px' : '-2px', color: '#FFFFFF' },
    words.map((w) => div({
      marginRight: `${Math.round(size * 0.2)}px`,
      color: /\d/.test(w) ? '#FF5500' : '#FFFFFF',
    }, w)));
}

export function buildInstagramSlide({ subtitle, title, body, imageUrl, index, total, source, metrics = [], question = '', profileLink = false }) {
  const first = index === 0;
  const children = [];
  if (imageUrl) {
    children.push({ type: 'img', props: { src: imageUrl, width: 1080, height: 1350, style: { position: 'absolute', top: 0, left: 0, width: '1080px', height: '1350px', objectFit: 'cover', objectPosition: '50% 0%' } } });
  }
  children.push(div({
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '780px',
    backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.32) 42%, rgba(0,0,0,0.82))',
  }, ''));
  children.push(div({
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '920px',
    backgroundImage: 'linear-gradient(to right, rgba(4,5,8,0.34), rgba(4,5,8,0) 72%)',
  }, ''));
  if (!first) {
    children.push(div({
      position: 'absolute', top: '52px', left: '0px', width: '1016px',
      justifyContent: 'flex-end', fontSize: '28px', fontWeight: 400, color: 'rgba(255,255,255,0.85)',
    }, `${index + 1} / ${total}`));
  }
  const block = [
    div({ width: '48px', height: '7px', backgroundColor: '#FF5500', marginBottom: '30px' }, ''),
    div({ fontSize: '42px', fontWeight: 500, letterSpacing: '-0.5px', lineHeight: 1.3, color: 'rgba(255,255,255,0.92)', marginBottom: '22px' }, subtitle || ''),
    titleNode(title, first ? 108 : 72),
  ];
  if (!first && body) {
    block.push(div({
      fontSize: '40px', fontWeight: 400, letterSpacing: '-0.5px', lineHeight: 56 / 40, color: 'rgba(255,255,255,0.9)', marginTop: '36px',
    }, body));
  }
  if (!first && metrics.length) {
    block.push(div({ flexDirection: 'column', marginTop: '36px' },
      metrics.map((m) => div({
        alignItems: 'baseline', paddingTop: '14px', paddingBottom: '18px',
        borderBottom: '3px solid rgba(255,255,255,0.27)',
      }, [
        div({ width: '330px', fontSize: '44px', fontWeight: 600, color: '#FF5500' }, m.value),
        div({ fontSize: '34px', fontWeight: 400, color: 'rgba(255,255,255,0.92)' }, m.label),
      ]))));
  }
  if (!first && question) {
    const qWords = question.split(/\s+/);
    block.push(div({ flexWrap: 'wrap', fontSize: '42px', fontWeight: 600, letterSpacing: '-1px', marginTop: '40px', color: '#FFFFFF' },
      qWords.map((w, i) => div({
        marginRight: '12px',
        color: i === 0 ? '#FFFFFF' : '#FF5500',
      }, w))));
  }
  if (!first && profileLink) {
    block.push(div({
      fontSize: '30px', fontWeight: 400, color: 'rgba(255,255,255,0.85)', marginTop: '22px',
    }, '자세한 분석은 프로필 링크에서 확인하세요.'));
  }
  if (!first && source) {
    block.push(div({
      fontSize: '24px', fontWeight: 400, color: 'rgba(255,255,255,0.85)', marginTop: '28px',
    }, `이미지 출처: ${source}`));
  }
  children.push(div({
    position: 'absolute', left: '64px', right: '64px', bottom: first ? '150px' : '72px',
    flexDirection: 'column',
  }, block));
  if (first) {
    children.push(div({
      position: 'absolute', left: '0px', width: '1080px', bottom: '52px',
      justifyContent: 'center', fontSize: '30px', fontWeight: 600, letterSpacing: '10px', color: '#FFFFFF',
    }, 'METASPEC'));
  }
  return div({
    position: 'relative', width: '1080px', height: '1350px',
    backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden',
  }, children);
}
