# Top 5 1단계: 게이트 회귀 픽스처와 Promptfoo

## 구성

- `scripts/fixtures/gate_regressions.json`: 실제 실패 사례 픽스처 11건.
  마블 라이벌즈 기사 60 게이트 오탐, War Thunder 단신 확장, 본문 이미지 0장,
  메타 문장, 제목 카테고리 접미사, 근거 없는 데이터 주장, 수치 있는 집계 통과,
  핵심 대상 본문 미등장, 플랫폼명만 잡힌 subject, 이미지 출처 불일치, 정상 기사 통과.
- `scripts/test_gate_regressions.py`: 픽스처를 결정적 게이트(post_rules)로 검증한다.
- `scripts/baseline_report.py`와 `docs/top5-baseline-2027-01-02.md`: 0단계 기준선.
  실제 기록만 읽고, 기록 없는 항목은 없다고 적는다.
- `promptfoo/`: 작성 결과 검증. 기본 평가는 기록된 응답만 써서 실제 모델을
  호출하지 않는다. 실제 모델 평가는 `promptfooconfig.live.yaml`로 주 1회만
  수동 실행한다. 3시간 발행마다 돌리지 않는다.

## CI 연결

GitHub 앱 Workflows 권한 부재로 워크플로 파일 푸시가 막힐 수 있어,
새 워크플로를 만들지 않고 기존 워크플로와 빌드가 이미 부르는
`scripts/validate_posts.py` 안에서 픽스처 테스트를 함께 돌린다.
픽스처가 실패하면 validate_posts가 실패해 반영과 배포가 막힌다.

## 실행

```bash
python3 scripts/test_gate_regressions.py
python3 scripts/baseline_report.py docs/top5-baseline-2027-01-02.md
npx promptfoo eval -c promptfoo/promptfooconfig.yaml
```

프롬프트는 늘리지 않는다. 규칙은 입력 구조와 코드로 강제하고,
이 단계는 그 규칙이 깨지지 않는지 감시만 한다.
