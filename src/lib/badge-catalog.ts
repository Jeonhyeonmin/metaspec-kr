// 배지 카탈로그 원본. 코드가 조건 판정 규칙을 갖고, D1 badge_catalog에는
// 이 정의가 시드되어 화면 표시의 원본이 된다. 조건은 전부 서버가 실제로
// 집계할 수 있는 활동 지표의 단계별 임계값이다.
export type BadgeMetric =
  | 'accountDays' | 'posts' | 'comments' | 'replies' | 'likes' | 'likesGiven'
  | 'views' | 'maxPostLikes' | 'maxPostViews' | 'commentsReceived'
  | 'interests' | 'guestbook' | 'guestbookWritten' | 'guestbookReceived'
  | 'categories' | 'gameBoards' | 'imagePosts' | 'longPosts'
  | 'qaCount' | 'profilePoints' | 'level' | 'xp' | 'totalActions'
  | 'activeDays' | 'campaignEntries' | 'badgeCount'
  | 'commentPosts' | 'interestAlerts' | 'guestbookOwners';

export interface BadgeRequirement { metric: BadgeMetric; threshold: number; label: string }

export interface BadgeDef {
  key: string; name: string; category: string; description: string;
  condition: string; rarity: string; xp: number; icon: string; variant: number;
  requirements: BadgeRequirement[];
}

export type BadgeStats = Record<BadgeMetric, number> & { qaComplete: boolean };

export const BADGE_RARITIES = ['일반', '희귀', '영웅', '전설', '신화'] as const;
const RARITY_XP: Record<string, number> = { 일반: 2, 희귀: 5, 영웅: 10, 전설: 25, 신화: 50 };

function rarityFor(stage: number, total: number): string {
  // 짧은 시리즈의 마지막 단계까지 신화가 되지 않게 단계 수로 등급을 나눈다.
  if (stage >= 11) return '신화';
  if (stage >= 8) return '전설';
  if (stage >= 5) return '영웅';
  if (stage >= 2) return '희귀';
  return '일반';
}

const fmt = (n: number) => n.toLocaleString('ko-KR');

interface SeriesSpec {
  prefix: string; category: string; metric: BadgeMetric; icon: string;
  label: string; thresholds: number[]; names: string[]; flavor: string;
  condition?: (threshold: number) => string;
}

function series(spec: SeriesSpec): BadgeDef[] {
  return spec.thresholds.map((threshold, i) => {
    const rarity = rarityFor(i, spec.thresholds.length);
    const condition = spec.condition ? spec.condition(threshold) : `${spec.label} ${fmt(threshold)} 이상`;
    return {
      key: `${spec.prefix}_${threshold}`,
      name: spec.names[i] ?? `${spec.category} ${i + 1}단계`,
      category: spec.category,
      description: `${spec.flavor} ${condition}을 달성하면 받습니다.`,
      condition,
      rarity,
      xp: RARITY_XP[rarity],
      icon: spec.icon,
      variant: i,
      requirements: [{ metric: spec.metric, threshold, label: spec.label }],
    };
  });
}

function combo(
  key: string, name: string, category: string, icon: string, rarity: string,
  flavor: string, requirements: BadgeRequirement[],
): BadgeDef {
  const condition = requirements.map((r) => `${r.label} ${fmt(r.threshold)} 이상`).join(', ');
  return {
    key, name, category, icon, rarity, xp: RARITY_XP[rarity], variant: requirements.length,
    description: `${flavor} ${condition}을 모두 달성하면 받습니다.`,
    condition, requirements,
  };
}

