-- 뱃지 DB: 뱃지 정의 카탈로그 + 회원 획득 기록 (댓글 D1)
-- API(syncMemberGrowth)도 같은 표를 만들고 시드하므로 수동 적용은 선택이다.
-- 메달 이미지는 functions/badges/[key].ts가 /badges/<badge_key>.webp로 서빙한다.

CREATE TABLE IF NOT EXISTS badge_catalog (
  badge_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  condition TEXT NOT NULL,
  image_path TEXT NOT NULL,
  rarity TEXT NOT NULL DEFAULT '일반',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS member_badges (
  user_id TEXT NOT NULL,
  badge_key TEXT NOT NULL,
  earned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, badge_key)
);
CREATE INDEX IF NOT EXISTS idx_member_badges_key ON member_badges(badge_key);

INSERT INTO badge_catalog (badge_key, name, condition, image_path, rarity, sort_order) VALUES
  ('open_member', '오픈 멤버', '메타스펙에 가입하기', '/badges/open_member.webp', '일반', 1),
  ('first_post', '첫 글 작성', '게시글 1개 이상 작성', '/badges/first_post.webp', '일반', 2),
  ('first_comment', '첫 댓글', '댓글 1개 이상 작성', '/badges/first_comment.webp', '일반', 3),
  ('popular_start', '인기 시작', '추천 1개 이상 받기', '/badges/popular_start.webp', '희귀', 4),
  ('taste_open', '취향 공개', '관심 게임 1개 이상 등록', '/badges/taste_open.webp', '일반', 5),
  ('intro_master', '자기소개 마스터', '게이머 3문 3답 전부 작성', '/badges/intro_master.webp', '희귀', 6),
  ('social', '소통왕', '댓글 10개 이상 또는 방명록 교류 3건 이상', '/badges/social.webp', '영웅', 7),
  ('veteran_writer', '베테랑 리뷰어', '게시글 5개 이상 작성', '/badges/veteran_writer.webp', '영웅', 8)
ON CONFLICT(badge_key) DO UPDATE SET
  name = excluded.name, condition = excluded.condition,
  image_path = excluded.image_path, rarity = excluded.rarity,
  sort_order = excluded.sort_order, is_active = 1,
  updated_at = datetime('now');
