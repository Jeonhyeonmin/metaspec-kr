# Editorial System Diagnosis (2026-12-25)

## 실제 생성 경로

관리자 파이프라인: 후보 수집(operations) → `gatherMaterial`(원문 최대 4곳 fetch, `extractText` 추출) → research → planning → writing → fact_check → editing → 품질 게이트(35점 + 100점 + post-rules-v2) → 검수 대기 → 운영자 승인 → 발행. 단계마다 `draft_state_json`에 저장해 재개한다.

수집기 경로: `scripts/fetch_and_parse.py`가 RSS·스팀 자료로 생성·교정하고 게이트(`scripts/post_rules.py`)를 통과한 기사만 Markdown으로 쓴다. GitHub Actions 6시간 주기.

## 모델

초안 1순위 gemini-4-hydrogen(무료 하루 약 20회), 폴백 gemini-3.8-flash → 3.6-flash → 3.5-flash-lite → 3.1-flash-lite. 503 시 재시도와 순서 회전이 있다. 모델별 품질 비교는 라이브 호출 비용·할당량 때문에 이번 재구축에서 실행하지 못했고, 평가 구조(결정적 점수 + 분량·반복 측정)만 마련했다.

## 프롬프트 호출 관계

- 관리자: MASTER_EDITORIAL_SEO_V3 전문 + ARTICLE_LENGTH_DENSITY 전문 + EDITORIAL_RULES 상수 + 유형 모듈(_editorial-contract.js ARTICLE_TYPES, 원본 docs/prompts/writing/*.md)
- 수집기: MASTER_EDITORIAL_SEO_V3 + ARTICLE_LENGTH_DENSITY + EDITORIAL_GUIDELINES + WRITING_PROMPT + RUMOR_PROMPT + 유형 모듈을 파일에서 직접 읽는다.
- 동기화는 scripts/check_prompt_sync.py가 전문 원문 일치와 핵심 문구를 검사한다.

## 발견한 문제

1. LONGFORM_EDITORIAL_PROMPT가 1,800~2,500자와 고정 섹션(데이터로 본 차이·독자 판단)을 강제해 새 분량 규칙·구조 비강제와 충돌했다. 수집기 주입에서 제거하고 폐기 표시했다.
2. 재작성 지시에 옛 분량(소식 1,950~2,300자 등)이 남아 있었다. 3,000자 이상(상한 없음)로 교체했다.
3. Research key_facts가 문자열 배열이라 사실-출처 연결이 없었다. verified_facts(fact+source_url)와 Research Dossier(source_id 연결)로 교체했다.
4. 원문 추출이 내비게이션·헤더·푸터를 포함해 재료 길이가 부풀었다. article/main 우선 추출과 nav/header/footer/aside 제거를 넣었다.
5. 자료 부족 보류가 재료와 사실이 모두 없을 때만 발동했다. Dossier 평가(추출 출처·총 추출량·연결 사실 수)로 작성 전 보류한다.
6. 품질 점수 항목이 분석 깊이 중심이라 정보 충실도·가독성·맥락·SEO가 분리되지 않았다. 사실25·정보20·논리15·문체15·가독성10·맥락10·SEO5로 교체했다.
7. 기존 발행 기사 12편 평가에서 본문 평균 1,717자, 목표(3,000자 이상(상한 없음)) 충족 3/12로 분량 부족이 구조적 문제임을 확인했다(scripts/evaluate_editorial_engine.mjs).