// 기존 16종은 키와 이름을 그대로 유지한다. 이미 획득한 기록이 사라지지 않는다.
const LEGACY: BadgeDef[] = [
  combo('open_member', '오픈 멤버', '시작', 'rocket', '일반', '메타스펙의 첫 문을 연 회원에게 주는 배지입니다.', [{ metric: 'accountDays', threshold: 0, label: '가입' }]),
  combo('first_post', '첫 글 작성', '글쓰기', 'pen', '일반', '게시판에 첫 글을 남긴 기록입니다.', [{ metric: 'posts', threshold: 1, label: '게시글' }]),
  combo('first_comment', '첫 댓글', '댓글과 소통', 'chat', '일반', '다른 회원의 글에 처음 말을 건넨 기록입니다.', [{ metric: 'comments', threshold: 1, label: '댓글' }]),
  combo('popular_start', '인기 시작', '추천과 인기', 'thumb', '희귀', '내 글이 처음 추천을 받은 순간입니다.', [{ metric: 'likes', threshold: 1, label: '받은 추천' }]),
  combo('taste_open', '취향 공개', '취향과 관심 게임', 'heart', '일반', '좋아하는 게임을 처음 등록한 기록입니다.', [{ metric: 'interests', threshold: 1, label: '관심 게임' }]),
  combo('intro_master', '자기소개 마스터', '프로필', 'book', '희귀', '게이머 3문 3답을 모두 채운 회원에게 줍니다.', [{ metric: 'qaCount', threshold: 3, label: '3문 3답 답변' }]),
  combo('social', '소통왕', '댓글과 소통', 'users', '영웅', '댓글과 방명록으로 꾸준히 교류한 기록입니다.', [{ metric: 'comments', threshold: 10, label: '댓글' }]),
  combo('veteran_writer', '베테랑 리뷰어', '글쓰기', 'typewriter', '영웅', '게시글 다섯 편을 쌓은 작성자에게 줍니다.', [{ metric: 'posts', threshold: 5, label: '게시글' }]),
  combo('guestbook_1', '첫 인사', '댓글과 소통', 'mail', '일반', '방명록으로 처음 인사를 주고받은 기록입니다.', [{ metric: 'guestbook', threshold: 1, label: '방명록 교류' }]),
  combo('interest_5', '취향 탐험가', '취향과 관심 게임', 'compass', '희귀', '관심 게임을 다섯 개까지 넓힌 기록입니다.', [{ metric: 'interests', threshold: 5, label: '관심 게임' }]),
  combo('writer_10', '열 편의 기록', '글쓰기', 'scroll', '희귀', '게시글 열 편을 완성한 작성자에게 줍니다.', [{ metric: 'posts', threshold: 10, label: '게시글' }]),
  combo('comment_30', '대화의 중심', '댓글과 소통', 'megaphone', '영웅', '댓글 서른 개로 대화를 이어 간 기록입니다.', [{ metric: 'comments', threshold: 30, label: '댓글' }]),
  combo('likes_10', '뜨거운 반응', '추천과 인기', 'flame', '희귀', '추천 열 개를 모은 글쓴이에게 줍니다.', [{ metric: 'likes', threshold: 10, label: '받은 추천' }]),
  combo('all_rounder', '만능 플레이어', '종합', 'gamepad', '영웅', '글과 댓글, 추천을 고르게 쌓은 회원에게 줍니다.', [
    { metric: 'posts', threshold: 5, label: '게시글' },
    { metric: 'comments', threshold: 10, label: '댓글' },
    { metric: 'likes', threshold: 5, label: '받은 추천' },
  ]),
  combo('lantern_50', '등불 지킴이', '종합', 'lantern', '영웅', '커뮤니티 활동을 쉰 건까지 이어 간 기록입니다.', [{ metric: 'totalActions', threshold: 50, label: '전체 활동' }]),
  combo('likes_50', '인기의 왕관', '추천과 인기', 'crown', '전설', '추천 쉰 개를 받은 회원에게 주는 배지입니다.', [{ metric: 'likes', threshold: 50, label: '받은 추천' }]),
];

