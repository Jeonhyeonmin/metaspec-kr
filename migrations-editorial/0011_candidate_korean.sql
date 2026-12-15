-- 기사 후보 한국어 제목·요약, 분석 각도, 교차 출처 수
ALTER TABLE article_candidates ADD COLUMN title_ko TEXT;
ALTER TABLE article_candidates ADD COLUMN summary_ko TEXT;
ALTER TABLE article_candidates ADD COLUMN analysis_angle TEXT;
ALTER TABLE article_candidates ADD COLUMN cross_source_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE article_candidates ADD COLUMN cross_sources_json TEXT;
