#!/usr/bin/env python3
"""게임 캘린더·주요 게임 DB를 매일 크롤링해 등록한다. 기사 중심이 아니다.

출처(전부 실제 응답에 있는 값만 쓴다):
- SteamSpy request=all: 소유자 규모 상위 주요 게임 (이름·개발사·리뷰 수·동접)
- Steam 상점 검색(관련도순): SteamSpy만으로 모자란 만큼을 채워 약 3,000개까지 등록
  (스팀 전체 앱 목록 API는 키가 필요하고 게임/DLC 구분이 없어 순위 원천으로 쓰지 않는다)
- Steam appdetails: 회전 배치로 장르·플랫폼·출시일·헤더 이미지·소개 보강
- Steam featuredcategories: 할인 종료 시각, 출시 예정작 출시일
- Epic 무료 배포 프로모션: 시작·종료 날짜
- Apple App Store 한국 게임 매출·무료 순위 + iTunes Lookup: 모바일 게임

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
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from game_aliases import aliases_for, korean_name  # noqa: E402
from mobile_games import merge_mobile_games, mobile_games  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
GAMES_DB = ROOT / "src" / "data" / "games-db.json"
SCHEDULE = ROOT / "src" / "data" / "schedule.json"
POSTS = ROOT / "src" / "content" / "posts"
MIGRATION = ROOT / "migrations" / "0007_games_calendar.sql"
KST = timezone(timedelta(hours=9))
UA = {"User-Agent": "MetaSpecBot/1.0 (+https://metaspecdaily.com)"}
TARGET_GAMES = int(os.environ.get("GAMES_DB_TARGET", "3000"))
ENRICH_LIMIT = int(os.environ.get("GAMES_ENRICH_LIMIT", "150"))


def get_json(url: str, timeout: int = 30):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def slugify(name: str, appid: int) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    # 한국어 제목은 영문자가 숫자만 남아 '2' 같은 주소가 되므로 앱ID 주소로 둔다.
    return slug if len(slug) >= 3 and not slug.isdigit() else f"steam-{appid}"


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


def steam_search_games(needed: int, exclude: set[int]) -> list[dict]:
    """Steam 상점 검색 관련도순으로 게임을 더 가져온다. 한·영 이름을 함께 받는다.

    상점 검색은 비공식 엔드포인트라 실패하면 그만큼만 등록하고 계속한다.
    """
    found: dict[int, dict] = {}
    for lang in ("koreana", "english"):
        start = 0
        while len(found) < needed + 500 and start <= 12000:
            url = "https://store.steampowered.com/search/results/?" + urllib.parse.urlencode({
                "json": 1, "count": 25, "start": start, "sort_by": "_ASC",
                "category1": 998, "cc": "KR", "l": lang})
            try:
                payload = get_json(url, timeout=30)
            except Exception as exc:
                print(f"Steam 상점 검색 {lang} {start} 건너뜀: {exc}", file=sys.stderr)
                break
            items = payload.get("items") or []
            if not items:
                break
            for item in items:
                m = re.search(r"/apps/(\d+)/", item.get("logo") or "")
                if not m:
                    continue
                appid = int(m.group(1))
                if appid in exclude:
                    continue
                entry = found.setdefault(appid, {"appid": appid})
                entry["nameKo" if lang == "koreana" else "nameEn"] = (item.get("name") or "").strip()
            start += 25
            time.sleep(0.2)
        if lang == "koreana" and len(found) >= needed:
            # 영어 이름까지 받아야 영어 검색이 되므로 english도 같은 구간을 돈다.
            needed = len(found)
    return list(found.values())


def crawl_games(existing: dict[int, dict]) -> list[dict]:
    """주요 게임 약 3,000개. SteamSpy 소유자 순위를 먼저 쓰고 모자라면 상점 검색으로 채운다."""
    rows: list[dict] = []
    seen_appids: set[int] = set()
    for page in range(3):
        try:
            raw = get_json(f"https://steamspy.com/api.php?request=all&page={page}", timeout=60)
        except Exception as exc:
            print(f"SteamSpy page {page} 건너뜀: {exc}", file=sys.stderr)
            break
        page_rows = [r for r in raw.values() if r.get("name") and r.get("appid")]
        for row in page_rows:
            if int(row["appid"]) not in seen_appids:
                seen_appids.add(int(row["appid"]))
                rows.append(row)
        if len(page_rows) < 1000:
            break
    rows.sort(key=lambda r: (owners_lower(r.get("owners", "")),
                             int(r.get("positive") or 0) + int(r.get("negative") or 0)), reverse=True)
    games: list[dict] = []
    used_slugs: set[str] = set()

    def push(game: dict) -> None:
        slug = game["slug"]
        if slug in used_slugs:
            slug = f"{slug}-{game['steamAppId']}"
            game["slug"] = slug
        used_slugs.add(slug)
        games.append(game)

    for row in rows[:TARGET_GAMES]:
        appid = int(row["appid"])
        old = existing.get(appid, {})
        pos, neg = int(row.get("positive") or 0), int(row.get("negative") or 0)
        game = {
            **{k: old[k] for k in ("genres", "platforms", "releaseDate", "headerImage", "description", "enrichedAt", "nameKo") if old.get(k)},
            "slug": old.get("slug") or slugify(row["name"], appid),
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
            # 한·영 어느 쪽으로 검색해도 찾게 별칭을 함께 등록한다.
            "aliases": aliases_for(row["name"], appid, old.get("nameKo")),
        }
        ko = korean_name(row["name"], appid, old.get("nameKo"))
        if ko:
            game["nameKo"] = ko
        push(game)

    if len(games) < TARGET_GAMES:
        have = {g["steamAppId"] for g in games}
        for entry in steam_search_games(TARGET_GAMES - len(games), have):
            if len(games) >= TARGET_GAMES:
                break
            appid = entry["appid"]
            old = existing.get(appid, {})
            name = entry.get("nameEn") or old.get("name") or entry.get("nameKo") or ""
            if not name:
                continue
            store_ko = entry.get("nameKo") if entry.get("nameKo") and entry["nameKo"] != name else old.get("nameKo")
            game = {
                **{k: old[k] for k in ("genres", "platforms", "releaseDate", "headerImage", "description", "enrichedAt") if old.get(k)},
                "slug": old.get("slug") or slugify(name, appid),
                "name": name,
                "steamAppId": appid,
                "developer": old.get("developer") or "",
                "publisher": old.get("publisher") or "",
                "owners": old.get("owners") or "",
                "positiveRate": old.get("positiveRate"),
                "reviewCount": old.get("reviewCount") or 0,
                "ccu": old.get("ccu") or 0,
                "headerImage": old.get("headerImage") or f"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{appid}/header.jpg",
                "source": "Steam",
                "aliases": aliases_for(name, appid, store_ko),
            }
            ko = korean_name(name, appid, store_ko)
            if ko:
                game["nameKo"] = ko
            push(game)
    return games


def enrich_games(games: list[dict]) -> int:
    """appdetails 회전 배치 보강. 하루 실행마다 다음 묶음을 채운다."""
    today = date.today()
    pending = [g for g in games if g.get("steamAppId") and not g.get("enrichedAt")]
    steam_games = [g for g in games if g.get("steamAppId")]
    batch = pending[:ENRICH_LIMIT] if pending else steam_games[(today.timetuple().tm_yday * ENRICH_LIMIT) % max(len(games), 1):][:ENRICH_LIMIT]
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
            # 한국어 상점명(예: 검은 신화: 오공, 팰월드)을 별칭 원천으로 저장한다.
            store_name = (d.get("name") or "").strip()
            if store_name:
                game["nameKo"] = korean_name(game["name"], appid, store_name) or game.get("nameKo")
                game["aliases"] = aliases_for(game["name"], appid, store_name)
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


def translate_descriptions(games: list[dict], limit: int = 60) -> int:
    """한국어 소개가 없는 게임만 영어 소개를 한국어로 번역한다(Gemini, 키 있을 때만)."""
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    targets = [g for g in games if g.get("descriptionEn") and not g.get("description")][:limit]
    if not key or not targets:
        return 0
    done = 0
    for i in range(0, len(targets), 20):
        chunk = targets[i:i + 20]
        prompt = ("다음 게임 소개문들을 자연스러운 한국어로 번역해 JSON 배열로만 답하라. "
                  "순서와 개수를 그대로 유지하고, 게임명은 원문 표기를 유지하라.\n"
                  + json.dumps([g["descriptionEn"] for g in chunk], ensure_ascii=False))
        body = json.dumps({"contents": [{"parts": [{"text": prompt}]}],
                           "generationConfig": {"responseMimeType": "application/json"}}).encode()
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
            data=body, headers={"Content-Type": "application/json", "x-goog-api-key": key})
        try:
            with urllib.request.urlopen(req, timeout=60) as res:
                out = json.load(res)
            texts = json.loads(out["candidates"][0]["content"]["parts"][0]["text"])
        except Exception as exc:
            print(f"소개 번역 건너뜀: {exc}", file=sys.stderr)
            break
        for game, text in zip(chunk, texts):
            if isinstance(text, str) and re.search(r"[가-힣]", text):
                game["description"] = text.strip()[:300]
                done += 1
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

    def add(when: str, title: str, kind: str, detail: str, source: str, game_name: str = "", image: str = "", appid: int | None = None):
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
        # 공식 링크를 일정에 함께 저장한다. 없으면 화면에서 게임 정보로 연결한다.
        appid = appid or (seed or {}).get("steamAppId")
        if source == "Epic Games":
            item["official"] = "https://store.epicgames.com/ko/free-games"
        elif appid:
            item["official"] = f"https://store.steampowered.com/app/{appid}/"
        elif source == "Steam":
            item["official"] = "https://store.steampowered.com/"
        events.append(item)

    # 1) 주요 게임 DB의 확정 출시일 (미래만)
    for game in games:
        if game.get("releaseDate") and game["releaseDate"] >= today.isoformat():
            add(game["releaseDate"], game["name"], "출시",
                " · ".join(game.get("platforms") or []) or "스팀 출시 예정", "Steam", game["name"], game.get("headerImage") or "", game.get("steamAppId"))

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
                    f"스팀 {pct}% 할인 종료" if pct else "스팀 할인 종료", "Steam", item["name"], item.get("header_image") or "", appid)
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
                    add(when, item["name"], "출시", "스팀 출시 예정", "Steam", item["name"], d.get("header_image") or item.get("header_image") or "", appid)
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
    floor = (date.today() - timedelta(days=30)).isoformat()
    kept = [e for e in existing if str(e.get("link", "")).startswith("/posts/")
            and not e.get("source") and str(e.get("date", "")) >= floor]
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
                g["slug"], g["name"], g.get("steamAppId"), g.get("developer"), g.get("publisher"),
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
    translated = translate_descriptions(games)
    if translated:
        print(f'한국어 소개 번역 {translated}개')
    # 모바일 게임: 한국 App Store 게임 순위를 매일 다시 받아 병합한다.
    # 수집이 실패하면 기존 모바일 항목을 그대로 보존한다.
    try:
        mobile = mobile_games()
    except Exception as exc:
        print(f"모바일 게임 수집 실패, 기존 항목 유지: {exc}", file=sys.stderr)
        mobile = []
    if mobile:
        games, added, merged = merge_mobile_games(games, mobile)
        print(f"모바일 게임 {len(mobile)}개 수집(신규 {added}개, 기존 병합 {merged}개)")
    else:
        old_mobile = []
        if GAMES_DB.exists():
            try:
                old_mobile = [g for g in json.loads(GAMES_DB.read_text(encoding="utf-8")).get("games", [])
                              if g.get("appStoreId") and not g.get("steamAppId")]
            except Exception:
                old_mobile = []
        if old_mobile:
            games, _, _ = merge_mobile_games(games, old_mobile)
    payload = {
        "updatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "source": "SteamSpy 소유자 상위 + Steam appdetails 보강 + App Store 한국 게임 순위",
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
