#!/usr/bin/env node
// IndexNow 스윕 사이트맵 파싱 테스트.
import assert from 'node:assert';
import { parseSitemapPosts } from '../functions/api/admin/publishing/_indexnow.js';

const now = Date.parse('2027-01-01T00:00:00Z');
const xml = `<urlset>
<url><loc>https://metaspecdaily.com/</loc><lastmod>2026-12-31T23:00:00.000Z</lastmod></url>
<url><loc>https://metaspecdaily.com/posts/new-article/</loc><lastmod>2026-12-31T20:00:00.000Z</lastmod></url>
<url><loc>https://metaspecdaily.com/posts/older-article/</loc><lastmod>2026-12-30T20:00:00.000Z</lastmod></url>
<url><loc>https://metaspecdaily.com/posts/stale-article/</loc><lastmod>2026-12-20T20:00:00.000Z</lastmod></url>
<url><loc>https://metaspecdaily.com/posts/no-date/</loc></url>
<url><loc>https://example.com/posts/external/</loc><lastmod>2026-12-31T20:00:00.000Z</lastmod></url>
</urlset>`;

const posts = parseSitemapPosts(xml, now);
assert.deepEqual(
  posts.map((p) => p.url),
  [
    'https://metaspecdaily.com/posts/older-article/',
    'https://metaspecdaily.com/posts/new-article/',
  ],
  '최근 72시간 기사만 오래된 순서로 남아야 한다',
);
assert.deepEqual(parseSitemapPosts('', now), [], '빈 사이트맵은 빈 배열');
console.log('test_indexnow_sweep 통과');
