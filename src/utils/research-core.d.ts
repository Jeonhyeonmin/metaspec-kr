export interface ResearchGameRow {
  steamAppId: string;
  title: string;
  ccu: number | null;
  positivePercent: number | null;
  totalReviews: number | null;
  recentPositivePercent: number | null;
}
export interface ResearchSnapshot {
  collectedAt: string;
  measurementPeriod: string;
  games: ResearchGameRow[];
}
export interface ResearchHistory {
  dataset: string;
  source: string;
  sourceUrl: string;
  methodology: string;
  dataVersion: number;
  limitations: string[];
  collectionDate?: string;
  snapshots: ResearchSnapshot[];
}
export interface ResearchGameSummary {
  steamAppId: string;
  title: string;
  samples: number;
  firstCollectedAt: string;
  latestCollectedAt: string;
  latest: ResearchGameRow & { collectedAt: string };
  ccuChangePercent: number | null;
  positiveDeltaPp: number | null;
  recentGapPp: number | null;
  trendJudgable: boolean;
}
export interface ResearchSummary {
  snapshotCount: number;
  period: { from: string; to: string } | null;
  games: ResearchGameSummary[];
  anomalies: { collectedAt: string; steamAppId: string; title: string; type: string; detail: string }[];
}
export const STEAM_DATASET_META: Omit<ResearchHistory, 'snapshots' | 'collectionDate'>;
export function buildSnapshot(ratings: unknown[], collectedAt: string | Date): ResearchSnapshot;
export function appendSnapshot(history: ResearchHistory | null, snapshot: ResearchSnapshot, opts?: { maxSnapshots?: number }): { history: ResearchHistory; added: boolean; reason: string };
export function flagAnomalies(history: ResearchHistory): ResearchSummary['anomalies'];
export function summarizeHistory(history: ResearchHistory): ResearchSummary;
export function analysisFacts(summary: ResearchSummary): string[];
