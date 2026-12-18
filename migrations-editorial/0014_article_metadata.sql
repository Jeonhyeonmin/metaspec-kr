-- 게시물 데이터 기능(frontmatter 위젯) 메타데이터.
-- metrics·appId·priceKrw·steamPositiveRate·poll 등을 JSON으로 저장하고
-- 발행 때 frontmatter로 그대로 내보낸다. 런타임 ensure도 함께 둔다.
ALTER TABLE articles ADD COLUMN metadata_json TEXT;
