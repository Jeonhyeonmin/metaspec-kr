import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { renderChartSvg } from '../functions/api/_chart-svg.js';

const comp = readFileSync(new URL('../src/components/SteamReviewRadar.astro', import.meta.url), 'utf8');

// HTML 막대는 없고 그래프 이미지로 렌더링한다
assert.ok(!comp.includes('data-radar-overall-bar'), 'overall HTML bar removed');
assert.ok(!comp.includes('data-radar-recent-bar'), 'recent HTML bar removed');
assert.ok(!comp.includes('data-radar-under"') && !comp.includes('data-radar-over"'), 'distribution HTML bars removed');
assert.ok(comp.includes('data-radar-chart'), 'chart image present');
assert.ok(comp.includes('/api/chart?d='), 'chart endpoint used');
assert.ok(comp.includes('이미지 출처: 메타스펙 데이터 그래프'), 'caption present');
// 경고 배지와 수치 표기는 유지한다
assert.ok(comp.includes('data-radar-alert') && comp.includes('최근 패치/최적화 이슈 경보'), 'alert kept');
assert.ok(comp.includes('data-radar-overall') && comp.includes('data-radar-recent'), 'numeric labels kept');

// 위젯이 만드는 페이로드가 로고·출처 포함 그래프 SVG로 렌더링된다
const svg = renderChartSvg({
  title: '스팀 리뷰 긍정률', unit: '%', source: '스팀 공개 리뷰 5,427건 기준',
  items: [
    { label: '전체 긍정률', value: 97, display: '97%' },
    { label: '최근 30일 긍정률', value: 75, display: '75%', highlight: true },
    { label: '비추천 2시간 미만', value: 20, display: '20%' },
    { label: '비추천 50시간 이상', value: 20, display: '20%' },
  ],
});
assert.ok(svg && svg.includes('METASPEC') && svg.includes('metaspecdaily.com'), 'logo in chart');
assert.ok(svg.includes('출처: 스팀 공개 리뷰 5,427건 기준'), 'source in chart');
assert.ok(svg.includes('97%') && svg.includes('75%'), 'values in chart');
console.log('test_steam_review_chart ok');
