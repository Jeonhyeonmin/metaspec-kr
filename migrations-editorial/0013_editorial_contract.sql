-- TASK 02·03·04 Editorial Contract: 기사 유형, 파이프라인 상태, Claim Registry.
-- 코드(ensureEditorialColumns)도 같은 컬럼을 자동 생성하므로, 이 파일은
-- 운영 DB에 명시 적용할 때 쓰는 기록이다. 이미 있으면 오류가 나므로
-- 적용 전 컬럼 존재 여부를 확인한다.
ALTER TABLE articles ADD COLUMN article_type TEXT;
ALTER TABLE articles ADD COLUMN editorial_state TEXT;
ALTER TABLE claims ADD COLUMN registry_status TEXT;
ALTER TABLE claims ADD COLUMN notes TEXT;
CREATE INDEX IF NOT EXISTS idx_articles_article_type ON articles(article_type, status);
CREATE INDEX IF NOT EXISTS idx_claims_registry_status ON claims(registry_status);
