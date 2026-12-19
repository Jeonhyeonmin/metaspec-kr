export const CATEGORIES = [
  { slug: 'news', displayName: '게임 소식', rss: '/rss/news.xml', name: '게임 소식', title: '게임 소식, 신작 발표와 업데이트 분석', description: '신작 발표, 출시일, 업데이트와 개발사 공식 소식을 스팀 데이터와 시장 맥락으로 분석한 메타스펙 게임 소식 기사 모음입니다.' },
  { slug: 'reviews', displayName: '게임 리뷰', rss: '/rss/reviews.xml', name: '게임 리뷰', title: '게임 리뷰, 스팀 긍정률과 PC 사양 분석', description: '스팀 유저 긍정률, 가격 대비 플레이타임, PC 요구 사양과 최적화를 수치로 검증한 메타스펙 게임 리뷰 기사 모음입니다.' },
  { slug: 'trends', rss: '/rss/trends.xml', name: '트렌드', displayName: '분석', title: '게임 분석, 장르와 시장 데이터 해석', description: '장르 흐름, 할인 주기, 동시 접속자와 유저 평가 변화를 데이터와 사례로 해석한 메타스펙 게임 분석 기사 모음입니다.' },
] as const;
export const categoryByName = (name: string) => CATEGORIES.find((c) => c.name === name);
export const categoryRss = (name: string) => name === '유출 검증' ? '/rss/rumors.xml' : categoryByName(name)?.rss;
export const categoryHref = (name: string) => name === '유출 검증' ? '/rumors/' : categoryByName(name) ? `/category/${categoryByName(name)!.slug}/` : '/';

/** 독자 표시명. 내부 category 값(트렌드)과 URL(/category/trends/)은 SEO 보존을 위해 바꾸지 않는다. */
export const categoryDisplayName = (name: string) => name === '유출 검증' ? '유출 검증' : categoryByName(name)?.displayName ?? name;
