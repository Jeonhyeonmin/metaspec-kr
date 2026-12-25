export const CATEGORIES = [
  { slug: 'news', displayName: '게임 소식', rss: '/rss/news.xml', name: '게임 소식', title: '게임 소식, 신작 발표와 업데이트 분석', description: '신작 발표, 출시일, 업데이트와 개발사 공식 소식을 스팀 데이터와 시장 맥락으로 분석한 메타스펙 게임 소식 기사 모음입니다.' },
  { slug: 'reviews', displayName: '게임 리뷰', rss: '/rss/reviews.xml', name: '게임 리뷰', title: '게임 리뷰, 스팀 긍정률과 PC 사양 분석', description: '스팀 유저 긍정률, 가격 대비 플레이타임, PC 요구 사양과 최적화를 수치로 검증한 메타스펙 게임 리뷰 기사 모음입니다.' },
] as const;
export const categoryByName = (name: string) => CATEGORIES.find((c) => c.name === name);
// 메인 카테고리 소속 판정은 여기 하나로 통일한다. 게임 리뷰만 리뷰 페이지로,
// 나머지(게임 소식·트렌드·유출 검증·분석 등)는 게임 소식 페이지로 보낸다.
// 표시 이름·링크·목록 필터·RSS가 모두 이 판정을 써야 어긋나지 않는다.
export const mainCategoryName = (name: string) => (name === '게임 리뷰' ? '게임 리뷰' : '게임 소식');
export const belongsToCategory = (postCategory: string, categoryName: string) =>
  mainCategoryName(postCategory) === categoryName;
export const categoryRss = (name: string) => categoryByName(mainCategoryName(name))?.rss ?? '/rss/news.xml';
export const categoryHref = (name: string) => `/category/${categoryByName(mainCategoryName(name))!.slug}/`;
export const categoryDisplayName = (name: string) => categoryByName(mainCategoryName(name))?.displayName ?? '게임 소식';
