-- 캠페인당 활성 추첨(frozen/drawn)은 하나만 허용한다. 동시 동결 경합 방지.
CREATE UNIQUE INDEX IF NOT EXISTS idx_campaign_draws_active
  ON campaign_draws(campaign_id) WHERE status IN ('frozen','drawn');
