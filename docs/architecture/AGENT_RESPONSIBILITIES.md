# Agent Responsibilities

| 에이전트 | 책임 | 결과물 |
|---|---|---|
| Research | 최초 출처 확인, 관련 보도·공식 발표 수집, 사건일과 보도일 구분, 출처별 주장 정리 | Research Dossier: summary, key_facts, source_registry, event_timeline, unverified_claims |
| Planning (Editorial) | 작성 가치 평가, 중복 확인, 기사 유형 결정, 새로운 정보 정의, 핵심 논지, 보류 권고 | article_type, reader_value, editorial_value_score, hold_recommendation, outline |
| Writing | 유형별 모듈로 초안 작성, 출처와 주장 연결 | title, summary, body_markdown, article_type, category, tags, slug_en |
| Fact-check | 핵심 주장 교차 검증, 인용·숫자·날짜·인물·기업명 검증, 충돌 보도 확인 | Claim Registry: claims(registry_status 포함), verdict, issues |
| Critical Editor (Editing) | 구조·정보·AI 문체·제목 검수, 반복 제거, 논리 비약 탐지 | overall_score, factual/source/logical/redundancy/style issues, required_changes, publication_recommendation |
| Publication Gate | 35점 게이트와 100점 평가, 치명 오류 차단, 발행 가능 판단 | outcome, overall_score, score_breakdown_100, blockers |

Writer와 Critical Editor는 독립적이다. 편집 단계는 결정적 검사(`criticalReviewChecks`)를 AI 의견과 합쳐 반환한다.
