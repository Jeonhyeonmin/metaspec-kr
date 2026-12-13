/**
 * METASPEC Editorial Design System - variant mapping.
 * Existing categories are the source of truth; no frontmatter or URL change
 * is required for existing articles to receive a layout variant.
 */
export type EditorialVariant = 'news' | 'review' | 'analysis' | 'trend';

export interface EditorialVariantMeta {
  variant: EditorialVariant;
  label: string;
  kicker: string;
  description: string;
}

export const EDITORIAL_VARIANTS: Record<EditorialVariant, EditorialVariantMeta> = {
  news: { variant: 'news', label: '게임 소식', kicker: 'News', description: '속보와 발표를 빠르게 읽는 리드 중심 레이아웃' },
  review: { variant: 'review', label: '게임 리뷰', kicker: 'Review', description: '스펙 점수와 판정을 강조하는 평가 중심 레이아웃' },
  analysis: { variant: 'analysis', label: '유출 검증', kicker: 'Analysis', description: '표와 수치를 정렬해 근거를 검증하는 데이터 중심 레이아웃' },
  trend: { variant: 'trend', label: '트렌드', kicker: 'Trend', description: '시장 흐름과 맥락을 넓게 읽는 흐름 중심 레이아웃' },
};

const CATEGORY_TO_VARIANT: Record<string, EditorialVariant> = {
  '게임 소식': 'news',
  '게임 리뷰': 'review',
  '유출 검증': 'analysis',
  '트렌드': 'trend',
};

export function editorialVariantForCategory(category?: string | null): EditorialVariant {
  if (!category) return 'news';
  return CATEGORY_TO_VARIANT[category] ?? 'news';
}

export function editorialMetaForCategory(category?: string | null): EditorialVariantMeta {
  return EDITORIAL_VARIANTS[editorialVariantForCategory(category)];
}
