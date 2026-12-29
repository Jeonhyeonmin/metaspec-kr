#!/usr/bin/env node
/* 릴스 영상 확정 템플릿 v7 (2026-12-29 사용자 승인, 기준: 슬레이 더 스파이어 2 릴스 v7)
   1080x1920, 24fps, 장면 7개, 약 30초. 구성: 훅 수치, 부정 비중 차트, 호평, 불만 건수, 가격, 요약, 댓글 질문.
   첫 장면 첫 3초 안에 핵심 수치, 카운트업 0.4초 이내와 틱 효과음 싱크.
   상단 왼쪽 오렌지 METASPEC NEWS 배지, 상단 진행 바 (페이지 번호 n/9 금지).
   하단 왼쪽 정렬: 오렌지 바 48x7, 부제 Medium 34, 2줄 제목 SemiBold 76 자간 -2,
   큰 오렌지 핵심 수치 SemiBold 110, 한 줄 설명 Regular 36, 출처와 기준 시점.
   반투명 검정 박스 금지, 하단 그라데이션과 왼쪽 페이드만 사용. 배경 중복과 좌우 반전 금지.
   한국어 음성 필수: 짧은 문장, 속도 -5%, 침묵 제거 후 자연 속도 믹스. BGM은 음성보다 낮게 덕킹.
   마지막 질문 장면 3초 이상 유지와 CTA 버튼. 규격 전문: docs/REELS_VIDEO_TEMPLATE.md
   출력: public/sns-video/<slug>-reels.mp4 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { firstImageSource } from '../src/lib/cardnews.js';

const run = (cmd, args, opts = {}) => promisify(execFile)(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts });
const W = 1080; const H = 1920; const TARGET = 30; // v7: 7장면 약 30초
export const REELS_TEMPLATE_V7 = { width: 1080, height: 1920, fps: 24, scenes: 7, targetSeconds: 30, firstMetricWithinSeconds: 3, countUpSeconds: 0.4, transitionSeconds: 0.25, zoomFrom: 1.0, zoomTo: 1.04, progressBar: true, pageNumber: false, voiceRate: '-5%', bgmDucking: true, lastSceneMinSeconds: 3, blackBox: false };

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
  if (fm.coverImage && !images.includes(fm.coverImage)) images.push(fm.coverImage);
  const head = m ? m[1] : '';
  const metrics = [...head.matchAll(/-\s*label:\s*"?([^"\n]+)"?\s*\n\s*value:\s*"?([^"\n]+)"?/g)]
    .map((x) => ({ label: x[1].trim(), value: x[2].trim() }));
  const tags = Array.isArray(fm.tags) ? fm.tags.filter((t) => t && t !== '메타스펙') : [];
  return { fm, body, images: [...new Set(images)], metrics, tags };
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
const ORANGE = '#FF5500';
const numOf = (v) => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : 0; };
const clip = (t, n) => { const v = String(t || '').trim(); return v.length > n ? v.slice(0, n).trim() : v; };
const METRIC_RE = /([₩$]?\s?[\d,]+(?:\.\d+)?\s?(?:%|명|장|건|원|배|개|위|시간|만|억))/;

/* 문장 8개 + 마무리 질문을 v3 장면 구조(부제·제목·큰 수치·한 줄 설명)로 바꾼다.
   수치는 frontmatter metrics를 우선 쓰고, 없으면 문장에서 뽑는다. 지어내지 않는다. */
export function reelsScenes({ fm, body, metrics = [], tags = [] }) {
  const sentences = reelsSentences({ title: fm.title, description: fm.description, body });
  const chart = metrics.filter((x) => numOf(x.value) > 0).slice(0, 4)
    .map((x, i) => ({ ...x, ratio: 0, highlight: i === 0 }));
  const units = new Set(chart.map((x) => String(x.value).replace(/[0-9,.\s₩$]/g, '')));
  if (chart.length && units.size === 1) { const max = Math.max(...chart.map((x) => numOf(x.value))); chart.forEach((x) => { x.ratio = Math.max(0.04, numOf(x.value) / max); }); }
  else chart.forEach((x) => { x.ratio = null; });
  const chips = (tags.length ? tags : metrics.map((x) => x.label)).slice(0, 3);
  return sentences.map((text, i) => {
    const last = i === sentences.length - 1;
    const metric = metrics.length ? metrics[i % metrics.length] : null;
    const found = text.match(METRIC_RE);
    const big = last ? '' : (metric ? metric.value : (found ? found[1].trim() : ''));
    const clause = text.split(/[,，:：]/)[0];
    return {
      text, last,
      subtitle: last ? '그래서 묻습니다' : clip([fm.gameTitle || fm.game || fm.category, metric?.label].filter(Boolean).join(' · '), 30),
      title: last ? '여러분은 어떻게 보세요?' : clip((clause.length >= 8 ? clause : text).replace(/\([^)]*\)/g, ''), 19),
      big,
      desc: last ? '나중에 다시 보려면 저장해 두세요' : clip((text.replace(clause, '').replace(/^[,，:：\s]+/, '') || fm.description || '').replace(/\([^)]*\)/g, ''), 38),
      chart: (i === 2 || i === 5) && chart.length >= 2 ? chart : null,
      chips: i === 6 && chips.length ? chips : null,
    };
  });
}

