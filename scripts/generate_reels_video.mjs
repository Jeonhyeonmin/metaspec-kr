#!/usr/bin/env node
/* 기사마다 약 50초 9:16 릴스 전용 영상을 따로 만든다.
   캐러셀 마지막 영상 재탕이 아니라, 본문 문장을 장면으로 나눠
   음성 문장 시작에 장면 전환·자막을 맞추고 배경 줌 애니메이션과
   BGM·효과음을 넣는다. 출력: public/sns-video/<slug>-reels.mp4
   (x-video 워크플로가 public/sns-video/를 커밋하므로 같은 폴더를 쓴다) */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { firstImageSource } from '../src/lib/cardnews.js';

const run = (cmd, args, opts = {}) => promisify(execFile)(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
const W = 1080; const H = 1920; const TARGET = 50;

export function reelsSentences({ title, description, body }) {
  const clean = (s) => String(s || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>|-]/g, ' ').replace(/\s+/g, ' ').trim();
  const pool = [];
  const push = (s) => { const v = clean(s); if (v.length >= 12 && !pool.includes(v)) pool.push(v.slice(0, 140)); };
  push(title);
  for (const s of clean(description).split(/(?<=[.。!?])\s+/)) push(s);
  for (const para of String(body || '').split(/\n{2,}/)) {
    for (const s of clean(para).split(/(?<=[.。!?])\s+/)) push(s);
    if (pool.length >= 14) break;
  }
  const scenes = pool.slice(0, 8);
  scenes.push('여러분은 어떻게 보세요? 댓글로 알려 주세요. 나중에 다시 보려면 저장해 두세요.');
  return scenes;
}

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
  return { fm, body, images: [...new Set(images)] };
}