const SERIES: BadgeDef[] = [
  ...series({ prefix: 'member_days', category: '시작', metric: 'accountDays', icon: 'calendar', label: '가입 후 지난 날', flavor: '메타스펙과 함께한 시간을 기념합니다.', thresholds: [1, 3, 7, 14, 30, 60, 90, 180, 365, 730, 1095], names: ['둘째 날', '사흘째 회원', '일주일째 회원', '보름째 회원', '한 달째 회원', '두 달째 회원', '분기 회원', '반년 회원', '1년 회원', '2년 회원', '3년 회원'], condition: (t) => `가입 후 ${fmt(t)}일 경과` }),
  ...series({ prefix: 'posts', category: '글쓰기', metric: 'posts', icon: 'pen', label: '게시글', flavor: '게시판에 글을 쌓아 온 기록입니다.', thresholds: [2, 3, 7, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000], names: ['두 번째 글', '세 편의 글', '일곱 편의 글', '열다섯 편의 글', '스무 편의 글', '스물다섯 편의 글', '서른 편의 글', '마흔 편의 글', '쉰 편의 글', '일흔다섯 편의 글', '백 편의 글', '백쉰 편의 글', '이백 편의 글', '삼백 편의 글', '오백 편의 글', '일곱백쉰 편의 글', '천 편의 글'] }),
  ...series({ prefix: 'comments', category: '댓글과 소통', metric: 'comments', icon: 'chat', label: '댓글', flavor: '다른 회원의 글에 남긴 댓글 기록입니다.', thresholds: [2, 3, 5, 7, 10, 15, 20, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000], names: ['두 번째 댓글', '세 개의 댓글', '다섯 개의 댓글', '일곱 개의 댓글', '열 개의 댓글', '열다섯 개의 댓글', '스무 개의 댓글', '마흔 개의 댓글', '쉰 개의 댓글', '일흔다섯 개의 댓글', '백 개의 댓글', '백쉰 개의 댓글', '이백 개의 댓글', '삼백 개의 댓글', '오백 개의 댓글', '일곱백쉰 개의 댓글', '천 개의 댓글', '천오백 개의 댓글', '이천 개의 댓글'] }),
  ...series({ prefix: 'replies', category: '댓글과 소통', metric: 'replies', icon: 'reply', label: '답글', flavor: '댓글에 답글을 달아 대화를 이어 간 기록입니다.', thresholds: [1, 3, 5, 10, 25, 50, 100, 250], names: ['첫 답글', '세 개의 답글', '다섯 개의 답글', '열 개의 답글', '스물다섯 개의 답글', '쉰 개의 답글', '백 개의 답글', '이백쉰 개의 답글'] }),
  ...series({ prefix: 'likes', category: '추천과 인기', metric: 'likes', icon: 'thumb', label: '받은 추천', flavor: '내 글이 받은 추천의 기록입니다.', thresholds: [2, 3, 5, 7, 15, 20, 25, 30, 40, 75, 100, 150, 200, 300, 500, 750, 1000], names: ['추천 두 개', '추천 세 개', '추천 다섯 개', '추천 일곱 개', '추천 열다섯 개', '추천 스무 개', '추천 스물다섯 개', '추천 서른 개', '추천 마흔 개', '추천 일흔다섯 개', '추천 백 개', '추천 백쉰 개', '추천 이백 개', '추천 삼백 개', '추천 오백 개', '추천 일곱백쉰 개', '추천 천 개'] }),
  ...series({ prefix: 'likes_given', category: '추천과 인기', metric: 'likesGiven', icon: 'heart', label: '누른 추천', flavor: '좋은 글에 추천을 눌러 준 기록입니다.', thresholds: [1, 5, 10, 25, 50, 100, 250, 500, 1000], names: ['첫 추천', '추천 다섯 번', '추천 열 번', '추천 스물다섯 번', '추천 쉰 번', '추천 백 번', '추천 이백쉰 번', '추천 오백 번', '추천 천 번'] }),
  ...series({ prefix: 'views', category: '추천과 인기', metric: 'views', icon: 'eye', label: '내 글 조회수', flavor: '내 게시글이 읽힌 횟수의 기록입니다.', thresholds: [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000], names: ['조회 열 번', '조회 쉰 번', '조회 백 번', '조회 이백쉰 번', '조회 오백 번', '조회 천 번', '조회 이천오백 번', '조회 오천 번', '조회 만 번', '조회 이만오천 번', '조회 오만 번', '조회 십만 번', '조회 이십오만 번', '조회 오십만 번', '조회 백만 번'] }),
  ...series({ prefix: 'max_post_likes', category: '추천과 인기', metric: 'maxPostLikes', icon: 'star', label: '한 글의 추천', flavor: '가장 많은 추천을 받은 한 편의 글 기록입니다.', thresholds: [3, 5, 10, 25, 50, 100], names: ['한 글 추천 세 개', '한 글 추천 다섯 개', '한 글 추천 열 개', '한 글 추천 스물다섯 개', '한 글 추천 쉰 개', '한 글 추천 백 개'] }),
  ...series({ prefix: 'max_post_views', category: '추천과 인기', metric: 'maxPostViews', icon: 'chart', label: '한 글의 조회수', flavor: '가장 많이 읽힌 한 편의 글 기록입니다.', thresholds: [100, 500, 1000, 5000, 10000, 50000], names: ['한 글 조회 백 번', '한 글 조회 오백 번', '한 글 조회 천 번', '한 글 조회 오천 번', '한 글 조회 만 번', '한 글 조회 오만 번'] }),
  ...series({ prefix: 'comments_received', category: '댓글과 소통', metric: 'commentsReceived', icon: 'users', label: '내 글에 달린 댓글', flavor: '내 글에 댓글이 달린 기록입니다.', thresholds: [1, 5, 10, 25, 50, 100, 250, 500], names: ['첫 반응', '댓글 다섯 개 받은 글', '댓글 열 개 받은 글', '댓글 스물다섯 개 받은 글', '댓글 쉰 개 받은 글', '댓글 백 개 받은 글', '댓글 이백쉰 개 받은 글', '댓글 오백 개 받은 글'] }),
  ...series({ prefix: 'interests', category: '취향과 관심 게임', metric: 'interests', icon: 'compass', label: '관심 게임', flavor: '관심 게임 목록을 넓혀 온 기록입니다.', thresholds: [2, 3, 7, 10, 15, 20, 30, 50, 75, 100, 150, 200], names: ['관심 게임 두 개', '관심 게임 세 개', '관심 게임 일곱 개', '관심 게임 열 개', '관심 게임 열다섯 개', '관심 게임 스무 개', '관심 게임 서른 개', '관심 게임 쉰 개', '관심 게임 일흔다섯 개', '관심 게임 백 개', '관심 게임 백쉰 개', '관심 게임 이백 개'] }),
  ...series({ prefix: 'guestbook', category: '댓글과 소통', metric: 'guestbook', icon: 'mail', label: '방명록 교류', flavor: '방명록으로 인사를 주고받은 기록입니다.', thresholds: [2, 3, 5, 7, 10, 15, 20, 30, 50, 75, 100], names: ['방명록 두 건', '방명록 세 건', '방명록 다섯 건', '방명록 일곱 건', '방명록 열 건', '방명록 열다섯 건', '방명록 스무 건', '방명록 서른 건', '방명록 쉰 건', '방명록 일흔다섯 건', '방명록 백 건'] }),
  ...series({ prefix: 'guestbook_written', category: '댓글과 소통', metric: 'guestbookWritten', icon: 'send', label: '남긴 방명록', flavor: '다른 회원의 프로필에 인사를 남긴 기록입니다.', thresholds: [1, 3, 5, 10, 25, 50], names: ['첫 방명록', '방명록 세 번 남기기', '방명록 다섯 번 남기기', '방명록 열 번 남기기', '방명록 스물다섯 번 남기기', '방명록 쉰 번 남기기'] }),
  ...series({ prefix: 'guestbook_received', category: '댓글과 소통', metric: 'guestbookReceived', icon: 'inbox', label: '받은 방명록', flavor: '내 프로필에 인사가 쌓인 기록입니다.', thresholds: [1, 3, 5, 10, 25, 50], names: ['첫 손님', '손님 세 명', '손님 다섯 명', '손님 열 명', '손님 스물다섯 명', '손님 쉰 명'] }),
  ...series({ prefix: 'categories', category: '글쓰기', metric: 'categories', icon: 'layers', label: '글을 쓴 게시판 종류', flavor: '여러 게시판에 글을 써 본 기록입니다.', thresholds: [2, 3, 4, 5], names: ['게시판 두 곳', '게시판 세 곳', '게시판 네 곳', '모든 게시판'] }),
  ...series({ prefix: 'game_boards', category: '글쓰기', metric: 'gameBoards', icon: 'gamepad', label: '글을 쓴 게임 게시판', flavor: '여러 게임 게시판에 글을 남긴 기록입니다.', thresholds: [1, 3, 5, 10, 20, 30, 50], names: ['첫 게임 게시판', '게임 게시판 세 곳', '게임 게시판 다섯 곳', '게임 게시판 열 곳', '게임 게시판 스무 곳', '게임 게시판 서른 곳', '게임 게시판 쉰 곳'] }),
  ...series({ prefix: 'image_posts', category: '글쓰기', metric: 'imagePosts', icon: 'image', label: '사진이 있는 글', flavor: '사진을 넣어 쓴 글의 기록입니다.', thresholds: [1, 3, 5, 10, 25, 50], names: ['첫 사진 글', '사진 글 세 편', '사진 글 다섯 편', '사진 글 열 편', '사진 글 스물다섯 편', '사진 글 쉰 편'] }),
  ...series({ prefix: 'long_posts', category: '글쓰기', metric: 'longPosts', icon: 'scroll', label: '천 자 이상 글', flavor: '길게 쓴 글의 기록입니다.', thresholds: [1, 5, 10, 25, 50], names: ['첫 장문', '장문 다섯 편', '장문 열 편', '장문 스물다섯 편', '장문 쉰 편'] }),
  ...series({ prefix: 'qa', category: '프로필', metric: 'qaCount', icon: 'book', label: '3문 3답 답변', flavor: '프로필 3문 3답을 채워 간 기록입니다.', thresholds: [1, 2], names: ['첫 답변', '두 번째 답변'] }),
  ...series({ prefix: 'profile', category: '프로필', metric: 'profilePoints', icon: 'profile', label: '프로필 완성 요소', flavor: '소개와 링크, 이미지로 프로필을 채운 기록입니다.', thresholds: [1, 2, 3, 4, 5, 6], names: ['프로필 시작', '프로필 두 칸', '프로필 세 칸', '프로필 네 칸', '프로필 다섯 칸', '프로필 완성'] }),
  ...series({ prefix: 'level', category: '레벨과 경험치', metric: 'level', icon: 'shield', label: '레벨', flavor: '활동으로 레벨을 올려 온 기록입니다.', thresholds: [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30], names: ['레벨 2', '레벨 3', '레벨 4', '레벨 5', '레벨 6', '레벨 7', '레벨 8', '레벨 9', '레벨 10', '레벨 12', '레벨 15', '레벨 20', '레벨 25', '레벨 30'], condition: (t) => `레벨 ${t} 달성` }),
  ...series({ prefix: 'xp', category: '레벨과 경험치', metric: 'xp', icon: 'coin', label: '누적 경험치', flavor: '쌓인 경험치의 기록입니다.', thresholds: [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000], names: ['경험치 100', '경험치 250', '경험치 500', '경험치 1,000', '경험치 2,500', '경험치 5,000', '경험치 10,000', '경험치 25,000', '경험치 50,000', '경험치 100,000'], condition: (t) => `누적 경험치 ${fmt(t)} 이상` }),
  ...series({ prefix: 'actions', category: '종합', metric: 'totalActions', icon: 'lantern', label: '전체 활동', flavor: '글과 댓글, 방명록을 합한 활동 기록입니다.', thresholds: [5, 10, 25, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000], names: ['활동 다섯 건', '활동 열 건', '활동 스물다섯 건', '활동 일흔다섯 건', '활동 백 건', '활동 백쉰 건', '활동 이백 건', '활동 삼백 건', '활동 오백 건', '활동 일곱백쉰 건', '활동 천 건', '활동 천오백 건', '활동 이천 건', '활동 삼천 건', '활동 오천 건'] }),
  ...series({ prefix: 'active_days', category: '종합', metric: 'activeDays', icon: 'calendar', label: '활동한 날', flavor: '글을 쓰거나 댓글을 남긴 날의 기록입니다.', thresholds: [2, 3, 5, 7, 14, 30, 60, 100, 180, 365], names: ['활동 이틀', '활동 사흘', '활동 닷새', '활동 일주일', '활동 보름', '활동 한 달', '활동 두 달', '활동 백 일', '활동 반년', '활동 일 년'] }),
  ...series({ prefix: 'campaigns', category: '참여', metric: 'campaignEntries', icon: 'gift', label: '사전예약과 이벤트 신청', flavor: '메타스펙 사전예약과 이벤트에 신청한 기록입니다.', thresholds: [1, 3, 5, 10, 25], names: ['첫 신청', '신청 세 번', '신청 다섯 번', '신청 열 번', '신청 스물다섯 번'] }),
  ...series({ prefix: 'comment_posts', category: '댓글과 소통', metric: 'commentPosts', icon: 'layers', label: '댓글을 단 글', flavor: '여러 글에 댓글을 남긴 기록입니다.', thresholds: [1, 3, 5, 10, 25, 50, 100], names: ['첫 글에 댓글', '글 세 편에 댓글', '글 다섯 편에 댓글', '글 열 편에 댓글', '글 스물다섯 편에 댓글', '글 쉰 편에 댓글', '글 백 편에 댓글'] }),
  ...series({ prefix: 'interest_alerts', category: '취향과 관심 게임', metric: 'interestAlerts', icon: 'megaphone', label: '알림 켠 관심 게임', flavor: '관심 게임 소식을 받아 보기로 한 기록입니다.', thresholds: [1, 3, 5, 10, 20], names: ['첫 알림', '알림 세 개', '알림 다섯 개', '알림 열 개', '알림 스무 개'] }),
  ...series({ prefix: 'guestbook_owners', category: '댓글과 소통', metric: 'guestbookOwners', icon: 'users', label: '방명록을 남긴 회원', flavor: '여러 회원의 프로필에 인사를 남긴 기록입니다.', thresholds: [1, 3, 5, 10, 25], names: ['첫 이웃 방문', '이웃 세 명 방문', '이웃 다섯 명 방문', '이웃 열 명 방문', '이웃 스물다섯 명 방문'] }),
  ...series({ prefix: 'collection', category: '수집', metric: 'badgeCount', icon: 'trophy', label: '획득한 배지', flavor: '배지를 모아 온 기록입니다. 수집 배지는 개수에서 제외합니다.', thresholds: [5, 10, 16, 25, 50, 75, 100, 150, 200, 250, 300], names: ['배지 다섯 개', '배지 열 개', '배지 열여섯 개', '배지 스물다섯 개', '배지 쉰 개', '배지 일흔다섯 개', '배지 백 개', '배지 백쉰 개', '배지 이백 개', '배지 이백쉰 개', '배지 삼백 개'] }),
];

