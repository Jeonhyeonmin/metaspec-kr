/* 큰 그래프·지수 비교는 HTML 막대가 아니라 메타스펙 로고·축·범례·출처가
   들어간 그래프 이미지(/api/chart)로 그린다. 수치는 기사에 이미 있는
   실제 데이터만 넘기고, 항목이 2개 미만인 작은 지수는 이미지로 만들지
   않고 원래 표시를 유지한다(빈 문자열 반환). */
export interface ChartItem {
  label: string;
  value: number;
  display?: string;
  highlight?: boolean;
}
export interface ChartSpec {
  title: string;
  unit?: string;
  source?: string;
  items: ChartItem[];
}
export function chartImageUrl(chart: ChartSpec): string {
  const items = (chart.items ?? []).filter(
    (i) => i && i.label && Number.isFinite(Number(i.value)),
  );
  if (items.length < 2) return '';
  const payload = { title: chart.title, unit: chart.unit ?? '', source: chart.source ?? '', items };
  return `/api/chart?d=${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
}
export function chartImageHeight(itemCount: number): number {
  return 264 + Math.min(itemCount, 10) * 58;
}