async function fetchImage(url) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 MetaSpecReels' } });
    const buf = Buffer.from(await r.arrayBuffer());
    const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
    const isJpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8;
    if (!r.ok || buf.length >= 8_000_000 || (!isPng && !isJpeg)) return null;
    return `data:image/${isPng ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

const div = (style, children) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children } });
function buildReelsScene({ text, imageUrl, source, index, total, hook }) {
  const children = [];
  if (imageUrl) children.push({ type: 'img', props: { src: imageUrl, width: W, height: H, style: { position: 'absolute', top: 0, left: 0, width: `${W}px`, height: `${H}px`, objectFit: 'cover' } } });
  children.push(div({ position: 'absolute', left: 0, right: 0, bottom: 0, height: '1150px', backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.55) 40%, rgba(0,0,0,0.92))' }, ''));
  children.push(div({ position: 'absolute', top: '64px', left: '64px', fontSize: '34px', letterSpacing: '2px', color: '#FFFFFF', backgroundColor: '#FF5500', padding: '12px 26px', borderRadius: '10px' }, hook ? 'METASPEC NEWS' : `핵심 ${index}/${total - 1}`));
  children.push(div({ position: 'absolute', left: '64px', right: '64px', bottom: '120px', flexDirection: 'column' }, [
    div({ fontSize: hook ? '88px' : '72px', lineHeight: 1.22, letterSpacing: '-1.5px', color: '#FFFFFF', marginBottom: '48px' }, text),
    div({ height: '1px', backgroundColor: 'rgba(255,255,255,0.35)', marginBottom: '30px' }, ''),
    div({ justifyContent: 'space-between', alignItems: 'center' }, [
      div({ fontSize: '36px', letterSpacing: '1px', color: '#FFFFFF' }, 'METASPEC'),
      div({ fontSize: '30px', color: 'rgba(255,255,255,0.75)' }, source ? `이미지 출처: ${source}` : ''),
    ]),
  ]));
  return div({ position: 'relative', width: `${W}px`, height: `${H}px`, backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden' }, children);
}

function synthBgmWav(seconds) {
  const sr = 44100; const n = Math.floor(sr * seconds);
  const pcm = new Int16Array(n * 2);
  const chords = [[220, 261.63, 329.63], [174.61, 220, 261.63], [130.81, 196, 261.63], [164.81, 207.65, 246.94]];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const chord = chords[Math.floor(t / 6.25) % 4];
    let v = 0;
    for (const f of chord) v += 0.045 * Math.sin(2 * Math.PI * f * t);
    const pulse = Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 8;
    v += 0.07 * pulse * Math.sin(2 * Math.PI * (chord[0] / 2) * t);
    const fade = Math.min(1, t / 0.4, (seconds - t) / 0.8);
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

async function makeVoice(text, out) {
  for (const [cmd, args] of [
    ['edge-tts', ['--voice', 'ko-KR-InJoonNeural', '--rate=+8%', '--text', text, '--write-media', out]],
    ['python3', ['-m', 'edge_tts', '--voice', 'ko-KR-InJoonNeural', '--rate=+8%', '--text', text, '--write-media', out]],
  ]) {
    try {
      await run(cmd, args, { timeout: 60_000 });
      const buf = await readFile(out).catch(() => null);
      if (buf && buf.length > 1500) return true;
    } catch { /* 다음 방법 */ }
  }
  return false;
}

async function probeDuration(file) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    const d = parseFloat(stdout);
    return Number.isFinite(d) && d > 0.5 ? d : null;
  } catch { return null; }
}


/* CI 러너 이미지에 ffmpeg가 없을 수 있다. 없으면 apt로 설치한다. */
async function ensureFfmpeg() {
  try { await run('ffmpeg', ['-version']); return; } catch {}
  console.warn('WARN ffmpeg_missing: apt로 설치합니다');
  await run('sudo', ['apt-get', 'update', '-qq'], { timeout: 300_000 });
  await run('sudo', ['apt-get', 'install', '-y', '-qq', 'ffmpeg'], { timeout: 600_000 });
}

export async function generateReelsVideo(slug, outPath = path.join('public/sns-video', `${slug}-reels.mp4`)) {
  const md = await readFile(path.join('src/content/posts', `${slug}.md`), 'utf8');
  const { fm, body, images } = parsePost(md);
  const sentences = reelsSentences({ title: fm.title, description: fm.description, body });
  const font = await readFile('src/assets/fonts/Pretendard-Bold.otf');
  const dir = await mkdtemp(path.join(tmpdir(), 'reels-video-'));
  const fetched = [];
  for (const url of images.slice(0, 10)) { const d = await fetchImage(url); if (d) fetched.push(d); }

  // 장면마다 다른 배경, 음성 문장 길이가 장면 길이를 정한다(싱크).
  const scenePngs = []; const voices = []; const durations = [];
  for (let i = 0; i < sentences.length; i++) {
    const imageUrl = fetched.length ? fetched[i % fetched.length] : null;
    let svg;
    try {
      svg = await satori(buildReelsScene({ text: sentences[i], imageUrl, source: firstImageSource(body), index: i, total: sentences.length, hook: i === 0 }),
        { width: W, height: H, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] });
    } catch {
      svg = await satori(buildReelsScene({ text: sentences[i], imageUrl: null, source: firstImageSource(body), index: i, total: sentences.length, hook: i === 0 }),
        { width: W, height: H, fonts: [{ name: 'Pretendard', data: font, weight: 700, style: 'normal' }] });
    }
    const png = path.join(dir, `scene-${i}.png`);
    await writeFile(png, new Resvg(svg, { fitTo: { mode: 'width', value: W } }).render().asPng());
    scenePngs.push(png);
    const voice = path.join(dir, `voice-${i}.mp3`);
    const ok = await makeVoice(sentences[i], voice);
    voices.push(ok ? voice : null);
    durations.push(ok ? (await probeDuration(voice)) || 5 : 5);
  }
  // 전체 약 50초로 맞춘다. 음성이 짧으면 장면을 늘리고, 길면 그대로 둔다(최대 58초).
  let total = durations.reduce((a, b) => a + b, 0) + 0.4 * sentences.length;
  if (total < TARGET) {
    const extra = (TARGET - total) / sentences.length;
    for (let i = 0; i < durations.length; i++) durations[i] += extra;
    total = TARGET;
  }
  const bgmPath = path.join(dir, 'bgm.wav');
  await writeFile(bgmPath, synthBgmWav(total));

  const inputs = [];
  scenePngs.forEach((p) => inputs.push('-i', p));
  inputs.push('-i', bgmPath);
  const voiceInputs = voices.map((v, i) => ({ v, i })).filter((x) => x.v);
  voiceInputs.forEach(({ v }) => inputs.push('-i', v));
  const bgmIndex = scenePngs.length;
  const zoom = scenePngs.map((_, i) =>
    `[${i}:v]scale=1188:2112,zoompan=z='min(1+0.0011*on,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(durations[i] * 30)}:s=${W}x${H}:fps=30,setsar=1[v${i}]`).join(';');
  const concat = `${scenePngs.map((_, i) => `[v${i}]`).join('')}concat=n=${scenePngs.length}:v=1:a=0[vout]`;
  let starts = []; let acc = 0;
  for (const d of durations) { starts.push(acc); acc += d; }
  let audio;
  if (voiceInputs.length) {
    const parts = voiceInputs.map(({ i }, k) =>
      `[${bgmIndex + 1 + k}:a]adelay=${Math.round(starts[i] * 1000)}|${Math.round(starts[i] * 1000)},volume=1.25[vc${k}]`);
    audio = `[${bgmIndex}:a]volume=0.4[bgm];${parts.join(';')};[bgm]${voiceInputs.map((_, k) => `[vc${k}]`).join('')}amix=inputs=${voiceInputs.length + 1}:duration=first:dropout_transition=0,loudnorm=I=-16:TP=-1.5[aout]`;
  } else {
    console.warn('WARN reels_voice_failed: 음성 없이 BGM만으로 만듭니다');
    audio = `[${bgmIndex}:a]loudnorm=I=-16:TP=-1.5[aout]`;
  }
  await mkdir(path.dirname(outPath), { recursive: true });
  await ensureFfmpeg();
  await run('ffmpeg', ['-nostats', '-loglevel', 'error', '-y', ...inputs,
    '-filter_complex', `${zoom};${concat};${audio}`,
    '-map', '[vout]', '-map', '[aout]', '-t', total.toFixed(2),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-crf', '23', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath], { timeout: 600_000 });
  console.log(`reels_video_ok ${outPath} duration=${total.toFixed(1)} scenes=${sentences.length} voices=${voiceInputs.length} backgrounds=${fetched.length}`);
  return outPath;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const slug = process.argv[2];
  if (!slug) { console.error('usage: generate_reels_video.mjs <slug>'); process.exit(2); }
  generateReelsVideo(slug).catch((e) => { console.error('::error::reels_video_failed ' + String(e?.stack || e).slice(0, 900)); process.exit(1); });
}