// 조합 배지: 두세 가지 활동을 고르게 쌓아야 받는 배지.
const COMBOS: BadgeDef[] = [];
{
  const postSteps = [1, 3, 5, 10, 25, 50, 100];
  const commentSteps = [1, 5, 10, 25, 50, 100, 250];
  const likeSteps = [1, 3, 5, 10, 25, 50, 100];
  const titles = ['균형 잡힌 시작', '글과 대화', '작성자와 이웃', '게시판의 얼굴', '커뮤니티 기둥', '메타스펙 대표 회원', '전설의 회원'];
  const rarities = ['일반', '희귀', '희귀', '영웅', '영웅', '전설', '신화'];
  for (let i = 0; i < postSteps.length; i += 1) {
    COMBOS.push(combo(`combo_core_${i + 1}`, titles[i], '종합', 'trophy', rarities[i], '글쓰기와 소통, 반응을 함께 쌓은 기록입니다.', [
      { metric: 'posts', threshold: postSteps[i], label: '게시글' },
      { metric: 'comments', threshold: commentSteps[i], label: '댓글' },
      { metric: 'likes', threshold: likeSteps[i], label: '받은 추천' },
    ]));
  }
  const pairs: Array<[string, string, string, BadgeMetric, string, BadgeMetric, string, number[]]> = [
    ['combo_write_talk', '쓰고 말하기', 'pen', 'posts', '게시글', 'comments', '댓글', [3, 10, 25, 50, 100]],
    ['combo_talk_like', '대화와 반응', 'chat', 'comments', '댓글', 'likes', '받은 추천', [5, 15, 30, 75, 150]],
    ['combo_taste_write', '취향과 기록', 'heart', 'interests', '관심 게임', 'posts', '게시글', [3, 10, 20, 40, 80]],
    ['combo_guest_talk', '인사와 대화', 'mail', 'guestbook', '방명록 교류', 'comments', '댓글', [3, 10, 20, 40, 80]],
    ['combo_view_like', '읽힘과 추천', 'eye', 'views', '내 글 조회수', 'likes', '받은 추천', [100, 500, 1000, 5000, 10000]],
    ['combo_days_action', '꾸준한 활동', 'calendar', 'activeDays', '활동한 날', 'totalActions', '전체 활동', [7, 30, 60, 120, 240]],
  ];
  const stageNames = ['입문', '성장', '숙련', '베테랑', '전설'];
  const stageRarities = ['일반', '희귀', '희귀', '영웅', '전설'];
  for (const [prefix, title, icon, m1, l1, m2, l2, steps] of pairs) {
    steps.forEach((step, i) => {
      COMBOS.push(combo(`${prefix}_${i + 1}`, `${title} ${stageNames[i]}`, '종합', icon, stageRarities[i], '두 가지 활동을 함께 쌓은 기록입니다.', [
        { metric: m1, threshold: step, label: l1 },
        { metric: m2, threshold: step, label: l2 },
      ]));
    });
  }
}

