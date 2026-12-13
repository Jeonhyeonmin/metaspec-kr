// 유출 검증 카테고리 공용 정의 (docs/RUMOR_PROMPT.md)
export const RUMOR_CATEGORY_LABEL = '유출 검증';
export const RUMOR_CATEGORIES = ['유출 검증', 'rumor', '루머 & 유출 검증', 'rumor-radar'];

export const RUMOR_FILTERS = [
  { value: 'all', label: '전체' },
  { value: 'evidence', label: '물증 확보' },
  { value: 'reviewing', label: '검증 중' },
  { value: 'low', label: '신빙성 낮음' },
  { value: 'confirmed', label: '공식 확정' },
  { value: 'debunked', label: '루머 판명' },
] as const;
export type RumorFilter = (typeof RUMOR_FILTERS)[number]['value'];

export const EVIDENCE_LABELS: Record<string, string> = {
  evidence: '물증 확보',
  reviewing: '검증 중',
  low: '신빙성 낮음',
};
export const VERIFICATION_LABELS: Record<string, string> = {
  unconfirmed: '미확인',
  confirmed: '공식 확정',
  debunked: '루머 판명',
};

type RumorData = {
  category?: string;
  evidence_level?: string;
  verification_status?: string;
  credibility_score?: number;
  rumor_score?: number;
  leaker_name?: string;
  claim_summary?: string;
};

export function isRumorPost(data: RumorData): boolean {
  return (
    RUMOR_CATEGORIES.includes(data.category ?? '') ||
    Boolean(data.evidence_level) ||
    Boolean(data.verification_status) ||
    data.credibility_score != null ||
    Boolean(data.leaker_name) ||
    Boolean(data.claim_summary)
  );
}

// 하위 필터 키: 사후 확정/판명이 우선, 그다음 물증 등급
export function rumorFilterKey(data: RumorData): Exclude<RumorFilter, 'all'> {
  if (data.verification_status === 'confirmed') return 'confirmed';
  if (data.verification_status === 'debunked') return 'debunked';
  if (data.evidence_level === 'evidence' || data.evidence_level === 'reviewing' || data.evidence_level === 'low')
    return data.evidence_level;
  const score = data.credibility_score ?? data.rumor_score;
  if (score != null) return score >= 75 ? 'evidence' : score >= 40 ? 'reviewing' : 'low';
  return 'reviewing';
}

export function rumorBadgeLabel(data: RumorData): string {
  const key = rumorFilterKey(data);
  const label = RUMOR_FILTERS.find((f) => f.value === key)?.label ?? '검증 중';
  const score = data.credibility_score ?? data.rumor_score;
  return score != null ? `${label} · ${score}점` : label;
}

export const RUMOR_DISCLAIMER =
  '본 기사는 공식 발표가 아닌 유출·루머를 검증 대상으로 다룹니다. 신빙성 점수와 등급은 편집부의 판독이며, 실제 출시 내용과 다를 수 있습니다. 공식 확정 또는 루머 판명 시 본문과 검증 상태를 갱신합니다.';
