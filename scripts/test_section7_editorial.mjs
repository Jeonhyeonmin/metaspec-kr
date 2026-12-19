import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const cat = readFileSync('src/pages/category/[slug].astro','utf8');
const post = readFileSync('src/pages/posts/[...slug].astro','utf8');
const css = readFileSync('src/styles/global.css','utf8');
const card = readFileSync('src/components/editorial/ArticleCard.astro','utf8');
// 목록: 마스트헤드·섹션 탭·검색·유형별 레이아웃, 필터 계약 유지
for (const t of ['mag-masthead','mag-tabs','/rumors/','action="/search/"','mag-news-row','review-card','data-list-lead','data-list-item','data-list-more','leadMetric']) assert.ok(cat.includes(t), t);
// 기사: 유형 클래스·판정 스트립·SEO 자산 유지
for (const t of ['data-article-type={articleType}','verdict-strip','canonicalPath','NewsArticle','BreadcrumbList','CommentsBoard','ArticleSources']) assert.ok(post.includes(t), t);
// 본문 타이포 유형 차별화
for (const t of ['counter(mag-h2','data-article-type="review"','data-article-type="fact-check"','#article-body blockquote','.verdict-score']) assert.ok(css.includes(t), t);
assert.ok(card.includes("'review-card'") && card.includes('hideDate'));
console.log('section7 editorial ok');