export const BADGE_CATALOG: BadgeDef[] = [...LEGACY, ...SERIES, ...COMBOS];
export const BADGE_CATEGORIES = [...new Set(BADGE_CATALOG.map((b) => b.category))];

export interface BadgeState extends BadgeDef {
  earned: boolean; progressText: string; progressRatio: number;
  earnedAt: string | null; image: string;
}

export function evaluateBadges(stats: BadgeStats, earnedAtByKey: Map<string, string>): BadgeState[] {
  // 수집 배지 개수는 수집 배지를 뺀 획득 수로 센다(자기 참조 방지).
  const baseEarned = BADGE_CATALOG.filter((def) => def.category !== '수집'
    && def.requirements.every((r) => stats[r.metric] >= r.threshold)).length;
  const effective: BadgeStats = { ...stats, badgeCount: baseEarned };
  return BADGE_CATALOG.map((def) => {
    const earned = def.requirements.every((r) => effective[r.metric] >= r.threshold);
    const progressText = def.requirements
      .map((r) => `${r.label} ${fmt(Math.min(effective[r.metric], r.threshold))}/${fmt(r.threshold)}`)
      .join('\n');
    const ratio = def.requirements.length
      ? Math.min(...def.requirements.map((r) => (r.threshold <= 0 ? 1 : Math.min(1, effective[r.metric] / r.threshold))))
      : 1;
    return {
      ...def, earned, progressText, progressRatio: ratio,
      earnedAt: earned ? (earnedAtByKey.get(def.key) ?? null) : null,
      image: `/badges/${def.key}.svg`,
    };
  });
}

