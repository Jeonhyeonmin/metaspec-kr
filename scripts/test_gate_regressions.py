"""1단계 게이트 회귀 픽스처 테스트.

실제 실패 사례(scripts/fixtures/gate_regressions.json)가 게이트에서
기대대로 차단되거나 통과하는지 검증한다. CI(validate_posts.py 경유)와
로컬에서 같은 명령으로 돈다.

실행: python3 scripts/test_gate_regressions.py
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from post_rules import validate_article  # noqa: E402


def build_body(case):
    body = case["body_repeat"] * case.get("body_repeat_count", 200)
    host = case.get("image_host", "shared.akamai.steamstatic.com")
    for i in range(case.get("images", 0)):
        body += (
            f"\n\n![장면 스크린샷 {i}](https://{host}/img{i}.jpg)"
            f"\n*장면. 이미지 출처: {case.get('caption_source', 'Steam 공식 스토어')}*"
        )
    body += case.get("body_extra", "")
    return body


def main():
    data = json.loads((ROOT / "scripts/fixtures/gate_regressions.json").read_text(encoding="utf-8"))
    failed = []
    for case in data["cases"]:
        result = validate_article(
            category=case.get("category", "게임 소식"),
            title=case["title"],
            body=build_body(case),
            description=case.get("description", "설명이다."),
            subject=case.get("subject", ""),
            article_format=case.get("article_format"),
            source_text=case.get("source_text"),
            image_subjects=(
                {f"https://{case.get('image_host', 'shared.akamai.steamstatic.com')}/img{i}.jpg": case["image_subject"]
                 for i in range(case.get("images", 0))}
                if case.get("image_subject") else None
            ),
            source_subject_text=case.get("source_subject_text", ""),
        )
        codes = [v.code for v in result.violations]
        for code in case.get("expect_include", []):
            if code not in codes:
                failed.append(f"{case['name']}: {code} 차단이 없음 (실제 {codes})")
        for code in case.get("expect_exclude", []):
            if code in codes:
                failed.append(f"{case['name']}: {code} 오탐 차단 (실제 {codes})")
    if failed:
        print("게이트 회귀 픽스처 실패:")
        for f in failed:
            print(" -", f)
        sys.exit(1)
    print(f"gate regressions ok ({len(data['cases'])} cases)")


if __name__ == "__main__":
    main()
