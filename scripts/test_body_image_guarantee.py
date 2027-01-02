"""본문 이미지 0장 근본 수정 회귀 테스트 (2027-01-02).

통과 후보가 있으면 어떤 본문 구조에서도 본문 이미지가 최소
1장 들어가고, 게이트는 대표 이미지만 있는 기사를 막는다.
"""
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from image_pipeline import assign_images  # noqa: E402
from post_rules import validate_article  # noqa: E402

CANDS = [
    {
        "url": f"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_{i}.1920x1080.jpg",
        "caption_ko": f"공식 스크린샷 장면 {i}",
        "alt_ko": f"공식 스크린샷 장면 {i}",
        "quality_score": 8,
        "scene_type": scene,
        "source_name": "Steam 공식 스토어",
    }
    for i, scene in enumerate(["combat", "environment", "character", "ui_system"])
]

CASES = {
    "소제목 없음": "첫 문단이다. 내용이 있다.\n\n둘째 문단이다.\n\n셋째 문단이다.",
    "문단 1개": "단신 본문 한 문단만 있다. 기간과 보상을 적었다.",
    "H3만": "도입 문단.\n\n### 첫 소제목\n\n본문 문단이다.\n\n### 둘째 소제목\n\n다른 문단이다.",
    "소제목 1개": "도입.\n\n## 유일한 소제목\n\n본문 문단이다.",
    "표만": "도입.\n\n## 사양\n\n| 항목 | 값 |\n|---|---|\n| 가격 | 100원 |",
    "리스트만": "## 변경점\n\n- 첫 항목\n- 둘째 항목",
    "중복 소제목": "## 같은 제목\n\n첫 문단 전투 장면.\n\n## 같은 제목\n\n둘째 문단 환경 배경.",
    "빈 섹션": "## 빈 섹션\n\n## 다음 섹션\n\n문단이다.",
    "출처 섹션만 뒤에": "본문 문단이다.\n\n## 출처\n\n- [공식](https://store.steampowered.com/app/1/)",
    "단신": "워 썬더(War Thunder) 이벤트가 열린다. 기간은 2027년 1월 8일까지다.",
}

for name, body in CASES.items():
    out, picks = assign_images(body, CANDS)
    count = len(re.findall(r"!\[", out))
    assert count >= 2, f"{name}: 본문 이미지 {count}장\n{out}"
    assert picks and all(p["inserted"] for p in picks), f"{name}: picks 기록과 실제 삽입 불일치"
    assert "이미지 출처: Steam 공식 스토어" in out, f"{name}: 출처 표기 없음"

# 대표 이미지와 겹치는 후보는 본문에 재사용하지 않는다.
out, picks = assign_images("문단이다.\n\n둘째 문단이다.", CANDS, hero_url=CANDS[0]["url"])
assert CANDS[0]["url"] not in out and picks, "대표 이미지 중복"

# 게이트: 대표 이미지만 있고 본문 0장이면 막힌다.
result = validate_article(
    category="게임 소식",
    title="테스트 게임 업데이트 안내와 일정 정리",
    body="## 소제목\n\n" + "본문 문장이다. " * 400,
    description="테스트 게임 업데이트 일정과 내용을 정리한 기사 설명이다. 충분히 길게 쓴다.",
    tags=["테스트", "게임", "업데이트"],
    cover_image=CANDS[0]["url"],
    play_memo=True,
)
assert any(v.code == "image_count" for v in result.violations), result.describe()

# 대표 이미지의 크기 변형(ss_x.jpg 대 ss_x.1920x1080.jpg)도 중복이다.
hero_variant = CANDS[0]["url"].replace(".1920x1080.jpg", ".jpg")
out, picks = assign_images("문단이다.\n\n둘째 문단이다.", CANDS, hero_url=hero_variant)
assert CANDS[0]["url"] not in out and picks, "대표 이미지 크기 변형 중복"

print("test_body_image_guarantee ok")
