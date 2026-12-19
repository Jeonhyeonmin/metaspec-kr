import steamLive from '../data/steam-live.json';

/**
 * 스팀 긍정률 단일 원천.
 * 같은 게임의 긍정률이 섹션마다 다르게 보이는 문제(할인 위젯 89% vs 평가 순위 90%)는
 * 원천이 여럿(CheapShark 응답, 기사 프론트매터, 수집 파일)이었기 때문이다.
 * 표시용 긍정률은 수집 파일 steam-live.json의 ratings를 우선하고,
 * 없을 때만 기사에 적힌 값을 쓴다. 외부 API 응답의 긍정률은 표시하지 않는다.
 */
export const steamCollectedAt: string = (steamLive as any).updatedAt ?? '';
export const steamCollectedLabel = steamCollectedAt
  ? `${new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', timeZone: 'Asia/Seoul' }).format(new Date(steamCollectedAt))} 수집`
  : '';

const byAppId = new Map<string, number>();
for (const r of ((steamLive as any).ratings ?? []) as any[]) {
  const pct = Number(r.positivePercent);
  if (r.steamAppID && pct > 0 && Number(r.totalReviews) > 0) byAppId.set(String(r.steamAppID), pct);
}
export const steamRatingByAppId: Record<string, number> = Object.fromEntries(byAppId);

export function steamPositiveRate(appId: unknown): number | null {
  if (appId == null || appId === '') return null;
  return byAppId.get(String(appId)) ?? null;
}

/** 기사 데이터에서 표시용 긍정률을 한 가지 규칙으로 뽑는다. */
export function positiveRateOf(data: any): number | null {
  const live = steamPositiveRate(data?.steamAppId ?? data?.appId);
  if (live != null) return live;
  if (typeof data?.steamPositiveRate === 'number' && data.steamPositiveRate > 0) return data.steamPositiveRate;
  const m = String(data?.specScore ?? '').match(/긍정률\s*(\d+(?:\.\d+)?)%/);
  return m ? Number(m[1]) : null;
}
