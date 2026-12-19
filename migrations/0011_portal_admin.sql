-- 관리자 캠페인·신고 처리 이력 (댓글 D1: metaspec-comments)
-- API도 CREATE TABLE IF NOT EXISTS와 열 추가로 보장하므로 수동 적용은 선택이다.
CREATE TABLE IF NOT EXISTS portal_admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_sub TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_portal_admin_actions_created
  ON portal_admin_actions(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_portal_reports_open
  ON portal_reports(status, target_type, target_id, id DESC);

-- 아래 ALTER는 0010 적용 뒤 한 번만 실행한다. 재실행하면 중복 열 오류가 난다.
ALTER TABLE portal_reports ADD COLUMN resolved_at TEXT;
ALTER TABLE portal_reports ADD COLUMN resolution TEXT;
ALTER TABLE portal_reports ADD COLUMN resolved_by TEXT;
ALTER TABLE portal_reports ADD COLUMN reporter_created_at TEXT;
ALTER TABLE portal_posts ADD COLUMN hidden_by TEXT;
ALTER TABLE portal_comments ADD COLUMN hidden_by TEXT;
ALTER TABLE campaigns ADD COLUMN updated_at TEXT;
