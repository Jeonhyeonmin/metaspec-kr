# Promptfoo 평가 기록 2027-01-02

## 기록 응답 평가

- 실행: `npx promptfoo eval -c promptfoo/promptfooconfig.yaml --no-cache`
- 결과: 21 passed, 0 failed, 0 errors (케이스 3건, Promptfoo 0.128.0)

## 실제 모델 평가 시도

- 실행: `npx promptfoo eval -c promptfoo/promptfooconfig.live.yaml --no-cache`
- 결과: 실행 불가. `Missing GEMINI_API_KEY (google:gemini-3.5-flash-lite)`
- 원인: Gemini 키는 GitHub Secrets와 Cloudflare 환경변수에만 있고, 이 로컬 실행 환경에는 없다. 키 값을 꺼내 오는 경로는 만들지 않는다.
- 모델 호출은 0건이라 Gemini 한도는 쓰지 않았다.

## 이번에 고친 구성

- Promptfoo 구글 프로바이더 기본 환경변수는 `GOOGLE_API_KEY`라 기존 비밀값 이름 `GEMINI_API_KEY`와 어긋났다. `apiKeyEnvar: GEMINI_API_KEY`로 맞췄다.
- 라이브 케이스를 `promptfoo/tests.live.json`으로 분리했다. 제목만 주는 평가에서 모델은 공식 이미지를 만들 수 없어, `image_count`와 `image_source_mismatch`를 금지 코드에 남기면 이미지 URL을 지어내야만 통과한다. 라이브 금지 코드에서 두 개를 뺐다. 기록 응답 케이스는 그대로다.
- 라이브 프롬프트에 핵심 대상 명시와 메타 문장, 근거 수치 없는 데이터 주장 금지 한 줄을 넣었다. 운영 작성 프롬프트는 건드리지 않았다.

## 다음 실행 조건

아래 중 하나가 갖춰지면 같은 명령으로 1회 실행한다. 케이스 3건, `gemini-3.5-flash-lite`라 한도 부담은 작다.

1. 로컬 실행 환경에 `GEMINI_API_KEY`를 보안 입력으로 등록한다.
2. GitHub Actions에 수동 실행 워크플로를 추가할 수 있게 Workflows 권한을 연다. 그 경우 저장소 Secrets의 키를 그대로 쓴다.

3시간 발행마다 돌리지 않는다. 주 1회 수동 실행만 한다.
