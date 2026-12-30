#!/usr/bin/env python3
"""Python 자동 발행 이미지 파이프라인 단위 테스트."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from image_pipeline import apply_quality_gate, assign_images, filter_candidates, pick_hero, select_vlm_candidates


def cand(url, **kw):
    return {"url": url, "source_name": "Steam 공식 스토어", "kind": "steam_screenshot", **kw}


def main():
    kept, rejected = filter_candidates([
        cand("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_a.1920x1080.jpg"),
        cand("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/ss_b.avif"),
        cand("https://example.com/game-shot.jpg", kind="rss"),
        cand("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/icon.jpg"),
        cand("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/shadow-adventure.jpg"),
        cand("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/capsule.jpg", kind="steam_capsule"),
    ])
    assert len(kept) == 2, kept
    reasons = {r["reason"] for r in rejected}
    assert "undecodable_format:avif" in reasons, reasons
    assert "not_official_source" in reasons, reasons
    assert "blocked_token" in reasons, reasons
    assert "too_small:616" in reasons, reasons

    many = [cand(f"https://shared.akamai.steamstatic.com/a/{i}.jpg") for i in range(20)]
    selected = select_vlm_candidates(many, 8)
    assert len(selected) == 8 and selected[0] is many[0] and selected[-1] is many[-1]

    tagged = [
        cand("https://shared.akamai.steamstatic.com/a/1.jpg", scene_type="combat", quality_score=8,
             caption_ko="캐릭터가 적과 전투를 벌이는 장면", alt_ko="캐릭터가 적과 전투를 벌이는 장면",
             suitability={"article": 8, "hero": 5}),
        cand("https://shared.akamai.steamstatic.com/a/2.jpg", scene_type="irrelevant", quality_score=9,
             caption_ko="무관한 장면", alt_ko="무관한 장면", suitability={"article": 9, "hero": 9}),
        cand("https://shared.akamai.steamstatic.com/a/3.jpg", scene_type="environment", quality_score=5,
             caption_ko="넓은 배경이 보이는 장면", alt_ko="넓은 배경이 보이는 장면",
             suitability={"article": 5, "hero": 4}),
        cand("https://shared.akamai.steamstatic.com/a/4.jpg", scene_type="key_art", quality_score=9,
             caption_ko="주인공이 서 있는 대표 아트워크", alt_ko="주인공이 서 있는 대표 아트워크",
             suitability={"article": 8, "hero": 9}),
    ]
    passed, dropped = apply_quality_gate(tagged)
    assert [c["scene_type"] for c in passed] == ["combat", "key_art"], passed
    assert len(dropped) == 2
    assert pick_hero(passed)["scene_type"] == "key_art"

    body = """도입 문단이다.

## 전투 시스템
전투와 보스 공략이 핵심이다. 캐릭터가 적과 전투를 벌이는 장면이 중요하다.

## 세계와 배경
환경과 배경, 맵 탐험이 넓어졌다. 넓은 배경이 보이는 장면이 이를 보여준다.

## 출처
- [Steam](https://store.steampowered.com/app/1/)
"""
    pool = [
        {**tagged[0]},
        cand("https://shared.akamai.steamstatic.com/a/5.jpg", scene_type="environment", quality_score=8,
             caption_ko="넓은 배경이 보이는 장면", alt_ko="넓은 배경이 보이는 장면",
             suitability={"article": 8, "hero": 5}),
    ]
    new_body, picks = assign_images(body, pool, hero_url=tagged[3]["url"])
    assert len(picks) == 2, picks
    assert [p["scene_type"] for p in picks] == ["combat", "environment"], picks
    assert new_body.count("![") == 2
    assert "이미지 출처: Steam 공식 스토어" in new_body
    assert tagged[3]["url"] not in new_body

    print("test_image_pipeline_py ok")


if __name__ == "__main__":
    main()
