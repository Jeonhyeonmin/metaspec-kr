import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 큰 비교 위젯은 HTML 막대가 아니라 그래프 이미지로 그린다.
for (const name of ['CriticVsUserGap', 'ReviewSentimentSplit', 'CompletionDropoffCurve', 'RegionalConsensusDrift', 'PatchImpactTimeline']) {
  const src = read(`src/components/${name}.astro`);
  assert.match(src, /ChartFigure/, `${name}은 ChartFigure를 써야 한다`);
}
for (const name of ['CriticVsUserGap', 'CompletionDropoffCurve', 'RegionalConsensusDrift', 'PatchImpactTimeline']) {
  assert.doesNotMatch(read(`src/components/${name}.astro`), /width:\$\{/, `${name}에 HTML 막대가 남으면 안 된다`);
}
// 플레이 시간별 평가는 항목 1개(작은 지수)일 때만 원래 막대를 유지한다.
assert.match(read('src/components/ReviewSentimentSplit.astro'), /items\.length >= 2/);

// 너무 작은 단일 게이지·미터·투표 막대는 원래대로 둔다.
for (const name of ['PricePositionGauge', 'RumorScorecard', 'Engage', 'Reactions', 'ClashResultBox']) {
  assert.doesNotMatch(read(`src/components/${name}.astro`), /ChartFigure/, `${name}은 작은 지수라 원래대로 둔다`);
}

// 공용 유틸: 항목 2개 미만이면 이미지로 만들지 않는다.
const util = read('src/utils/chartImage.ts');
assert.match(util, /items\.length < 2\) return ''/);
assert.match(util, /\/api\/chart\?d=/);

// 그래프 이미지는 모바일에서 잘리지 않게 원본 비율로 보인다.
assert.match(read('src/components/ChartFigure.astro'), /data-chart-image/);
assert.match(read('src/components/ChartFigure.astro'), /object-fit:contain/);
assert.match(read('src/styles/global.css'), /img\[data-chart-image\]/);

// 본문 FPS 차트는 해상도마다 그래프 이미지를 만든다.
const config = read('astro.config.mjs');
assert.match(config, /Object\.entries\(d\.resolutions\)/);
assert.match(config, /data-chart-image/);

console.log('test_all_chart_images ok');
