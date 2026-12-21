import { getPublishedPosts } from '../utils/posts';
export async function GET() {
  const posts = (await getPublishedPosts()).sort((a,b)=>b.data.pubDate.valueOf()-a.data.pubDate.valueOf());
  const lines = [
    '# 메타스펙 (METASPEC)',
    '',
    '> 메타스펙(METASPEC)은 게임 소식과 리뷰, 게임별 정보와 커뮤니티, 출시 일정, 메타스펙 스코어를 데이터로 분석해 한곳에서 제공하는 게임 포털입니다.',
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
  lines.push('', '## 최신 소식');
  for (const p of posts.filter(p=>p.data.category!=='게임 리뷰')) {
    lines.push(`- [${p.data.title}](https://metaspecdaily.com/posts/${p.id}/) ${p.data.pubDate.toISOString().slice(0,10)} ${p.data.description}`);
  }
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
