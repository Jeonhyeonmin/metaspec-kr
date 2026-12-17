import { getRumorStatus, type RumorFields } from './rumor';

export interface RumorSourceRecord {
  source: string;
  url?: string;
  confirmed: number;
  debunked: number;
  pending: number;
  total: number;
  accuracy: number | null; // 확정/(확정+판명), 표본 없으면 null
}

type PostLike = { data: RumorFields & { rumorSource?: string; rumorSourceUrl?: string } };

export function rumorSourceOf(data: PostLike['data']): string | null {
  const source = (data.rumorSource ?? data.leaker_name ?? '').trim();
  return source || null;
}

export function buildRumorScoreboard(posts: PostLike[]): RumorSourceRecord[] {
  const map = new Map<string, RumorSourceRecord>();
  for (const post of posts) {
    const status = getRumorStatus(post.data);
    if (!status) continue;
    const source = rumorSourceOf(post.data);
    if (!source) continue;
    const rec = map.get(source) ?? { source, url: post.data.rumorSourceUrl, confirmed: 0, debunked: 0, pending: 0, total: 0, accuracy: null };
    if (!rec.url && post.data.rumorSourceUrl) rec.url = post.data.rumorSourceUrl;
    if (status === 'confirmed') rec.confirmed += 1;
    else if (status === 'debunked') rec.debunked += 1;
    else rec.pending += 1;
    rec.total += 1;
    map.set(source, rec);
  }
  const records = [...map.values()];
  for (const rec of records) {
    const judged = rec.confirmed + rec.debunked;
    rec.accuracy = judged > 0 ? Math.round((rec.confirmed / judged) * 100) : null;
  }
  return records.sort((a, b) => b.total - a.total || a.source.localeCompare(b.source, 'ko'));
}

export function sourceRecordLabel(rec: RumorSourceRecord | undefined): string {
  if (!rec || rec.accuracy === null) return '판정 대기 중';
  return `적중 ${rec.confirmed} / 실패 ${rec.debunked} (${rec.accuracy}%)`;
}
