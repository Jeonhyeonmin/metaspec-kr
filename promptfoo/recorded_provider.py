"""Promptfoo 기록 응답 프로바이더.

실제 모델을 호출하지 않고, 테스트 케이스 vars.recorded_output을 그대로
돌려준다. Gemini 한도를 먹지 않는 기본 평가 경로다.
실제 모델 평가는 promptfoo/promptfooconfig.live.yaml로 주 1회만 돌린다.
"""


def call_api(prompt, options, context):
    vars_ = (context or {}).get("vars") or {}
    return {"output": vars_.get("recorded_output", "")}
