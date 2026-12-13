# Automation Operations & Optimization (7단계)

정기 수집, 중복 감지, 재시도, 비용 기록, 운영 지표와 안정성 장치를 추가했습니다. 자동화는 후보 수집과 초안·검증까지만 수행하고, 최종 발행 권한은 admin 운영자에게만 있습니다. 크론 시크릿으로는 수집만 가능하고 발행 API를 호출할 수 없습니다.

## 정기 수집

- `.github/workflows/editorial-operations.yml`이 6시간마다(30분 오프셋) `POST /api/admin/operations`의 `collect` 액션을 호출합니다. 기존 독자 콘텐츠 수집 워크플로(`update-content.yml`)는 변경하지 않았습니다.
- 인증: Cloudflare Pages 환경변수와 GitHub Secrets에 같은 `OPS_CRON_SECRET`를 설정하세요. 없으면 워크플로는 건너뛰고, 관리자 화면에 안내가 표시됩니다.
- 수집 대상은 `sources` 테이블의 활성 RSS 피드입니다. 관리자 Operations 화면에서 출처를 추가할 수 있습니다.

## 중복 감지

- URL 정규화(추적 파라미터 제거, 호스트 소문자, 끝 슬래시 제거) 후 `canonical_url` 대조
- 제목+URL 해시(`content_hash`) 대조
- 제목 토큰 자카드 유사도 0.85 이상이면 중복으로 차단
- `dedupe_scan` 액션으로 기존 후보의 중복 그룹을 조회할 수 있습니다 (삭제하지 않고 보고만 합니다).

## 재시도와 안정성

- 피드 수집은 최대 3회, 지수 백오프로 재시도합니다. 4xx(429 제외)는 재시도하지 않습니다.
- 같은 시간대 수집은 멱등 키로 중복 실행을 막습니다.
- 최근 1시간 수집 실패 3회 이상이면 회로 차단기가 자동 수집을 중단합니다 (`force`로 운영자 재시도 가능).
- 실패한 에이전트 실행은 Operations 화면에서 재시도할 수 있으며, 최대 3회까지만 허용됩니다.

## 비용 기록

- 실제 AI 실행 시 `cost_records`에 토큰 사용량이 기록됩니다 (`migrations-editorial/0005_ops_and_cost.sql`).
- 비용 추정은 환경변수 `GEMINI_INPUT_COST_PER_1M`, `GEMINI_OUTPUT_COST_PER_1M`(100만 토큰당 USD)로 계산합니다. 설정하지 않으면 토큰만 기록하고 비용은 0으로 표시됩니다.

## 운영 지표

`GET /api/admin/operations`와 `/admin/operations/` 화면에서 후보·기사·검수 대기·발행 수, 활성 피드, 에이전트 성공률, 누적 수집·중복 차단·실패, AI 토큰·추정 비용, 에이전트별 비용, 최근 운영 실행과 실패를 확인할 수 있습니다.
