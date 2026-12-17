# Article Data Contract

에이전트 간 데이터는 구조화된 JSON으로 주고받는다. 스키마 원본은 `functions/api/admin/agents/_definitions.ts`, 계약 상수는 `_editorial-contract.js`다.

- article_id: `articles.id`
- article_type: breaking_news, industry_analysis, data_analysis, game_technology, review_buying_guide, rumor_verification, opinion_editorial 중 하나. `articles.article_type`에 저장한다.
- research_dossier: summary, key_facts, unknowns, angles, source_registry, event_timeline, unverified_claims
- sources: title, url, publisher, reliability. 등록 출처는 `article_sources`에 남는다.
- claims: claim_id, claim_text, claim_type, source_id(근거 URL), evidence, verification_status(기존 DB enum), registry_status(VERIFIED, PARTIALLY_VERIFIED, REPORTED, DISPUTED, UNVERIFIED, FALSE), confidence, notes. `claims.registry_status`와 `claims.notes`에 저장한다.
- editorial_angle: planning.angle과 reader_value
- article_outline: planning.outline
- article_draft: writing 출력 전체
- editing_feedback: Critical Editor의 issues, required_changes, overall_score, publication_recommendation
- quality_score: 35점 게이트 total_score와 100점 overall_score를 병행한다. 85점 이상 발행 후보, 70~84점 수정 후 재검수, 70점 미만 재작성 또는 폐기 권고. 출처 조작, 허위 인용, 핵심 사실 오류, 근거 없는 핵심 수치는 점수와 무관하게 차단한다.
- publication_status: 기존 articles.status와 editorial_state를 함께 본다.
