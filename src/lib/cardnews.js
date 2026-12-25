// 확정 카드뉴스 템플릿 (2026-12-26). 배경 이미지와 텍스트만 교체하고
// 구도·폰트·자간·배지·그라데이션은 바꾸지 않는다.
// 기준: cardnews-sample-arc-raiders-v4.png (1080x1350)
const div = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });

export function cardDate(pubDate) {
  const d = new Date(pubDate);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}.${p(d.getUTCMonth() + 1)}.${p(d.getUTCDate())}`;
}

export function firstImageSource(body = '') {
  const m = String(body).match(/이미지 출처:\s*([^\n*]+)/);
  return m ? m[1].trim() : '';
}

export function buildCardNews({ title, summary, pubDate, imageUrl, source }) {
  const children = [];
  if (imageUrl) {
    children.push({ type: 'img', props: { src: imageUrl, width: 1080, height: 1350, style: { position: 'absolute', top: 0, left: 0, width: '1080px', height: '1350px', objectFit: 'cover' } } });
  }
  children.push(div({
    position: 'absolute', left: 0, right: 0, bottom: 0, height: '780px',
    backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.55) 45%, rgba(0,0,0,0.88))',
  }, ''));
  // 우측 상단 날짜: 로고 대신 작고 흐리게
  children.push(div({
    position: 'absolute', top: '44px', left: '0px', width: '1000px',
    justifyContent: 'flex-end', paddingRight: '56px', fontSize: '30px',
    color: 'rgba(255,255,255,0.55)', letterSpacing: '1px',
  }, cardDate(pubDate)));
  children.push(div({
    position: 'absolute', left: '64px', right: '64px', bottom: '56px',
    flexDirection: 'column',
  }, [
    div({
      alignSelf: 'flex-start', backgroundColor: '#FF5500', color: '#FFFFFF',
      fontSize: '34px', letterSpacing: '2px', padding: '12px 26px', borderRadius: '10px',
      marginBottom: '34px',
    }, 'METASPEC NEWS'),
    div({
      fontSize: '68px', lineHeight: 1.16, letterSpacing: '-1.5px', color: '#FFFFFF',
      marginBottom: '26px',
    }, String(title || '').slice(0, 90)),
    div({
      fontSize: '36px', lineHeight: 1.45, letterSpacing: '-0.5px',
      color: 'rgba(255,255,255,0.88)', marginBottom: '44px',
    }, String(summary || '').slice(0, 110).replace(/[^.。]*$/, '').trim() || String(summary || '').slice(0, 60)),
    div({ height: '1px', backgroundColor: 'rgba(255,255,255,0.35)', marginBottom: '30px' }, ''),
    div({ justifyContent: 'space-between', alignItems: 'center' }, [
      div({ alignItems: 'center', gap: '14px' }, [
        div({ fontSize: '36px', letterSpacing: '1px', color: '#FFFFFF' }, 'METASPEC'),
        div({ width: '16px', height: '34px', backgroundColor: '#FF5500' }, ''),
      ]),
      div({ fontSize: '30px', color: 'rgba(255,255,255,0.75)' },
        source ? `이미지 출처: ${source}` : ''),
    ]),
  ]));
  return div({
    position: 'relative', width: '1080px', height: '1350px',
    backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden',
  }, children);
}
