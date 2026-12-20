export const CATEGORIES = [
  { slug: 'news', displayName: '게임 소식', rss: '/rss/news.xml', name: '게임 소식', title: '게임 소식, 신작 발표와 업데이트 분석', description: '신작 발표, 출시일, 업데이트와 개발사 공식 소식을 스팀 데이터와 시장 맥락으로 분석한 메타스펙 게임 소식 기사 모음입니다.' },
  { slug: 'reviews', displayName: '게임 리뷰', rss: '/rss/reviews.xml', name: '게임 리뷰', title: '게임 리뷰, 스팀 긍정률과 PC 사양 분석', description: '스팀 유저 긍정률, 가격 대비 플레이타임, PC 요구 사양과 최적화를 수치로 검증한 메타스펙 게임 리뷰 기사 모음입니다.' },
] as const;
export const categoryByName = (name: string) => CATEGORIES.find((c) => c.name === name);
// 정리된 옛 카테고리(트렌드·유출 검증) 기사는 주소 그대로 두고 게임 소식으로 연결한다.
export const categoryRss = (name: string) => categoryByName(name)?.rss ?? '/rss.xml';
export const categoryHref = (name: string) => categoryByName(name) ? `/category/${categoryByName(name)!.slug}/` : '/category/news/';
export const categoryDisplayName = (name: string) => categoryByName(name)?.displayName ?? '게임 소식';
