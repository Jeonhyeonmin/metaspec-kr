// X 모션 영상 장면 템플릿. 카드뉴스 확정 구도(왼쪽 정렬·오렌지 배지·
// 옅은 하단 그라데이션·그림자 없음)를 장면마다 유지하고 배경과
// 텍스트만 교체한다. 1080x1350.
const div = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });

export function extractNumbers(text = '', limit = 3) {
  const seen = new Set(); const out = [];
  for (const m of String(text).matchAll(/\d[\d,]*(?:\.\d+)?\s*(?:%|만\s*장|만\s*명|명|장|달러|원|년|월|일|시간|배)?/g)) {
    const v = m[0].trim().replace(/\s+/g, ' ');
    if (!v || seen.has(v) || /^\d{4}년?$/.test(v)) continue;
    seen.add(v); out.push(v);
    if (out.length >= limit) break;
  }
  return out;
}

export function buildScenes({ title, summary, metrics = [], gameTitle = '' }) {
  const nums = metrics.length
    ? metrics.slice(0, 3).map((m) => `${m.label} ${m.value}`)
    : extractNumbers(`${title} ${summary}`, 3);
  const firstSentence = String(summary || '').split(/(?<=[.。])\s/)[0]?.trim() || '';
  return [
    { kicker: 'METASPEC NEWS', headline: String(title || '').slice(0, 90), sub: gameTitle || '' },
    { kicker: '핵심 숫자', headline: nums.join('\n') || String(title || '').slice(0, 60), sub: firstSentence.slice(0, 110), big: true },
    { kicker: '무슨 일이 있었나', headline: firstSentence.slice(0, 90) || String(summary || '').slice(0, 90), sub: String(summary || '').slice(firstSentence.length).trim().slice(0, 110) },
    { kicker: '여러분의 선택은?', headline: 'A. 진짜 변화다\nB. 일시적인 흐름이다', sub: '이유와 함께 답글로 남겨 주세요. 나중에 다시 보려면 저장해 두세요.', big: true },
  ];
}

export function narrationText({ title, summary }) {
  const clean = (s) => String(s || '').replace(/[#*_`>[\]()]/g, '').replace(/\s+/g, ' ').trim();
  const text = `${clean(title)}. ${clean(summary)} 여러분은 어떻게 보세요? 답글로 알려 주세요.`;
  return text.slice(0, 260);
}

export function buildScene({ scene, imageUrl, source, index, total }) {
  const children = [];
  if (imageUrl) {
    children.push({ type: 'img', props: { src: imageUrl, width: 1080, height: 1350, style: { position: 'absolute', top: 0, left: 0, width: '1080px', height: '1350px', objectFit: 'cover' } } });
  }
  children.push(div({
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '820px',
    backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.5) 45%, rgba(0,0,0,0.88))',
  }, ''));
  children.push(div({
    position: 'absolute', top: '44px', left: '0px', width: '1000px',
    justifyContent: 'flex-end', paddingRight: '56px', fontSize: '30px',
    color: 'rgba(255,255,255,0.55)', letterSpacing: '1px',
  }, `${index + 1}/${total}`));
  const lines = String(scene.headline || '').split('\n').filter(Boolean);
  children.push(div({
    position: 'absolute', left: '64px', right: '64px', bottom: '56px', flexDirection: 'column',
  }, [
    div({
      alignSelf: 'flex-start', backgroundColor: '#FF5500', color: '#FFFFFF',
      fontSize: '34px', letterSpacing: '2px', padding: '12px 26px', borderRadius: '10px', marginBottom: '34px',
    }, scene.kicker),
    div({ flexDirection: 'column', marginBottom: '26px' },
      lines.map((line) => div({
        fontSize: scene.big ? '84px' : '68px', lineHeight: 1.18, letterSpacing: '-1.5px',
        color: scene.big && /\d/.test(line) ? '#FF7A29' : '#FFFFFF',
      }, line))),
    scene.sub ? div({
      fontSize: '36px', lineHeight: 1.45, letterSpacing: '-0.5px',
      color: 'rgba(255,255,255,0.88)', marginBottom: '44px',
    }, scene.sub) : div({ height: '44px' }, ''),
    div({ height: '1px', backgroundColor: 'rgba(255,255,255,0.35)', marginBottom: '30px' }, ''),
    div({ justifyContent: 'space-between', alignItems: 'center' }, [
      div({ alignItems: 'center', gap: '14px' }, [
        div({ fontSize: '36px', letterSpacing: '1px', color: '#FFFFFF' }, 'METASPEC'),
        div({ width: '16px', height: '34px', backgroundColor: '#FF5500' }, ''),
      ]),
      div({ fontSize: '30px', color: 'rgba(255,255,255,0.75)' }, source ? `이미지 출처: ${source}` : ''),
    ]),
  ]));
  return div({
    position: 'relative', width: '1080px', height: '1350px',
    backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden',
  }, children);
}
