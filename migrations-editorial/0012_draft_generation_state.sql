-- 초안 생성 단계 상태. 코드의 ensureCandidateColumns도 같은 컬럼을
-- 자동 생성하므로, 이 마이그레이션은 명시적 기록과 수동 정리용이다.
ALTER TABLE article_candidates ADD COLUMN draft_status TEXT;
ALTER TABLE article_candidates ADD COLUMN draft_stage TEXT;
ALTER TABLE article_candidates ADD COLUMN draft_heartbeat_at TEXT;
ALTER TABLE article_candidates ADD COLUMN draft_attempt_id TEXT;
ALTER TABLE article_candidates ADD COLUMN draft_state_json TEXT;

-- 이미 generating으로 굳은 기존 항목 정리(heartbeat 기준 180초 초과).
-- draft_state_json은 지우지 않아 재시도 시 마지막 완료 단계부터 재개된다.
UPDATE article_candidates
SET draft_status = 'failed',
    draft_error = '초안 생성이 시간 초과로 중단됐습니다. ''기사 초안 다시 만들기''를 누르면 마지막 완료 단계부터 이어서 생성합니다.',
    draft_heartbeat_at = NULL,
    draft_attempt_id = NULL,
    updated_at = CURRENT_TIMESTAMP
WHERE draft_started_at IS NOT NULL
  AND (draft_status = 'generating' OR draft_status IS NULL)
  AND draft_error IS NULL
  AND COALESCE(draft_heartbeat_at, draft_started_at) < datetime('now', '-180 seconds');