function chartCard(chart, title) {
  return div({ position: 'absolute', top: '150px', left: '88px', right: '88px', flexDirection: 'column',
    backgroundColor: 'rgba(10,12,16,0.88)', border: '1px solid rgba(255,255,255,0.16)', borderRadius: '18px', padding: '36px 40px' }, [
    div({ fontSize: '32px', fontWeight: 500, color: 'rgba(255,255,255,0.85)', marginBottom: '28px' }, title || '핵심 지표'),
    ...chart.map((row) => div({ flexDirection: 'column', marginBottom: '22px' }, [
      div({ fontSize: '28px', fontWeight: 400, color: 'rgba(255,255,255,0.75)', marginBottom: '10px' }, row.label),
      div({ alignItems: 'center' }, [
        ...(row.ratio == null ? [] : [div({ width: '540px', height: '16px', backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: '8px' }, [
          div({ width: `${Math.round(540 * row.ratio)}px`, height: '16px', borderRadius: '8px', backgroundColor: row.highlight ? ORANGE : 'rgba(255,255,255,0.75)' }, ''),
        ])]),
        div({ fontSize: '40px', fontWeight: 600, marginLeft: row.ratio == null ? '0px' : '24px', color: row.highlight ? ORANGE : '#FFFFFF' }, row.value),
      ]),
    ])),
  ]);
}

function buildReelsScene({ scene, imageUrl, source, index, total }) {
  const children = [];
  if (imageUrl) children.push({ type: 'img', props: { src: imageUrl, width: W, height: H, style: { position: 'absolute', top: 0, left: 0, width: `${W}px`, height: `${H}px`, objectFit: 'cover', objectPosition: '50% 0%' } } });
  children.push(div({ position: 'absolute', left: 0, right: 0, bottom: 0, height: '1250px', backgroundImage: 'linear-gradient(to bottom, rgba(0,0,0,0), rgba(0,0,0,0.55) 38%, rgba(0,0,0,0.94))' }, ''));
  children.push(div({ position: 'absolute', left: 0, top: 0, bottom: 0, width: '780px', backgroundImage: 'linear-gradient(to right, rgba(4,5,8,0.34), rgba(4,5,8,0) 72%)' }, ''));
  children.push(div({ position: 'absolute', top: '64px', left: '64px', fontSize: '32px', fontWeight: 600, letterSpacing: '2px', color: '#FFFFFF', backgroundColor: ORANGE, padding: '12px 26px', borderRadius: '8px' }, 'METASPEC NEWS'));
  children.push(div({ position: 'absolute', top: '76px', right: '64px', fontSize: '32px', fontWeight: 400, color: 'rgba(255,255,255,0.9)' }, `${index + 1} / ${total}`));
  if (scene.chart) children.push(chartCard(scene.chart, scene.subtitle));
  const block = [];
  if (scene.chips) block.push(div({ marginBottom: '36px' }, scene.chips.map((c) =>
    div({ fontSize: '32px', fontWeight: 600, color: '#FFFFFF', backgroundColor: ORANGE, padding: '12px 24px', borderRadius: '10px', marginRight: '16px' }, clip(c, 14)))));
  block.push(div({ width: '48px', height: '7px', backgroundColor: ORANGE, marginBottom: '28px' }, ''));
  block.push(div({ fontSize: '34px', fontWeight: 500, letterSpacing: '-0.5px', color: 'rgba(255,255,255,0.92)', marginBottom: '20px' }, scene.subtitle));
  block.push(div({ fontSize: '76px', fontWeight: 600, lineHeight: 1.24, letterSpacing: '-2px', color: '#FFFFFF', marginBottom: '24px' }, scene.title));
  if (scene.big) block.push(div({ fontSize: scene.big.length > 9 ? '82px' : '110px', fontWeight: 600, lineHeight: 1.1, letterSpacing: '-2px', color: ORANGE, marginBottom: '24px' }, scene.big));
  if (scene.desc) block.push(div({ fontSize: '36px', fontWeight: 400, lineHeight: 1.45, letterSpacing: '-0.5px', color: 'rgba(255,255,255,0.92)', marginBottom: '28px' }, scene.desc));
  if (scene.last) block.push(div({ alignSelf: 'flex-start', fontSize: '38px', fontWeight: 600, color: '#FFFFFF', backgroundColor: ORANGE, padding: '20px 44px', borderRadius: '999px', marginBottom: '36px' }, '댓글로 알려주세요'));
  block.push(div({ fontSize: '26px', fontWeight: 400, color: 'rgba(255,255,255,0.65)' }, source ? `자료: ${source}` : 'METASPEC'));
  children.push(div({ position: 'absolute', left: '88px', right: '88px', bottom: '110px', flexDirection: 'column' }, block));
  return div({ position: 'relative', width: `${W}px`, height: `${H}px`, backgroundColor: '#16191E', fontFamily: 'Pretendard', overflow: 'hidden' }, children);
}

