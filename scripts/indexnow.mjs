#!/usr/bin/env node
// 배포 후 최신 기사 URL을 IndexNow(Bing·네이버·Yandex)에 알린다.
// 키는 코드에 박지 않는다. INDEXNOW_KEY 환경변수를 먼저 쓰고, 없으면
// public/ 아래 공개 키 파일(파일 이름과 내용이 같은 32자리 16진수)에서
// 찾는다. 알림 실패가 발행 경로를 막지 않게 종료 코드는 항상 0이다.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

async function findKey() {
  const envKey = process.env.INDEXNOW_KEY?.trim();
  if (envKey) return envKey;
  try {
    const publicDir = path.join(process.cwd(), 'public');
    for (const file of (await readdir(publicDir)).sort()) {
      const stem = file.replace(/\.txt$/, '');
      if (!/^[0-9a-fA-F]{32}$/.test(stem)) continue;
      const text = await readFile(path.join(publicDir, file), 'utf8').catch(() => '');
      if (text.trim() === stem) return stem;
    }
  } catch { /* 키를 못 찾으면 아래에서 건너뛴다 */ }
  return '';
}

const key = await findKey();
const dryRun = process.argv.includes('--dry-run');
if (!key && !dryRun) {
  console.log('IndexNow 키를 확정할 수 없어 핑을 건너뜁니다.');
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
const argUrls = process.argv.slice(2).filter((a) => a.startsWith(`https://${host}/`));
const urlList = argUrls.length ? argUrls : [`https://${host}/`, ...posts.slice(0, 5).map((p) => `https://${host}/posts/${p.slug}/`)];
const payload = { host, key, keyLocation: `https://${host}/${key}.txt`, urlList };
if (dryRun) {
  console.log(JSON.stringify({ ...payload, key: '(redacted)', keyLocation: `https://${host}/(redacted).txt` }, null, 2));
  process.exit(0);
}
try {
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  console.log(`IndexNow ${res.status} · ${urlList.length}개 URL 전송`);
} catch (err) {
  console.error('IndexNow 전송 실패(발행은 계속):', err.message);
}
