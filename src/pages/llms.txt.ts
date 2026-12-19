import { getPublishedPosts } from '../utils/posts';
export async function GET() {
  const posts = (await getPublishedPosts()).sort((a,b)=>b.data.pubDate.valueOf()-a.data.pubDate.valueOf());
  const lines = [
    '# 메타스펙 (METASPEC)',
    '',
    '> 메타스펙(METASPEC)은 PC, 콘솔, 인디 게임 트렌드와 실제 유저 평가, 시스템 요구 사양을 데이터로 분석하는 한국어 게임 웹진입니다.',
    '',
    '- 공식 사이트: https://metaspecdaily.com/',
    '- 사이트 소개: https://metaspecdaily.com/about/',
    '- X: https://x.com/metaspecdaily',
    '- RSS: https://metaspecdaily.com/rss.xml',
    '- 게임 허브: https://metaspecdaily.com/games/',
    '',
    '## 게임 리뷰',
  ];
  for (const p of posts.filter(p=>p.data.category==='게임 리뷰')) {
    lines.push(`- [${p.data.gameTitle}](https://metaspecdaily.com/posts/${p.id}/) ${p.data.pubDate.toISOString().slice(0,10)} ${p.data.specMetrics?.approvalRate ?? ''} ${p.data.description}`);
  }
  lines.push('', '## 최신 소식·분석');
  for (const p of posts.filter(p=>p.data.category!=='게임 리뷰')) {
    lines.push(`- [${p.data.title}](https://metaspecdaily.com/posts/${p.id}/) ${p.data.pubDate.toISOString().slice(0,10)} ${p.data.description}`);
  }
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
