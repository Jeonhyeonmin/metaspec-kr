#!/usr/bin/env node
/* 기사 발행 시 X에 올릴 모션 영상을 만든다.
   장면 4장(카드뉴스 구도, 배경은 본문 이미지로 장마다 다르게) +
   직접 합성한 BGM·숫자 틱 효과음 + 한국어 음성(edge-tts, 실패 시
   BGM·효과음만으로 진행하고 경고 로그를 남긴다).
   사용: node scripts/generate_x_video.mjs <slug> [--out <path>] */
/* SNS 발행 중단 (2026-12-30 사용자 지시). 워크플로가 실행돼도 영상은 만들지 않는다. */
if (process.env.INSTAGRAM_PUBLISHING_ENABLED === 'false') { console.log('instagram_publishing_stopped: 인스타그램 영상 제작 중단'); process.exit(0); } // 2027-01-03 인스타그램 재개, X 게시는 중단 유지

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
let satori; let Resvg;
try {
  satori = (await import('satori')).default;
  Resvg = (await import('@resvg/resvg-js')).Resvg;
} catch (e) {
  const fs = await import('node:fs/promises');
  await fs.mkdir('public/sns-video', { recursive: true }).catch(() => {});
  await fs.writeFile('public/sns-video/x-video-error.txt', 'import_failed: ' + String(e?.stack || e).replace(/\s+/g, ' ').slice(0, 900) + '\n').catch(() => {});
  console.error('::error title=x_video_import_failed::' + String(e?.message || e));
  process.exit(0);
}
import { buildScene, buildScenes, narrationText } from '../src/lib/x-video.js';
import { firstImageSource } from '../src/lib/cardnews.js';

const run = (cmd, args, opts = {}) => promisify(execFile)(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
const slug = process.argv[2];
if (!slug) { console.error('usage: generate_x_video.mjs <slug> [--out path]'); process.exit(2); }
const outArg = process.argv.indexOf('--out');
const outPath = outArg > 0 ? process.argv[outArg + 1] : path.join('public/sns-video', `${slug}.mp4`);
const SCENE_SEC = 3.5;
const TOTAL = SCENE_SEC * 4;

function parsePost(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const fm = {}; const body = m ? m[2] : md;
  for (const line of (m ? m[1] : '').split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    try { v = JSON.parse(v); } catch { v = v.replace(/^"|"$/g, ''); }
    fm[kv[1]] = v;
  }
  const images = [...new Set([...body.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?/g)].map((x) => x[1]))];
  if (fm.coverImage) images.unshift(fm.coverImage);
  if (fm.appId) images.push(`https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${fm.appId}/header.jpg`);
  return { fm, body, images: [...new Set(images)] };
}

