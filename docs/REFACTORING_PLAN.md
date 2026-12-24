# Refactoring Plan (2026-12-25)

## 완료

- Phase 1 진단: EDITORIAL_SYSTEM_DIAGNOSIS.md, ROOT_CAUSE_ANALYSIS.md, 본 문서
- Phase 2 Research: 원문 추출 개선(article/main 우선, nav·header·footer 제거), Research Dossier 스키마(buildResearchDossier·assessResearchDossier, 사실마다 source_id), 자료 부족 시 작성 전 보류(research_insufficient)
- Phase 3 생성: ARTICLE_PLANNING_PROMPT.md, 분량 규칙 전문 주입, LONGFORM 충돌 제거, 옛 분량 지시 교체, 기사 유형별 모듈 유지
- Phase 4 편집·품질: QUALITY_CONTROL_PROMPT.md, 품질 점수 사실25·정보20·논리15·문체15·가독성10·맥락10·SEO5, 80점 통과, 치명 오류 탈락 유지, 분량 게이트(post-rules-v2)
- Phase 5 통합: 관리자·수집기 정책 일치(같은 전문 문서 주입), 12개 주제 전후 평가 스크립트와 보고서

## 남음

- 라이브 Gemini로 동일 원자료 모델별 비교(할당량·비용 때문에 미실행)
- 수집기 경로 원문 본문 추출(RSS 요약만 쓰는 경로에 Dossier 기준 적용 여부 결정 필요)
- claim_evidence.source_id 채우기와 보충 claim 근거 연결 개선
- 새 파이프라인으로 실제 후보 1건 수집부터 검수 대기까지 끝단 검증