// ── 엠블럼 디자인 시스템 ──────────────────────────────────────
// 생성형 그림 대신 카테고리 아이콘과 등급 프레임, 재질 그라데이션을
// 조합한 벡터 엠블럼이다. 작게 봐도 아이콘과 등급 색으로 구분된다.
const CATEGORY_STYLE: Record<string, { from: string; to: string; accent: string }> = {
  '시작': { from: '#f59e0b', to: '#b45309', accent: '#fde68a' },
  '글쓰기': { from: '#dc2626', to: '#7f1d1d', accent: '#fecaca' },
  '댓글과 소통': { from: '#0d9488', to: '#134e4a', accent: '#99f6e4' },
  '추천과 인기': { from: '#2563eb', to: '#172554', accent: '#bfdbfe' },
  '취향과 관심 게임': { from: '#7c3aed', to: '#3b0764', accent: '#ddd6fe' },
  '프로필': { from: '#059669', to: '#064e3b', accent: '#a7f3d0' },
  '레벨과 경험치': { from: '#0891b2', to: '#164e63', accent: '#a5f3fc' },
  '참여': { from: '#db2777', to: '#500724', accent: '#fbcfe8' },
  '종합': { from: '#4f46e5', to: '#1e1b4b', accent: '#c7d2fe' },
  '수집': { from: '#ca8a04', to: '#422006', accent: '#fde68a' },
};