async function fetchImage(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 MetaSpecXVideo' } });
    const buf = Buffer.from(await r.arrayBuffer());
    // CDN이 환경마다 webp/avif를 줄 수 있는데 satori는 png/jpeg만 안정적으로 읽는다.
    // 매직 바이트로 판정해 그 외 형식은 건너뛴다(CI 영상 생성 실패 방지).
    const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
    const isJpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8;
    if (!r.ok || buf.length >= 8_000_000 || (!isPng && !isJpeg)) return null;
    return `data:image/${isPng ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

/* BGM(Am–F–C–E 패드+베이스 펄스)과 숫자 촤르륵 틱·전환 우쉬를
   직접 합성한 WAV. 외부 음원을 쓰지 않아 저작권 문제가 없다. */
function synthBgmWav(seconds) {
  const sr = 44100; const n = Math.floor(sr * seconds);
  const pcm = new Int16Array(n * 2);
  const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [130.81, 196, 261.63], [164.81, 207.65, 246.94]];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const chord = chords[Math.min(3, Math.floor(t / SCENE_SEC))];
    let v = 0;
    for (const f of chord) v += 0.055 * Math.sin(2 * Math.PI * f * t) + 0.02 * Math.sin(2 * Math.PI * f * 2 * t);
    const pulse = Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 8;
    v += 0.09 * pulse * Math.sin(2 * Math.PI * (chord[0] / 2) * t);
    // 숫자 틱 롤: 장면 시작 0.4~1.6초, 음이 오르내리는 빠른 틱
    const lt = t % SCENE_SEC;
    if (lt > 0.4 && lt < 1.7) {
      const step = Math.floor((lt - 0.4) / 0.045);
      const f = 900 + (step % 12) * 90;
      const env = Math.max(0, 1 - ((lt - 0.4) % 0.045) / 0.02);
      v += 0.05 * env * Math.sin(2 * Math.PI * f * t);
    }
    // 전환 우쉬 + 낮은 쿵
    if (lt < 0.35 && t > 0.1) v += 0.05 * (1 - lt / 0.35) * Math.sin(2 * Math.PI * 70 * t);
    const fade = Math.min(1, t / 0.4, (seconds - t) / 0.6);
    const s = Math.max(-1, Math.min(1, v * fade));
    pcm[i * 2] = s * 32767; pcm[i * 2 + 1] = s * 32767;
  }
  const buf = Buffer.alloc(44 + pcm.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + pcm.length * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(pcm.length * 2, 40);
  pcm.forEach((v, i) => buf.writeInt16LE(v, 44 + i * 2));
  return buf;
}

async function makeVoice(text, dir) {
  const out = path.join(dir, 'voice.mp3');
  const cmds = [
    ['edge-tts', ['--voice', 'ko-KR-InJoonNeural', '--rate=+8%', '--text', text, '--write-media', out]],
    ['python3', ['-m', 'edge_tts', '--voice', 'ko-KR-InJoonNeural', '--rate=+8%', '--text', text, '--write-media', out]],
  ];
  for (const [cmd, args] of cmds) {
    try {
      await run(cmd, args, { timeout: 60_000 });
      const buf = await readFile(out).catch(() => null);
      if (buf && buf.length > 2000) return out;
    } catch { /* 다음 방법 */ }
  }
  console.warn('WARN voice_tts_failed: 음성 없이 BGM·효과음만으로 만듭니다');
  return null;
}


/* CI 러너 이미지에 ffmpeg가 없을 수 있다. 없으면 apt로 설치한다. */
async function ensureFfmpeg() {
  try { await run('ffmpeg', ['-version']); return; } catch {}
  console.warn('WARN ffmpeg_missing: apt로 설치합니다');
  await run('sudo', ['apt-get', 'update', '-qq'], { timeout: 300_000 });
  await run('sudo', ['apt-get', 'install', '-y', '-qq', 'ffmpeg'], { timeout: 600_000 });
}

process.on('unhandledRejection', async (e)=>{
  const msg = String(e?.stack||e).replace(/\s+/g,' ').slice(0,900);
  console.error('::error title=x_video_failed::' + msg);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, 'x_video_failed: ' + msg + '\n').catch(()=>{});
  }
  // 진단 파일을 커밋해 CI 로그 없이도 실패 원인을 읽을 수 있게 한다.
  try {
    const fs = await import('node:fs/promises');
    await fs.mkdir('public/sns-video', { recursive: true });
    await fs.writeFile('public/sns-video/x-video-error.txt', msg + '\n');
  } catch {}
  process.exit(0);
});
process.on('uncaughtException', async (e)=>{
  const msg = 'uncaught: ' + String(e?.stack||e).replace(/\s+/g,' ').slice(0,900);
  console.error('::error title=x_video_uncaught::' + msg);
  try {
    const fs = await import('node:fs/promises');
    await fs.mkdir('public/sns-video', { recursive: true });
    await fs.writeFile('public/sns-video/x-video-error.txt', msg + '\n');
  } catch {}
  process.exit(0);
});
console.log('x_video_start slug=' + slug);
const md = await readFile(path.join('src/content/posts', `${slug}.md`), 'utf8');
const { fm, body, images } = parsePost(md);
const scenes = buildScenes({
  title: fm.title, summary: fm.description,
  metrics: Array.isArray(fm.metrics) ? fm.metrics : [], gameTitle: fm.gameTitle || fm.game || '',
});
const font = await readFile('src/assets/fonts/Pretendard-Bold.otf');
const dir = await mkdtemp(path.join(tmpdir(), 'x-video-'));
console.log('x_video_images ' + images.length);
const fetched = [];
for (const url of images.slice(0, 8)) { const d = await fetchImage(url); if (d) fetched.push(d); }
const scenePngs = [];
for (let i = 0; i < scenes.length; i++) {
  // 배경은 장마다 다른 이미지를 우선하고, 모자라면 순환하되 크롭 위치를 바꾼다
  const imageUrl = fetched.length ? fetched[i % fetched.length] : null;
  let svg;
  try {
    svg = await satori(buildScene({
      scene: scenes[i], imageUrl, source: firstImageSource(body), index: i, total: scenes.length,
    }), { width: 1080, height: 1350, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] });
  } catch (err) {
    console.warn(`WARN scene_${i}_image_failed: ${err?.message || err} 배경 없이 만듭니다`);
    svg = await satori(buildScene({
      scene: scenes[i], imageUrl: null, source: firstImageSource(body), index: i, total: scenes.length,
    }), { width: 1080, height: 1350, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] });
  }
  const png = path.join(dir, `scene-${i}.png`);
  await writeFile(png, new Resvg(svg, { fitTo: { mode: 'width', value: 1080 } }).render().asPng());
  scenePngs.push(png);
}
console.log('x_video_scenes_ok backgrounds=' + fetched.length);
const bgmPath = path.join(dir, 'bgm.wav');
await writeFile(bgmPath, synthBgmWav(TOTAL));
console.log('x_video_bgm_ok');
const voicePath = await makeVoice(narrationText({ title: fm.title, summary: fm.description }), dir);

await mkdir(path.dirname(outPath), { recursive: true });
const inputs = [];
scenePngs.forEach((p) => inputs.push('-i', p)); // zoompan d가 장면 길이를 만든다
inputs.push('-i', bgmPath);
if (voicePath) inputs.push('-i', voicePath);
const zoom = scenePngs.map((_, i) =>
  `[${i}:v]scale=1188:1485,zoompan=z='min(1+0.0009*on,1.09)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${SCENE_SEC * 30}:s=1080x1350:fps=30,setsar=1[v${i}]`).join(';');
const concat = `${scenePngs.map((_, i) => `[v${i}]`).join('')}concat=n=4:v=1:a=0[vout]`;
const audio = voicePath
  ? `[4:a]volume=0.55[bgm];[5:a]adelay=300|300,apad,atrim=0:${TOTAL},volume=1.25[voice];[bgm][voice]amix=inputs=2:duration=first:dropout_transition=0,loudnorm=I=-16:TP=-1.5[aout]`
  : `[4:a]loudnorm=I=-16:TP=-1.5[aout]`;
await ensureFfmpeg();
try {
  await run('ffmpeg', ['-nostats', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', `${zoom};${concat};${audio}`,
    '-map', '[vout]', '-map', '[aout]', '-t', String(TOTAL),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '23', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath], { timeout: 300_000 });
} catch (err) {
  // CI ffmpeg·음성 조합에서 실패하면 단순 필터+BGM만으로 다시 만든다.
  console.warn(`WARN ffmpeg_failed: ${err?.stderr || err?.message || err} 단순 필터로 재시도합니다`);
  const simple = scenePngs.map((_, i) => `[${i}:v]scale=1080:1350,setsar=1,fps=30,trim=duration=${SCENE_SEC},setpts=PTS-STARTPTS[v${i}]`).join(';');
  await run('ffmpeg', ['-nostats', '-loglevel', 'error', '-y', ...scenePngs.flatMap((p) => ['-loop', '1', '-t', String(SCENE_SEC), '-i', p]), '-i', bgmPath,
    '-filter_complex', `${simple};${concat};[4:a]loudnorm=I=-16:TP=-1.5[aout]`,
    '-map', '[vout]', '-map', '[aout]', '-t', String(TOTAL),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '23', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath], { timeout: 300_000 });
}
console.log(`x_video_ok ${outPath} voice=${voicePath ? 'yes' : 'no'} backgrounds=${fetched.length}`);
// 릴스 전용 영상도 같은 실행에서 만든다. 워크플로가 public/sns-video/를
// 커밋하므로 별도 워크플로 수정 없이 함께 배포된다. 실패해도 X 영상은 남긴다.
try {
  const { generateReelsVideo } = await import('./generate_reels_video.mjs');
  await generateReelsVideo(slug);
} catch (err) {
  console.error('::error::reels_video_failed ' + String(err?.stack || err).slice(0, 900));
  console.error('reels will retry on next publish');
}