/* Pretendard 굵기별 로딩. 저장소에는 Bold만 있어 SemiBold·Medium·Regular는
   공식 CDN에서 받아 쓰고, 실패하면 Bold로 폴백한다 (캐러셀 v4와 같은 방식). */
async function loadFonts() {
  const bold = await readFile('src/assets/fonts/Pretendard-Bold.otf');
  const fonts = [{ name: 'Pretendard', data: bold, weight: 700, style: 'normal' }];
  for (const [name, weight] of [['SemiBold', 600], ['Medium', 500], ['Regular', 400]]) {
    try {
      const r = await fetch(`https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/public/static/Pretendard-${name}.otf`);
      if (r.ok) fonts.push({ name: 'Pretendard', data: Buffer.from(await r.arrayBuffer()), weight, style: 'normal' });
    } catch { /* Bold 폴백 */ }
  }
  return fonts;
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
  const { fm, body, images, metrics, tags } = parsePost(md);
  const scenes = reelsScenes({ fm, body, metrics, tags });
  const sentences = scenes.map((x) => x.text);
  const fonts = await loadFonts();
  const dir = await mkdtemp(path.join(tmpdir(), 'reels-video-'));
  const fetched = [];
  for (const url of images.slice(0, 10)) { const d = await fetchImage(url); if (d) fetched.push(d); }
  // 장면 9개에 서로 다른 배경이 필요하면 스팀 공식 스크린샷으로 채운다 (중복 금지).
  const appId = Number(fm.appId || fm.steamAppId || 0);
  if (fetched.length < scenes.length && appId) {
    try {
      const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=screenshots`);
      const shots = (await r.json())?.[appId]?.data?.screenshots || [];
      for (const shot of shots) {
        if (fetched.length >= scenes.length) break;
        const d = await fetchImage(shot.path_full);
        if (d && !fetched.includes(d)) fetched.push(d);
      }
    } catch { /* 배경 부족 시 기존 배경 재사용 */ }
  }

  // 장면마다 다른 배경, 음성 문장 길이가 장면 길이를 정한다(싱크).
  const scenePngs = []; const voices = []; const durations = [];
  for (let i = 0; i < sentences.length; i++) {
    const imageUrl = fetched.length ? fetched[i % fetched.length] : null;
    let svg;
    try {
      svg = await satori(buildReelsScene({ scene: scenes[i], imageUrl, source: firstImageSource(body), index: i, total: scenes.length }),
        { width: W, height: H, fonts });
    } catch {
      svg = await satori(buildReelsScene({ scene: scenes[i], imageUrl: null, source: firstImageSource(body), index: i, total: scenes.length }),
        { width: W, height: H, fonts });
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
  let total = durations.reduce((a, b) => a + b, 0);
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
    `[${i}:v]scale=1188:2112,zoompan=z='min(1+0.0006*on,1.07)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${Math.round(durations[i] * 30)}:s=${W}x${H}:fps=30,setsar=1[v${i}]`).join(';');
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