const RARITY_FRAME: Record<string, { outer: string; inner: string; gem: string }> = {
  '일반': { outer: '#8a6d3b', inner: '#c9a45c', gem: '#d6c48f' },
  '희귀': { outer: '#5b7a99', inner: '#a8c4de', gem: '#7dd3fc' },
  '영웅': { outer: '#7c5cbf', inner: '#c4b5fd', gem: '#e879f9' },
  '전설': { outer: '#b8860b', inner: '#f6d365', gem: '#fbbf24' },
  '신화': { outer: '#1f2430', inner: '#f8fafc', gem: '#ff5500' },
};

// 24x24 기준 단순한 선 아이콘. 작은 크기에서도 읽히는 굵은 획만 쓴다.
const ICON_PATHS: Record<string, string> = {
  rocket: 'M12 3c3 2 4.5 5.5 4.5 9l-4.5 4-4.5-4C7.5 8.5 9 5 12 3Zm0 6.5a1.8 1.8 0 1 0 0 .01M7.5 12 5 15l3-.5M16.5 12 19 15l-3-.5M10 17c.5 1.5 1 2.5 2 4 1-1.5 1.5-2.5 2-4',
  pen: 'M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Zm10.5-13 3 3',
  typewriter: 'M6 5h12v6H6zM4 14h16l1.5 6h-19L4 14Zm4 3h.01M9 17h.01M12 17h.01M15 17h.01M18 17h.01',
  scroll: 'M7 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7M7 4a2 2 0 0 0-2 2v1h13M7 20a2 2 0 0 1-2-2v-1h13M10 9h6M10 13h6',
  chat: 'M4 5h16v11H9l-5 4V5Zm4 5h.01M12 10h.01M16 10h.01',
  reply: 'M9 6 4 11l5 5M4 11h9a6 6 0 0 1 6 6v3',
  users: 'M9 11a3.5 3.5 0 1 0 0-.01M3.5 20c.6-3 2.8-4.5 5.5-4.5S13.9 17 14.5 20M16 8.5a3.5 3.5 0 0 1 0 6M17.5 15.7c1.7.7 2.7 2.1 3 4.3',
  megaphone: 'M4 11v3l3 .5V10L4 11Zm3-.5L18 5v14l-11-4.5M8 15l1.5 5h3L11 15.5',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  send: 'M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z',
  inbox: 'M4 5h16v14H4zM4 14h5l1.5 2h3L15 14h5',
  thumb: 'M7 11v9H4v-9h3Zm0 0 4.5-7c1.8 0 2.5 1.2 2.3 3L13 10h6.5c1 0 1.7 1 1.4 2l-1.2 6c-.2 1.2-1.2 2-2.4 2H7',
  heart: 'M12 20.5C6 16.5 3.5 13.4 3.5 10A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.5 3c0 3.4-2.5 6.5-8.5 10.5Z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  star: 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z',
  chart: 'M4 4v16h16M8 16v-5M12 16V8M16 16v-8',
  flame: 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-5 .3 1.2 1 2 2 2.5C10.7 7.8 11 5.3 12 3Z',
  crown: 'm4 18-1.5-9L8 13l4-7 4 7 5.5-4L20 18H4Zm0 2.5h16',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm3.5-12.5-2 5-5 2 2-5 5-2Z',
  book: 'M5 4h13v16H5zM5 4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2M9 9h6M9 13h4',
  profile: 'M12 12a4 4 0 1 0 0-.01M4.5 20.5c.8-3.8 3.8-5.5 7.5-5.5s6.7 1.7 7.5 5.5',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M8 15h.01M12 15h.01M16 15h.01',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  gamepad: 'M7 8h10a5 5 0 0 1 5 5c0 2.8-2.2 5-5 5-1.5 0-2.6-.6-3.5-1.5h-3C9.6 17.4 8.5 18 7 18c-2.8 0-5-2.2-5-5a5 5 0 0 1 5-5Zm1 3v4M6 13h4M16 11h.01M18.5 14h.01',
  image: 'M4 5h16v14H4zM4 16l5-5 3 3 3-3 5 5M9 9.5h.01',
  shield: 'M12 3l7 2.5V11c0 5-3 8.5-7 10-4-1.5-7-5-7-10V5.5L12 3Zm-3.5 8.5 2.5 2.5 4.5-5',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v8M15 9.5c-.6-1-1.7-1.5-3-1.5-1.8 0-3 .9-3 2.2 0 3 6 1.6 6 4.1 0 1.3-1.3 2.2-3 2.2-1.4 0-2.6-.6-3.2-1.7',
  gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7a3 3 0 1 1 3-3c0 2-3 3-3 3Zm0 0a3 3 0 1 0-3-3c0 2 3 3 3 3Z',
  lantern: 'M10 3h4M12 3v3M8 8h8l1.5 10h-11L8 8Zm-1.5 10h11M12 11.5a2 2 0 1 0 0 .01M9 21h6',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0V4Zm0 1H4a3 3 0 0 0 3.5 3M17 5h3a3 3 0 0 1-3.5 3M12 14v3M8.5 20h7M10 17h4l.7 3H9.3L10 17Z',
};

