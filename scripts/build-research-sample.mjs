#!/usr/bin/env node
// 누적된 연구 시계열에서 샘플 분석 원고를 만든다. 발행용이 아니라 파이프라인 검증용이며,
// 수치는 전부 steam-history.json에서 계산하고 원인을 단정하지 않는다.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { analysisFacts, summarizeHistory } from '../src/utils/research-core.mjs';

const root = process.cwd();
const history = JSON.parse(await readFile(path.join(root, 'src/data/research/steam-history.json'), 'utf8'));
const summary = summarizeHistory(history);
const fmt = (iso) => new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Seoul' }).format(new Date(iso));
const rows = summary.games.map((g) => `| ${g.title} | ${g.latest.ccu?.toLocaleString('ko-KR') ?? '결측'} | ${g.latest.positivePercent ?? '결측'}${g.latest.positivePercent != null ? '%' : ''} | ${g.latest.recentPositivePercent ?? '결측'}${g.latest.recentPositivePercent != null ? '%' : ''} | ${g.ccuChangePercent == null ? '판단 불가' : `${g.ccuChangePercent}%`} |`).join('\n');
const facts = analysisFacts(summary).map((f) => `- ${f}`).join('\n');
const limits = history.limitations.map((l) => `- ${l}`).join('\n');

const md = `# 샘플 분석: 스팀 동접과 긍정률 괴리 (미발행 검증용)

수집 기간: ${summary.period ? `${fmt(summary.period.from)} ~ ${fmt(summary.period.to)}` : '없음'} (스냅샷 ${summary.snapshotCount}회)
출처: ${history.source}
방법론: ${history.methodology}

| 게임 | 동시 접속자(명) | 전체 긍정률 | 최근 30일 표본 긍정률 | 기간 동접 변화 |
|---|---:|---:|---:|---:|
${rows}

## 데이터에서 확인되는 사실

${facts}

## 해석의 한계

${limits}
- 이 원고는 파이프라인 검증용 샘플이며, 발행 전에는 변화 원인을 별도 출처로 확인해야 한다.
`;
const out = path.join(root, 'docs/research/SAMPLE_STEAM_ANALYSIS.md');
await writeFile(out, md);
console.log(`샘플 분석 생성: ${path.relative(root, out)} (스냅샷 ${summary.snapshotCount}회, 게임 ${summary.games.length}개)`);
