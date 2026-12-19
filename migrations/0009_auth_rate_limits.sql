-- 회원 인증 속도 제한 카운터. 키는 HMAC 해시만 저장하고 원문 IP·이메일은 넣지 않는다.
-- 서버 코드가 없을 때 만들기도 하지만, 운영 적용은 이 마이그레이션으로 한다.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