export function badgeEmblemSvg(def: BadgeDef, size = 240): string {
  const style = CATEGORY_STYLE[def.category] ?? CATEGORY_STYLE['종합'];
  const frame = RARITY_FRAME[def.rarity] ?? RARITY_FRAME['일반'];
  const icon = ICON_PATHS[def.icon] ?? ICON_PATHS.star;
  const gid = `${def.key.replace(/[^a-z0-9]/g, '')}`;
  const pips = Math.min(5, 1 + (def.variant % 5));
  const pipDots = Array.from({ length: pips }, (_, i) =>
    `<circle cx="${104 + i * 16 - (pips - 1) * 8}" cy="204" r="4" fill="${frame.gem}"/>`).join('');
  const pattern = def.variant % 3 === 0
    ? '<path d="M40 190 200 40M25 160 170 25M70 215 215 70" stroke="#ffffff" stroke-opacity=".07" stroke-width="10"/>'
    : def.variant % 3 === 1
      ? '<circle cx="120" cy="118" r="72" fill="none" stroke="#ffffff" stroke-opacity=".10" stroke-width="2" stroke-dasharray="3 7"/>'
      : '<path d="M35 205h170M35 192h170" stroke="#ffffff" stroke-opacity=".08" stroke-width="5"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 240 240" role="img" aria-label="${def.name}">
<defs>
<linearGradient id="bg${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${style.from}"/><stop offset="1" stop-color="${style.to}"/></linearGradient>
<linearGradient id="fr${gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${frame.inner}"/><stop offset=".5" stop-color="${frame.outer}"/><stop offset="1" stop-color="${frame.inner}"/></linearGradient>
<radialGradient id="hl${gid}" cx=".35" cy=".25" r=".9"><stop offset="0" stop-color="#ffffff" stop-opacity=".28"/><stop offset=".55" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
</defs>
<rect x="14" y="14" width="212" height="212" rx="26" fill="url(#fr${gid})"/>
<rect x="24" y="24" width="192" height="192" rx="20" fill="#14171d"/>
<rect x="31" y="31" width="178" height="178" rx="16" fill="url(#bg${gid})"/>
${pattern}
<rect x="31" y="31" width="178" height="178" rx="16" fill="url(#hl${gid})"/>
<circle cx="120" cy="112" r="58" fill="#10131a" fill-opacity=".38" stroke="${style.accent}" stroke-opacity=".55" stroke-width="2"/>
<g transform="translate(72 64) scale(4)" fill="none" stroke="#ffffff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icon}"/></g>
<path d="M120 24l7 9-7 9-7-9 7-9Z" fill="${frame.gem}"/>
${pipDots}
</svg>`;
}
