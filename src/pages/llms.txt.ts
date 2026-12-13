import { getPublishedPosts } from '../utils/posts';
export async function GET() {
  const posts = (await getPublishedPosts()).sort((a,b)=>b.data.pubDate.valueOf()-a.data.pubDate.valueOf());
  const lines = ['# MetaSpec Daily (메타스펙)','', '> 스팀 공개 데이터 기반 정량 게임 분석 웹진 https://metaspecdaily.com','', '## 게임 리뷰'];
  for (const p of posts.filter(p=>p.data.category==='게임 리뷰')) {
    lines.push(`- [${p.data.gameTitle}](https://metaspecdaily.com/posts/${p.id}/) ${p.data.pubDate.toISOString().slice(0,10)} ${p.data.specMetrics?.approvalRate ?? ''} ${p.data.description}`);
  }
  lines.push('', '## 최신 소식·트렌드');
  for (const p of posts.filter(p=>p.data.category!=='게임 리뷰')) {
    lines.push(`- [${p.data.title}](https://metaspecdaily.com/posts/${p.id}/) ${p.data.pubDate.toISOString().slice(0,10)} ${p.data.description}`);
  }
  return new Response(lines.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
