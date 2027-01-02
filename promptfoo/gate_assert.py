"""Promptfoo assertion: 기록된 작성 응답이 게이트 규칙을 어기는지 본다.

프롬프트를 늘리지 않는다. 규칙은 코드(post_rules)로 강제하고,
여기서는 작성 결과가 그 규칙을 지켰는지만 판정한다.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
from post_rules import validate_article  # noqa: E402


def get_assert(output, context):
    vars_ = (context or {}).get("vars") or {}
    result = validate_article(
        category=vars_.get("category", "게임 소식"),
        title=vars_.get("title", ""),
        body=output,
        description=vars_.get("description", "설명이다."),
        subject=vars_.get("subject", ""),
        article_format=vars_.get("article_format"),
    )
    codes = [v.code for v in result.violations]
    banned = vars_.get("banned_codes") or []
    hit = [c for c in banned if c in codes]
    if hit:
        return {"pass": False, "score": 0, "reason": f"게이트 위반 코드: {hit}"}
    return {"pass": True, "score": 1, "reason": "금지 코드 없음"}
