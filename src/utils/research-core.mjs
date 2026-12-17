// MetaSpec 자체 데이터 연구 코어: 수집 스크립트(Node)와 사이트(Astro)가 같은 규칙을 공유한다.
// 원칙: 수집하지 않은 수치는 만들지 않고, 표본이 부족하면 추세를 판단하지 않으며,
// 상관관계를 인과관계로 표현하지 않는다.

export const STEAM_DATASET_META = {
  dataset: 'steam-ccu-reviews',
  source: 'Steam Web API (ISteamUserStats/GetNumberOfCurrentPlayers, IUserReviewsService/GetAppReviews)',
  sourceUrl: 'https://partner.steamgames.com/doc/webapi',
  methodology:
    '기사 프론트매터와 라이브 게임 목록의 스팀 앱 ID를 대상으로 수집 시점 동시 접속자 수와 전체 기간 리뷰 긍정률, 최근 30일 리뷰 표본 긍정률을 기록한다. 리뷰 500개 미만 게임은 긍정률 집계에서 제외한다.',
  dataVersion: 1,
  limitations: [
    '동시 접속자는 수집 시점의 순간값이라 시간대와 요일에 따라 크게 달라진다.',
    '최근 긍정률은 최근 30일 리뷰 중 수집된 표본 기준이며 전체 최근 리뷰와 다를 수 있다.',
    '스냅샷 간격이 일정하지 않으면 변화율을 기간 단위로 환산하지 않는다.',
    '수치 변화의 원인은 이 데이터만으로 확정할 수 없다. 업데이트, 할인, 외부 이슈는 별도 출처로 확인해야 한다.',
  ],
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round1 = (v) => Math.round(v * 10) / 10;

/** steam-live ratings 배열을 연구용 스냅샷으로 정규화한다. 결측은 null로 남긴다. */
export function buildSnapshot(ratings, collectedAt) {
  const games = (ratings ?? [])
    .filter((r) => r && r.steamAppID)
    .map((r) => ({
      steamAppId: String(r.steamAppID),
      title: String(r.title ?? r.steamAppID),
      ccu: num(r.ccu),
      positivePercent: r.totalReviews > 0 ? num(r.positivePercent) : null,
      totalReviews: r.totalReviews > 0 ? r.totalReviews : null,
      recentPositivePercent: num(r.recentPositivePercent),
    }))
    .sort((a, b) => a.steamAppId.localeCompare(b.steamAppId));
  return {
    collectedAt: new Date(collectedAt).toISOString(),
    measurementPeriod: '수집 시점 순간값(동접), 전체 기간 누적(긍정률), 최근 30일 표본(최근 긍정률)',
    games,
  };
}

function sameValues(a, b) {
  return JSON.stringify(a?.games ?? []) === JSON.stringify(b?.games ?? []);
}

/**
 * 스냅샷을 이력에 누적한다.
 * - 같은 값이면 추가하지 않는다(중복 수집 방지).
 * - 직전 스냅샷과 1시간 이내면 더 최신 값으로 교체한다(짧은 간격 재실행 방지).
 * - 최대 365개까지만 보관한다.
 */
export function appendSnapshot(history, snapshot, { maxSnapshots = 365 } = {}) {
  const snapshots = [...(history?.snapshots ?? [])];
  const last = snapshots[snapshots.length - 1];
  if (last && sameValues(last, snapshot)) return { history, added: false, reason: 'unchanged' };
  if (last && new Date(snapshot.collectedAt) - new Date(last.collectedAt) < 3600_000) {
    snapshots[snapshots.length - 1] = snapshot;
  } else {
    snapshots.push(snapshot);
  }
  const trimmed = snapshots.slice(-maxSnapshots);
  return {
    history: { ...STEAM_DATASET_META, collectionDate: snapshot.collectedAt, snapshots: trimmed },
    added: true,
    reason: 'appended',
  };
}

/** 결측·이상치를 표시한다. 이상치는 삭제하지 않고 플래그만 남긴다. */
export function flagAnomalies(history) {
  const snapshots = history?.snapshots ?? [];
  const flags = [];
  snapshots.forEach((snap, i) => {
    for (const g of snap.games) {
      if (g.ccu == null) flags.push({ collectedAt: snap.collectedAt, steamAppId: g.steamAppId, title: g.title, type: 'missing-ccu', detail: '동접 결측' });
      if (g.positivePercent == null) flags.push({ collectedAt: snap.collectedAt, steamAppId: g.steamAppId, title: g.title, type: 'missing-reviews', detail: '긍정률 결측(리뷰 표본 부족 또는 수집 실패)' });
      const prev = snapshots[i - 1]?.games.find((p) => p.steamAppId === g.steamAppId);
      if (prev?.ccu > 0 && g.ccu != null) {
        const change = ((g.ccu - prev.ccu) / prev.ccu) * 100;
        if (Math.abs(change) >= 50) flags.push({ collectedAt: snap.collectedAt, steamAppId: g.steamAppId, title: g.title, type: 'ccu-spike', detail: `직전 스냅샷 대비 동접 ${round1(change)}% 변동` });
      }
      if (prev?.positivePercent != null && g.positivePercent != null && Math.abs(g.positivePercent - prev.positivePercent) >= 5) {
        flags.push({ collectedAt: snap.collectedAt, steamAppId: g.steamAppId, title: g.title, type: 'positive-shift', detail: `긍정률 ${prev.positivePercent}%에서 ${g.positivePercent}%로 변동` });
      }
    }
  });
  return flags;
}

/**
 * 게임별 요약을 계산한다. 스냅샷이 2개 미만이면 변화율은 null이며
 * 호출 측은 "추세 판단 불가"로 표시해야 한다.
 */
export function summarizeHistory(history) {
  const snapshots = history?.snapshots ?? [];
  const byGame = new Map();
  for (const snap of snapshots) {
    for (const g of snap.games) {
      if (!byGame.has(g.steamAppId)) byGame.set(g.steamAppId, []);
      byGame.get(g.steamAppId).push({ collectedAt: snap.collectedAt, ...g });
    }
  }
  const games = [...byGame.entries()].map(([steamAppId, rows]) => {
    const first = rows[0];
    const latest = rows[rows.length - 1];
    const ccuRows = rows.filter((r) => r.ccu != null);
    const ccuChangePercent = ccuRows.length >= 2 && ccuRows[0].ccu > 0
      ? round1(((ccuRows[ccuRows.length - 1].ccu - ccuRows[0].ccu) / ccuRows[0].ccu) * 100)
      : null;
    const positiveRows = rows.filter((r) => r.positivePercent != null);
    const positiveDeltaPp = positiveRows.length >= 2
      ? positiveRows[positiveRows.length - 1].positivePercent - positiveRows[0].positivePercent
      : null;
    const recentGapPp = latest.positivePercent != null && latest.recentPositivePercent != null
      ? latest.recentPositivePercent - latest.positivePercent
      : null;
    return {
      steamAppId,
      title: latest.title,
      samples: rows.length,
      firstCollectedAt: first.collectedAt,
      latestCollectedAt: latest.collectedAt,
      latest,
      ccuChangePercent,
      positiveDeltaPp,
      recentGapPp,
      trendJudgable: ccuRows.length >= 2 || positiveRows.length >= 2,
    };
  }).sort((a, b) => (b.latest.ccu ?? 0) - (a.latest.ccu ?? 0));
  return {
    snapshotCount: snapshots.length,
    period: snapshots.length
      ? { from: snapshots[0].collectedAt, to: snapshots[snapshots.length - 1].collectedAt }
      : null,
    games,
    anomalies: flagAnomalies(history),
  };
}

/** 분석 문장에 넣을 수 있는 사실만 만든다. 원인 단정 문장은 만들지 않는다. */
export function analysisFacts(summary) {
  const facts = [];
  for (const g of summary.games) {
    if (g.recentGapPp != null && Math.abs(g.recentGapPp) >= 10) {
      facts.push(`${g.title}의 최근 30일 표본 긍정률은 ${g.latest.recentPositivePercent}%로 전체 기간 ${g.latest.positivePercent}%보다 ${Math.abs(g.recentGapPp)}%포인트 ${g.recentGapPp < 0 ? '낮다' : '높다'}.`);
    }
    if (g.ccuChangePercent != null && Math.abs(g.ccuChangePercent) >= 20) {
      facts.push(`${g.title}의 동시 접속자는 수집 기간 동안 ${g.ccuChangePercent > 0 ? '+' : ''}${g.ccuChangePercent}% 변했다. 수집 시점 차이의 영향이 있을 수 있어 원인으로 단정할 수 없다.`);
    }
  }
  if (!summary.games.some((g) => g.trendJudgable)) {
    facts.push('아직 스냅샷이 1회분이라 추세를 판단할 수 없다. 누적 수집 후 기간 비교가 가능하다.');
  }
  return facts;
}
