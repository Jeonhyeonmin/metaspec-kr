import assert from 'node:assert/strict';
import { appendSnapshot, buildSnapshot, summarizeHistory, analysisFacts } from '../src/utils/research-core.mjs';

const ratings = (ccu, positive, recent) => [
  { steamAppID: '730', title: '카운터스트라이크 2', ccu, positivePercent: positive, totalReviews: 1000, recentPositivePercent: recent },
  { steamAppID: '578080', title: '배틀그라운드', ccu: 500000, positivePercent: 0, totalReviews: 0, recentPositivePercent: null },
];

// 결측 정규화: 리뷰 없는 게임은 긍정률 0이 아니라 null
const s1 = buildSnapshot(ratings(900000, 85, 40), '2026-12-16T11:43:04Z');
assert.equal(s1.games.find((g) => g.steamAppId === '578080').positivePercent, null);

// 표본 1회: 추세 판단 불가, 변화율 null
let { history, added } = appendSnapshot(null, s1);
assert.equal(added, true);
let summary = summarizeHistory(history);
assert.equal(summary.snapshotCount, 1);
assert.equal(summary.games[0].ccuChangePercent, null);
assert.equal(summary.games[0].trendJudgable, false);
assert.ok(analysisFacts(summary).some((f) => f.includes('추세를 판단할 수 없다')));
assert.ok(analysisFacts(summary).some((f) => f.includes('45%포인트 낮다')));

// 같은 값 재수집: 중복 추가 안 함
assert.equal(appendSnapshot(history, buildSnapshot(ratings(900000, 85, 40), '2026-12-17T11:43:04Z')).added, false);

// 1시간 이내 재실행: 교체
const replaced = appendSnapshot(history, buildSnapshot(ratings(910000, 85, 41), '2026-12-16T12:00:00Z'));
assert.equal(replaced.history.snapshots.length, 1);
assert.equal(replaced.history.snapshots[0].games.find((g) => g.steamAppId === '730').ccu, 910000);

// 두 번째 스냅샷: 변화율·이상치 계산
({ history } = appendSnapshot(history, buildSnapshot(ratings(450000, 79, 55), '2026-12-23T11:43:04Z')));
summary = summarizeHistory(history);
const cs2 = summary.games.find((g) => g.steamAppId === '730');
assert.equal(cs2.ccuChangePercent, -50);
assert.equal(cs2.positiveDeltaPp, -6);
assert.equal(cs2.trendJudgable, true);
assert.ok(summary.anomalies.some((a) => a.type === 'ccu-spike'));
assert.ok(summary.anomalies.some((a) => a.type === 'positive-shift'));
assert.ok(summary.anomalies.some((a) => a.type === 'missing-reviews'));
// 인과 단정 금지 문구 포함
assert.ok(analysisFacts(summary).every((f) => !f.includes('때문에') && !f.includes('덕분에')));

// 메타데이터 필수 필드
for (const key of ['source', 'collectionDate', 'methodology', 'dataVersion', 'limitations']) {
  assert.ok(history[key], `메타데이터 누락: ${key}`);
}
assert.ok(history.snapshots[0].measurementPeriod);

console.log('research-core 테스트 통과');
