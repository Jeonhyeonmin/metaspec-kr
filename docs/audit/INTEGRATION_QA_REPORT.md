# TASK 06 통합 QA 최종 보고서 (2026-12-17)

기준: main 35a5348 + 본 QA 수정. 실제 Gemini 초안 완주와 375px/1280px 시각 검증은 로그인 브라우저 검증으로 분리한다(미실행 항목으로 명시).

## 구현 완료 항목 (TASK 01~05)
- TASK 01 감사 문서 4종 (docs/audit/)
- TASK 02 Editorial Architecture: 에이전트 계약 모듈, Research Dossier, Editorial 판단·보류, 상태 매핑, 문서 3종, 마이그레이션 0013
- TASK 03 유형별 글쓰기 프롬프트 7종 + 관리자/수집기 실제 호출 연결
- TASK 04 Claim Registry 6종, Critical Editor 결정적 검사, 100점 품질 게이트 병행, 출처 조작 차단
- TASK 05 스팀 시계열 누적, /research/ 페이지, 데이터 저널리즘 프롬프트, 샘플 분석

## 테스트 결과 (실행함)
- JS: editorial contract, draft repair(30종+게이트+스크린샷 회귀), draft state, draft endpoint, fact-check repair, research core — 전부 통과
- Python unittest 25건 통과, 프롬프트 동기화 검사 통과
- npm run build 성공, Pagefind 161페이지 색인

## 시나리오 A~F (결정적 검사 실행)
- A 정상 뉴스: breaking_news/fast, proceed — 통과
- B 단일 출처·재료 없음: hard_hold, 보류 사유 기록 — 통과
- C 루머: category "rumor"가 유형 추론에서 누락되던 것을 발견해 수정, 근거 없는 주장은 UNVERIFIED — 수정 후 통과
- D 데이터 분석: data_analysis, 100점 게이트 85점 publish_candidate — 통과
- E 중복 주제: hold_recommendation은 사유로 기록되나 운영자 직접 요청 경로에서는 하드 보류 아님(설계 의도). 자동 수집 경로 보류 강제는 미완료
- F 반복 문체: 짧은 반복 문장(8자)이 탐지 임계값에 걸리지 않던 것을 발견해 수정, 반복 1건으로 보고 — 수정 후 통과

## 회귀 점검
- DB: 마이그레이션 0013 + 코드 자동 컬럼 생성으로 기존 DB 호환. 신규 DB 전체 구축은 감사에서 지적된 0012 문제로 미검증
- API 응답 형식, 프롬프트 호출 경로, SNS 연동 코드, 워크플로 4종(update-content, editorial-operations, sns-automation, ci) 존재 확인. SNS 실제 게시는 토큰 부재로 미검증
- 오류·재시도: 단계 머신 재개, stale 자동 정리, 모델 폴백 4종 테스트 통과

## 비용·성능
- 기사당 AI 호출: 조사·기획·작성·사실 검증·편집 5회 + 게이트 재작성 최대 2회 + 사실 검증 재호출. 모델 폴백은 실패 시에만 추가 호출
- 캐싱: 출처 재료와 단계 결과는 draft_state_json에 저장돼 재개 시 재호출 없음. 프롬프트 정적 부분 캐싱은 미적용

## 발견 문제와 수정
1. category "rumor" 유형 추론 누락 → 수정
2. 짧은 반복 문장 탐지 누락 → 임계값 조정, 중복 보고 방지

## 미완료 작업
- 실제 Gemini 초안 1건 완주(로그인 브라우저), 375px/1280px 시각 검증
- 자동 수집 경로에서 중복·보류 권고 강제, 신규 DB 마이그레이션 전체 검증
- SNS 실제 게시(토큰 필요), 스팀 크론·IndexNow·디스코드 워크플로(workflows 권한)
- 감사 P0: 유출 검증 자동 발행 하한, 사실 검증 자기 인용, 결정적 수리 패딩 — 부분 완화됐으나 전면 교체는 로드맵 1~2단계

## 향후 개선
- 프롬프트 단일화, 두 파이프라인 품질 기준 공유, 시계열 2회 이상 누적 후 추세 분석
