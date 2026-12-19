#!/usr/bin/env python3
"""게임 캘린더·주요 게임 DB를 매일 크롤링해 등록한다. 기사 중심이 아니다.

출처(전부 실제 응답에 있는 값만 쓴다):
- SteamSpy request=all: 소유자 규모 상위 주요 게임 약 500개
  (이름·개발사·퍼블리셔·긍정/부정 리뷰 수·가격·동접)
- Steam appdetails: 회전 배치로 장르·플랫폼·출시일·헤더 이미지·소개 보강
- Steam featuredcategories: 할인 종료 시각, 출시 예정작 출시일
- Epic 무료 배포 프로모션: 시작·종료 날짜

출력:
- src/data/games-db.json   주요 게임 DB (사이트 허브·게시판·갤러리 사전 세팅 원천)
- src/data/schedule.json   크롤링 일정 + 기존 기사 일정 병합 (기사 있으면 기사 링크, 없으면 링크 없음)
- migrations/0007_games_calendar.sql  D1 games·game_calendar_events 스키마와 시드

없는 날짜·정보는 만들지 않는다. 한 출처가 실패해도 나머지로 계속한다.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAMES_DB = ROOT / "src" / "data" / "games-db.json"
SCHEDULE = ROOT / "src" / "data" / "schedule.json"
POSTS = ROOT / "src" / "content" / "posts"
MIGRATION = ROOT / "migrations" / "0007_games_calendar.sql"
KST = timezone(timedelta(hours=9))
UA = {"User-Agent": "MetaSpecBot/1.0 (+https://metaspecdaily.com)"}
TARGET_GAMES = int(os.environ.get("GAMES_DB_TARGET", "500"))
ENRICH_LIMIT = int(os.environ.get("GAMES_ENRICH_LIMIT", "60"))


def get_json(url: str, timeout: int = 30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def slugify(name: str, appid: int) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or f"steam-{appid}"


def owners_lower(value: str) -> int:
    m = re.match(r"([\d,]+)", value or "")
    return int(m.group(1).replace(",", "")) if m else 0


def load_existing_games() -> dict[int, dict]:
    if not GAMES_DB.exists():
        return {}
    try:
        data = json.loads(GAMES_DB.read_text(encoding="utf-8"))
        return {int(g["steamAppId"]): g for g in data.get("games", []) if g.get("steamAppId")}
    except Exception:
        return {}


def crawl_games(existing: dict[int, dict]) -> list[dict]:
    """SteamSpy 소유자 상위 약 500개. 기존 보강 정보는 보존한다."""
    raw = get_json("https://steamspy.com/api.php?request=all&page=0", timeout=60)
    rows = [r for r in raw.values() if r.get("name") and r.get("appid")]
    rows.sort(key=lambda r: owners_lower(r.get("owners", "")), reverse=True)
    games: list[dict] = []
    used_slugs: set[str] = set()
    for row in rows[:TARGET_GAMES]:
        appid = int(row["appid"])
        old = existing.get(appid, {})
        pos, neg = int(row.get("positive") or 0), int(row.get("negative") or 0)
        slug = old.get("slug") or slugify(row["name"], appid)
        if slug in used_slugs:
            slug = f"{slug}-{appid}"
        used_slugs.add(slug)
        games.append({
            **{k: old[k] for k in ("genres", "platforms", "releaseDate", "headerImage", "description", "enrichedAt") if old.get(k)},
            "slug": slug,
            "name": row["name"],
            "steamAppId": appid,
            "developer": row.get("developer") or old.get("developer") or "",
            "publisher": row.get("publisher") or old.get("publisher") or "",
            "owners": row.get("owners") or "",
            "positiveRate": round(pos / (pos + neg) * 100) if pos + neg >= 100 else None,
            "reviewCount": pos + neg,
            "ccu": int(row.get("ccu") or 0),
            "headerImage": old.get("headerImage") or f"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{appid}/header.jpg",
            "source": "SteamSpy·Steam",
        })
    return games


def enrich_games(games: list[dict]) -> int:
    """appdetails 회전 배치 보강. 하루 실행마다 다음 묶음을 채운다."""
    today = date.today()
    pending = [g for g in games if not g.get("enrichedAt")]
    batch = pending[:ENRICH_LIMIT] if pending else games[(today.timetuple().tm_yday * ENRICH_LIMIT) % max(len(games), 1):][:ENRICH_LIMIT]
    done = 0
    for game in batch:
        appid = game["steamAppId"]
        try:
            payload = get_json(
                f"https://store.steampowered.com/api/appdetails?appids={appid}&cc=KR&l=koreana", timeout=20)
            data = payload.get(str(appid), {})
            if not data.get("success"):
                game["enrichedAt"] = today.isoformat()
                continue
            d = data["data"]
            if d.get("type") not in (None, "game"):
                game["enrichedAt"] = today.isoformat()
                continue
            game["genres"] = [g["description"] for g in d.get("genres", []) if g.get("description")]
            platforms = d.get("platforms") or {}
            game["platforms"] = [label for key, label in
                                 (("windows", "Windows"), ("mac", "macOS"), ("linux", "Linux")) if platforms.get(key)]
            release = (d.get("release_date") or {}).get("date", "")
            parsed = parse_release_date(release)
            if parsed:
                game["releaseDate"] = parsed
            if d.get("header_image"):
                game["headerImage"] = d["header_image"]
            desc = re.sub(r"<[^>]+>", "", d.get("short_description") or "").strip()
            if desc:
                game["description"] = desc[:300]
            price = (d.get("price_overview") or {}).get("final")
            if price:
                game["priceKrw"] = round(price / 100)
            game["enrichedAt"] = today.isoformat()
            done += 1
        except Exception as exc:
            print(f"appdetails {appid} 건너뜀: {exc}", file=sys.stderr)
            if "429" in str(exc):
                break
        time.sleep(0.25)
    return done


def parse_release_date(text: str) -> str | None:
    """'2027년 4월 8일' / '8 Apr, 2027' 같은 확정 날짜만 ISO로 바꾼다."""
    text = (text or "").strip()
    m = re.match(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", text)
    if m:
        y, mo, d = map(int, m.groups())
    else:
        m = re.match(r"(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})", text)
        if not m:
            return None
        months = {k: i + 1 for i, k in enumerate(
            ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}
        if m.group(2) not in months:
            return None
        d, mo, y = int(m.group(1)), months[m.group(2)], int(m.group(3))
    try:
        return date(y, mo, d).isoformat()
    except ValueError:
        return None


def article_links_by_game() -> dict[str, str]:
    """게임명(정규화) → 기사 링크. 연결될 기사가 있을 때만 링크를 붙인다."""
    links: dict[str, str] = {}
    for path in sorted(POSTS.glob("*.md")):
        text = path.read_text(encoding="utf-8", errors="ignore")
        m = re.search(r"^(?:game|gameTitle):\s*[\"']?(.+?)[\"']?\s*$", text, re.M)
        if m:
            key = re.sub(r"[^a-z0-9가-힣]", "", m.group(1).lower())
            links.setdefault(key, f"/posts/{path.stem}/")
    return links


def crawl_calendar(games: list[dict]) -> list[dict]:
    today = date.today()
    horizon = (today + timedelta(days=400)).isoformat()
    floor = (today - timedelta(days=30)).isoformat()
    links = article_links_by_game()
    by_appid = {g["steamAppId"]: g for g in games}
    events: list[dict] = []

    def add(when: str, title: str, kind: str, detail: str, source: str, game_name: str = "", image: str = ""):
        if not when or when < floor or when > horizon or not title:
            return
        key = re.sub(r"[^a-z0-9가-힣]", "", (game_name or title).lower())
        item = {"date": when, "title": title, "type": kind, "detail": detail, "source": source}
        seed = next((g for g in games if re.sub(r"[^a-z0-9가-힣]", "", g["name"].lower()) == key), None)
        if seed:
            item["gameSlug"] = seed["slug"]
            image = image or seed.get("headerImage") or ""
        if image:
            item["image"] = image
        if key in links:
            item["link"] = links[key]
        events.append(item)

    # 1) 주요 게임 DB의 확정 출시일 (미래만)
    for game in games:
        if game.get("releaseDate") and game["releaseDate"] >= today.isoformat():
            add(game["releaseDate"], game["name"], "출시",
                " · ".join(game.get("platforms") or []) or "스팀 출시 예정", "Steam", game["name"], game.get("headerImage") or "")

    # 2) Steam 피처드: 할인 종료 + 출시 예정작
    try:
        featured = get_json("https://store.steampowered.com/api/featuredcategories/?cc=KR&l=koreana")
        seen_discount: set[int] = set()
        for section in ("specials", "top_sellers"):
            for item in (featured.get(section) or {}).get("items", []):
                appid, expires = item.get("id"), item.get("discount_expiration")
                if not appid or not expires or appid in seen_discount:
                    continue
                seen_discount.add(appid)
                when = datetime.fromtimestamp(expires, tz=KST).date().isoformat()
                pct = item.get("discount_percent")
                add(when, f"{item['name']} 할인 종료", "할인",
                    f"스팀 {pct}% 할인 종료" if pct else "스팀 할인 종료", "Steam", item["name"], item.get("header_image") or "")
        for item in (featured.get("coming_soon") or {}).get("items", [])[:10]:
            appid = item.get("id")
            if not appid:
                continue
            try:
                payload = get_json(
                    f"https://store.steampowered.com/api/appdetails?appids={appid}&cc=KR&l=koreana", timeout=20)
                d = payload.get(str(appid), {}).get("data") or {}
                when = parse_release_date((d.get("release_date") or {}).get("date", ""))
                if when and when >= today.isoformat():
                    add(when, item["name"], "출시", "스팀 출시 예정", "Steam", item["name"], d.get("header_image") or item.get("header_image") or "")
            except Exception as exc:
                print(f"coming_soon {appid} 건너뜀: {exc}", file=sys.stderr)
            time.sleep(0.25)
    except Exception as exc:
        print(f"Steam 피처드 건너뜀: {exc}", file=sys.stderr)

    # 3) Epic 무료 배포 시작·종료
    try:
        epic = get_json(
            "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions"
            "?locale=ko&country=KR&allowCountries=KR")
        for el in epic["data"]["Catalog"]["searchStore"]["elements"]:
            title = el.get("title") or ""
            promos = ((el.get("promotions") or {}).get("promotionalOffers") or []) + \
                     ((el.get("promotions") or {}).get("upcomingPromotionalOffers") or [])
            for group in promos:
                for offer in group.get("promotionalOffers", []):
                    start = (offer.get("startDate") or "")[:10]
                    end = (offer.get("endDate") or "")[:10]
                    image = next((img.get("url") for img in el.get("keyImages", [])
                                  if img.get("type") in ("OfferImageWide", "Thumbnail", "DieselStoreFrontWide")), "")
                    if start:
                        add(start, f"{title} 에픽 무료 배포 시작", "이벤트",
                            "에픽게임즈 스토어 기간 한정 무료 배포", "Epic Games", title, image or "")
                    if end:
                        add(end, f"{title} 에픽 무료 배포 종료", "이벤트",
                            "에픽게임즈 스토어 무료 배포 마감", "Epic Games", title, image or "")
    except Exception as exc:
        print(f"Epic 프로모션 건너뜀: {exc}", file=sys.stderr)

    # 중복 제거: 같은 날짜·제목·유형
    unique: dict[tuple, dict] = {}
    for event in events:
        unique.setdefault((event["date"], event["title"], event["type"]), event)
    return sorted(unique.values(), key=lambda e: (e["date"], e["title"]))


def merge_schedule(crawled: list[dict]) -> list[dict]:
    """기존 기사 일정(link가 /posts/)은 보존하고 크롤링 일정으로 교체·병합한다."""
    existing = []
    if SCHEDULE.exists():
        try:
            existing = json.loads(SCHEDULE.read_text(encoding="utf-8"))
        except Exception:
            existing = []
    kept = [e for e in existing if str(e.get("link", "")).startswith("/posts/") and not e.get("source")]
    merged: dict[tuple, dict] = {}
    for event in kept + crawled:
        merged.setdefault((event["date"], event["title"], event["type"]), event)
    return sorted(merged.values(), key=lambda e: (e["date"], e["title"]))


def sql_escape(value) -> str:
    if value is None or value == "":
        return "NULL"
    if isinstance(value, (int, float)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def write_migration(games: list[dict], events: list[dict]) -> None:
    lines = [
        "-- 주요 게임 DB와 게임 캘린더. scripts/crawl_calendar.py가 매일 갱신한다.",
        "-- 원천: SteamSpy·Steam appdetails/featuredcategories·Epic 프로모션 (실제 응답 값만).",
        "CREATE TABLE IF NOT EXISTS games (",
        "  slug TEXT PRIMARY KEY, name TEXT NOT NULL, steam_app_id INTEGER UNIQUE,",
        "  developer TEXT, publisher TEXT, genres TEXT, platforms TEXT,",
        "  release_date TEXT, header_image TEXT, description TEXT,",
        "  positive_rate INTEGER, review_count INTEGER, price_krw INTEGER,",
        "  source TEXT, updated_at TEXT NOT NULL",
        ");",
        "CREATE TABLE IF NOT EXISTS game_calendar_events (",
        "  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, title TEXT NOT NULL,",
        "  type TEXT NOT NULL, detail TEXT, source TEXT, article_link TEXT,",
        "  UNIQUE(date, title, type)",
        ");",
        "CREATE INDEX IF NOT EXISTS idx_calendar_date ON game_calendar_events(date);",
    ]
    now = datetime.now(KST).isoformat(timespec="seconds")
    for g in games:
        lines.append(
            "INSERT INTO games (slug,name,steam_app_id,developer,publisher,genres,platforms,release_date,"
            "header_image,description,positive_rate,review_count,price_krw,source,updated_at) VALUES ("
            + ",".join(sql_escape(v) for v in [
                g["slug"], g["name"], g["steamAppId"], g.get("developer"), g.get("publisher"),
                json.dumps(g.get("genres") or [], ensure_ascii=False),
                json.dumps(g.get("platforms") or [], ensure_ascii=False),
                g.get("releaseDate"), g.get("headerImage"), g.get("description"),
                g.get("positiveRate"), g.get("reviewCount"), g.get("priceKrw"), g.get("source"), now])
            + ") ON CONFLICT(slug) DO UPDATE SET name=excluded.name, developer=excluded.developer,"
              "publisher=excluded.publisher, genres=excluded.genres, platforms=excluded.platforms,"
              "release_date=excluded.release_date, header_image=excluded.header_image,"
              "description=excluded.description, positive_rate=excluded.positive_rate,"
              "review_count=excluded.review_count, price_krw=excluded.price_krw, updated_at=excluded.updated_at;")
    for e in events:
        lines.append(
            "INSERT INTO game_calendar_events (date,title,type,detail,source,article_link) VALUES ("
            + ",".join(sql_escape(v) for v in [e["date"], e["title"], e["type"], e.get("detail"), e.get("source"), e.get("link")])
            + ") ON CONFLICT(date,title,type) DO UPDATE SET detail=excluded.detail, article_link=excluded.article_link;")
    MIGRATION.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    existing = load_existing_games()
    try:
        games = crawl_games(existing)
    except Exception as exc:
        print(f"게임 DB 크롤링 실패, 기존 DB 유지: {exc}", file=sys.stderr)
        games = list(existing.values())
    if not games:
        print("게임 DB가 비어 있어 중단", file=sys.stderr)
        return 1
    enriched = enrich_games(games)
    payload = {
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "source": "SteamSpy 소유자 상위 + Steam appdetails 보강",
        "games": games,
    }
    GAMES_DB.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    crawled = crawl_calendar(games)
    schedule = merge_schedule(crawled)
    SCHEDULE.write_text(json.dumps(schedule, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_migration(games, crawled)
    print(f"게임 {len(games)}개 등록(보강 {enriched}개), 크롤링 일정 {len(crawled)}건, 전체 일정 {len(schedule)}건")
    return 0


if __name__ == "__main__":
    sys.exit(main())
