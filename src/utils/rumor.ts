// 유출 검증 전용 유틸. 홈/전역 레이아웃과 무관하게 이 파일에서만 분류 규칙을 관리한다.
export type RumorStatus = 'evidence' | 'reviewing' | 'low' | 'confirmed' | 'debunked';
export type RumorFilter = 'all' | RumorStatus;

export interface RumorFields {
  category?: string;
  evidence_level?: 'evidence' | 'reviewing' | 'low';
  verification_status?: 'unconfirmed' | 'confirmed' | 'debunked';
  credibility_score?: number;
  rumor_score?: number;
  leaker_name?: string;
  rumorSource?: string;
  rumorSourceUrl?: string;
  claim_summary?: string;
  title?: string;
}

export const RUMOR_FILTERS: { id: RumorFilter; label: string; description: string }[] = [
  { id: 'all', label: '전체', description: '모든 유출 검증 글' },
  { id: 'evidence', label: '물증 확보', description: '문서·이미지·데이터 등 확인 가능한 물증이 있는 주장' },
  { id: 'reviewing', label: '검증 중', description: '출처와 정황을 대조하는 중인 주장' },
  { id: 'low', label: '신빙성 낮음', description: '단일 출처이거나 반박 정황이 많은 주장' },
  { id: 'confirmed', label: '공식 확정', description: '공식 발표로 확인된 주장' },
  { id: 'debunked', label: '루머 판명', description: '공식 부인 또는 반증으로 사실이 아닌 것으로 판명된 주장' },
];

export const RUMOR_STATUS_LABEL: Record<RumorStatus, string> = {
  evidence: '물증 확보',
  reviewing: '검증 중',
  low: '신빙성 낮음',
  confirmed: '공식 확정',
  debunked: '루머 판명',
};

export const RUMOR_STATUS_DESCRIPTION: Record<RumorStatus, string> = {
  evidence: '확인 가능한 물증이 있으나 공식 확정 전 단계입니다.',
  reviewing: '출처와 정황을 대조해 검증하고 있습니다.',
  low: '현재 근거만으로는 신빙성이 낮습니다.',
  confirmed: '공식 발표로 확인됐습니다.',
  debunked: '사실이 아닌 것으로 판명됐습니다.',
};

const CLAIM_RATING: Record<RumorStatus, number> = {
  evidence: 4,
  reviewing: 3,
  low: 2,
  confirmed: 5,
  debunked: 1,
};

export function getRumorStatus(data: RumorFields): RumorStatus | null {
  if (data.verification_status === 'confirmed') return 'confirmed';
  if (data.verification_status === 'debunked') return 'debunked';
  if (data.evidence_level) return data.evidence_level;
  if (data.category === '유출 검증') return 'reviewing';
  return null;
}

export function isRumorPost(data: RumorFields): boolean {
  return getRumorStatus(data) !== null;
}

export function getRumorScore(data: RumorFields): number | undefined {
  const score = data.credibility_score ?? data.rumor_score;
  if (typeof score !== 'number' || Number.isNaN(score)) return undefined;
  return Math.min(100, Math.max(0, Math.round(score)));
}

export function buildClaimReview(input: {
  data: RumorFields & { pubDate: Date; updatedDate?: Date };
  modifiedDate?: Date;
  url: string;
}) {
  const status = getRumorStatus(input.data);
  const claim = input.data.claim_summary?.trim() || input.data.title?.trim();
  if (!status || !claim) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ClaimReview',
    url: input.url,
    datePublished: input.data.pubDate.toISOString(),
    dateModified: (input.modifiedDate ?? input.data.updatedDate ?? input.data.pubDate).toISOString(),
    author: { '@type': 'Organization', name: '메타스펙', url: 'https://metaspecdaily.com/' },
    claimReviewed: claim,
    itemReviewed: {
      '@type': 'Claim',
      author: (input.data.rumorSource ?? input.data.leaker_name)
        ? { '@type': 'Person', name: input.data.rumorSource ?? input.data.leaker_name }
        : { '@type': 'Organization', name: '온라인 유출·루머 출처' },
    },
    reviewRating: {
      '@type': 'Rating',
      ratingValue: CLAIM_RATING[status],
      bestRating: 5,
      worstRating: 1,
      alternateName: RUMOR_STATUS_LABEL[status],
    },
  };
}
