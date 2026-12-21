-- 배지 도감 확장: 카테고리·설명·경험치·아이콘 열 추가.
-- 카탈로그 316종 시드는 API(syncMemberGrowth)가 개수·형식을 보고 다시 넣으므로
-- 이 마이그레이션은 열 추가만 담당한다. 기존 획득 기록은 건드리지 않는다.
ALTER TABLE badge_catalog ADD COLUMN category TEXT NOT NULL DEFAULT '종합';
ALTER TABLE badge_catalog ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE badge_catalog ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE badge_catalog ADD COLUMN icon TEXT NOT NULL DEFAULT 'star';
