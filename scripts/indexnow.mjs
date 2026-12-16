#!/usr/bin/env node
// 배포 후 최신 기사 URL을 IndexNow(Bing·네이버·Yandex)에 알린다.
// INDEXNOW_KEY 환경 변수가 있을 때만 실행한다.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const key = process.env.INDEXNOW_KEY?.trim();
const dryRun = process.argv.includes('--dry-run');
if (!key && !dryRun) {
  console.log('INDEXNOW_KEY가 없어 IndexNow 핑을 건너뜁니다.');
  process.exit(0);
}
const host = 'metaspecdaily.com';
const postsDir = path.join(process.cwd(), 'src/content/posts');
const files = (await readdir(postsDir)).filter((f) => f.endsWith('.md'));
const posts = [];
for (const file of files) {
  const text = await readFile(path.join(postsDir, file), 'utf8');
  const date = text.match(/^pubDate:\s*"?([^"\n]+)"?/m)?.[1];
  const status = text.match(/^status:\s*"?([^"\n]+)"?/m)?.[1];
  if (status && status !== 'published') continue;
  posts.push({ slug: file.replace(/\.md$/, ''), date: date ? new Date(date).valueOf() : 0 });
}
posts.sort((a, b) => b.date - a.date);
const argUrls = process.argv.slice(2).filter((a) => a.startsWith('https://'));
const urlList = argUrls.length ? argUrls : [`https://${host}/`, ...posts.slice(0, 5).map((p) => `https://${host}/posts/${p.slug}/`)];
const payload = { host, key: key ?? '(dry-run)', keyLocation: `https://${host}/${key ?? 'INDEXNOW_KEY'}.txt`, urlList };
if (dryRun) { console.log(JSON.stringify(payload, null, 2)); process.exit(0); }
try {
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  console.log(`IndexNow ${res.status} · ${urlList.length}개 URL 전송`);
  if (!res.ok && res.status !== 202) process.exitCode = 1;
} catch (err) {
  console.error('IndexNow 전송 실패:', err.message);
  process.exitCode = 1;
}
