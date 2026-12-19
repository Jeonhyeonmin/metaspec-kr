#!/usr/bin/env python3
"""한국 App Store 게임 순위에서 모바일 게임을 수집한다.

원천은 Apple 공개 RSS(한국 매출·무료 게임 순위)와 iTunes Lookup(한국·미국
상점 메타데이터)뿐이다. 응답에 없는 이름·날짜·평점은 만들지 않는다.
Google Play는 공개 순위 API가 없어 임의 스크래핑으로 채우지 않는다.
"""
from __future__ import annotations

import json
import re
import sys
import urllib.parse
import urllib.request

UA = {"User-Agent": "MetaSpecBot/1.0 (+https://metaspecdaily.com)"}
CHARTS = ("topgrossingapplications", "topfreeapplications")


def get_json(url: str, timeout: int = 30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def norm(value: str) -> str:
    return re.sub(r"[^a-z0-9가-힣]", "", (value or "").lower())


def slugify(name: str, app_id: int) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    generic = {"rpg", "game", "mobile", "online", "idle", "story"}
    return slug if len(slug) >= 3 and not slug.isdigit() and slug not in generic else f"mobile-{app_id}"


def chart_entries() -> dict[int, dict]:
    """한국 게임 매출·무료 순위 100위씩. 순위는 배열 위치다."""
    found: dict[int, dict] = {}
    for chart in CHARTS:
        url = f"https://itunes.apple.com/kr/rss/{chart}/limit=100/genre=6014/json"
        try:
            payload = get_json(url)
        except Exception as exc:  # 한 차트 실패해도 나머지로 계속
            print(f"App Store {chart} 건너뜀: {exc}", file=sys.stderr)
            continue
        entries = (payload.get("feed") or {}).get("entry") or []
        if isinstance(entries, dict):
            entries = [entries]
        for rank, entry in enumerate(entries, 1):
            attrs = ((entry.get("id") or {}).get("attributes") or {})
            try:
                app_id = int(attrs.get("im:id"))
            except (TypeError, ValueError):
                continue
            item = found.setdefault(app_id, {"appStoreId": app_id, "ranks": {}})
            item["ranks"]["grossing" if "grossing" in chart else "free"] = rank
            item.setdefault("chartName", ((entry.get("im:name") or {}).get("label") or "").strip())
    return found


def lookup(ids: list[int], country: str) -> dict[int, dict]:
    out: dict[int, dict] = {}
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        url = "https://itunes.apple.com/lookup?" + urllib.parse.urlencode(
            {"id": ",".join(map(str, chunk)), "country": country, "entity": "software"})
        try:
            payload = get_json(url)
        except Exception as exc:
            print(f"iTunes lookup {country} 건너뜀: {exc}", file=sys.stderr)
            continue
        for row in payload.get("results") or []:
            if row.get("trackId"):
                out[int(row["trackId"])] = row
    return out


# 국내 통용 줄임말. 검색 별칭으로만 쓰고 공식 명칭처럼 표시하지 않는다.
EXTRA_ALIASES = {
    "리니지m": ["리니지엠", "린엠", "Lineage M"],
    "리니지2m": ["리니지2엠", "린2엠", "Lineage2M"],
    "리니지w": ["리니지더블유", "Lineage W"],
    "원신": ["Genshin Impact", "겐신"],
    "붕괴스타레일": ["스타레일", "Honkai Star Rail", "붕스"],
    "젠레스존제로": ["젠존제", "Zenless Zone Zero", "ZZZ"],
    "블루아카이브": ["블아", "Blue Archive"],
    "승리의여신니케": ["니케", "NIKKE", "Goddess of Victory Nikke"],
    "명조워더링웨이브": ["명조", "Wuthering Waves"],
    "로블록스": ["Roblox"],
    "배틀그라운드모바일": ["배그모바일", "모배", "PUBG Mobile"],
    "쿠키런킹덤": ["쿠킹덤", "Cookie Run Kingdom"],
    "메이플키우기": ["MapleStory Idle RPG", "메키"],
    "던전앤파이터모바일": ["던파모바일", "DNF Mobile"],
    "fc모바일": ["FC Mobile", "피파모바일"],
}


def mobile_games() -> list[dict]:
    charts = chart_entries()
    if not charts:
        return []
    ids = list(charts)
    kr = lookup(ids, "kr")
    us = lookup(ids, "us")
    games = []
    for app_id, chart in charts.items():
        row = kr.get(app_id)
        if not row:
            continue
        name_kr = re.sub(r"\s*\(\d+\)\s*$", "", (row.get("trackName") or chart.get("chartName") or "").strip())
        if not name_kr:
            continue
        name_en = ((us.get(app_id) or {}).get("trackName") or "").strip()
        # 대표 이름은 영어 상점명, 없으면 한국 상점명. 한국어 이름은 따로 둔다.
        name = name_en or name_kr
        aliases = []
        for value in [name_kr, name_en, *EXTRA_ALIASES.get(norm(name_kr), [])]:
            value = (value or "").strip()
            if value and value != name and value not in aliases:
                aliases.append(value)
        genres = [g for g in (row.get("genres") or []) if g and g != "게임"]
        rating = row.get("averageUserRating")
        # 한국 전용 배틀그라운드 모바일은 PC판과 다른 게임이라 허브를 분리한다.
        if row.get("bundleId") == "com.pubg.krmobile":
            name, name_kr, name_en = "PUBG Mobile", "배틀그라운드 모바일", "PUBG Mobile"
            aliases = ["배틀그라운드 모바일", "배그모바일", "모배"]
        slug_source = name_en or next((a for a in EXTRA_ALIASES.get(norm(name_kr), []) if re.search(r"[A-Za-z]{3}", a)), name_kr)
        game = {
            "slug": slugify(slug_source, app_id),
            "name": name,
            "appStoreId": app_id,
            "developer": (row.get("artistName") or "").strip(),
            "publisher": (row.get("artistName") or "").strip(),
            "genres": genres,
            "platforms": ["iOS"],
            "releaseDate": (row.get("releaseDate") or "")[:10] or None,
            "headerImage": row.get("artworkUrl512") or row.get("artworkUrl100") or "",
            "description": re.sub(r"\s+", " ", row.get("description") or "").strip()[:300],
            "storeUrl": row.get("trackViewUrl") or "",
            "bundleId": row.get("bundleId") or "",
            "mobileRanks": chart["ranks"],
            "source": "App Store 한국 게임 순위",
            "aliases": aliases,
        }
        if re.search(r"[가-힣]", name_kr):
            game["nameKo"] = name_kr
        if rating:
            game["appStoreRating"] = round(float(rating), 2)
            game["appStoreRatingCount"] = int(row.get("userRatingCount") or 0)
        games.append({k: v for k, v in game.items() if v not in (None, "", [])})
    games.sort(key=lambda g: min(g.get("mobileRanks", {}).values() or [999]))
    return games


def merge_mobile_games(games: list[dict], mobile: list[dict]) -> tuple[list[dict], int, int]:
    """기존 게임과 겹치면 모바일 정보를 붙이고, 새 게임만 추가한다."""
    by_key: dict[str, dict] = {}
    for game in games:
        for value in [game.get("name", ""), game.get("nameKo", ""), *(game.get("aliases") or [])]:
            key = norm(value)
            if key:
                by_key.setdefault(key, game)
    used_slugs = {g["slug"] for g in games}
    added = merged = 0
    for item in mobile:
        existing = None
        for value in [item.get("name", ""), item.get("nameKo", ""), *(item.get("aliases") or [])]:
            if norm(value) in by_key:
                existing = by_key[norm(value)]
                break
        if existing is not None:
            merged += 1
            existing["appStoreId"] = item["appStoreId"]
            existing["storeUrl"] = item.get("storeUrl", "")
            existing["mobileRanks"] = item.get("mobileRanks", {})
            if item.get("appStoreRating"):
                existing["appStoreRating"] = item["appStoreRating"]
                existing["appStoreRatingCount"] = item.get("appStoreRatingCount", 0)
            platforms = existing.setdefault("platforms", [])
            for platform in ("iOS",):
                if platform not in platforms:
                    platforms.append(platform)
            if not existing.get("nameKo") and item.get("nameKo"):
                existing["nameKo"] = item["nameKo"]
            aliases = existing.setdefault("aliases", [])
            for alias in [item.get("nameKo"), item.get("name"), *(item.get("aliases") or [])]:
                if alias and alias != existing["name"] and alias not in aliases:
                    aliases.append(alias)
            continue
        slug = item["slug"]
        if slug in used_slugs:
            slug = f"{slug}-{item['appStoreId']}"
            item["slug"] = slug
        used_slugs.add(slug)
        games.append(item)
        added += 1
        for value in [item.get("name", ""), item.get("nameKo", ""), *(item.get("aliases") or [])]:
            if norm(value):
                by_key.setdefault(norm(value), item)
    return games, added, merged


if __name__ == "__main__":
    rows = mobile_games()
    print(json.dumps(rows[:5], ensure_ascii=False, indent=2))
    print(f"mobile={len(rows)}", file=sys.stderr)
