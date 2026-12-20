#!/usr/bin/env python3
"""게임 캘린더·주요 게임 DB를 매일 크롤링해 등록한다. 기사 중심이 아니다.

출처(전부 실제 응답에 있는 값만 쓴다):
- SteamSpy request=all: 소유자 규모 상위 주요 게임 (이름·개발사·리뷰 수·동접)
- Steam 상점 검색(관련도순): SteamSpy만으로 모자란 만큼을 채워 약 3,000개까지 등록
  (스팀 전체 앱 목록 API는 키가 필요하고 게임/DLC 구분이 없어 순위 원천으로 쓰지 않는다)
- Steam appdetails: 회전 배치로 장르·플랫폼·출시일·헤더 이미지·소개 보강
- Steam featuredcategories: 할인 종료 시각 (게임마다 쪼개지 않고 날짜별로 통합)
- Steam 인기 출시 예정 검색(한국어 지원): 가격이 공개된 주요 예약작만 선별
- Wikipedia 연도별 출시 목록: 멀티플랫폼·주요 배급사·게임 DB 일치 신호로 품질 필터
- Steam 공식 뉴스(GetNewsForApp): 동접·리뷰 상위 게임의 대형 업데이트·이벤트
- Epic 무료 배포 프로모션: 시작·종료 날짜
- Apple App Store 한국 게임 매출·무료 순위 + iTunes Lookup: 모바일 게임

출력:
- src/data/games-db.json   주요 게임 DB (사이트 허브·게시판·갤러리 사전 세팅 원천)
- src/data/schedule.json   크롤링 일정 + 기존 기사 일정 병합 (기사 있으면 기사 링크, 없으면 링크 없음)
- migrations/0007_games_calendar.sql  D1 games·game_calendar_events 스키마와 시드

없는 날짜·정보는 만들지 않는다. 한 출처가 실패해도 나머지로 계속한다.
"""
from __future__ import annotations

import html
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
from game_aliases import aliases_for, korean_name, unify_series_names  # noqa: E402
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


_STEAM_HEADER_CACHE: dict[int, str] = {}
# 해시 없는 .../apps/{appid}/header.jpg 는 추측 주소다. 신규 앱은 해시 경로가
# 있어야 열리므로(404) 그대로 등록하면 썸네일 없는 카드가 된다.
_GUESSED_STEAM_HEADER = re.compile(
    r"steamstatic\.com/store_item_assets/steam/apps/(\d+)/header(_koreana)?\.jpg$")


def steam_header_image(appid: int) -> str:
    """appdetails가 돌려주는 실제 헤더 이미지 주소만 쓴다."""
    if appid in _STEAM_HEADER_CACHE:
        return _STEAM_HEADER_CACHE[appid]
    found = ""
    # 한국 상점에서 안 열리는 게임(패스 오브 엑자일 2 등)은 success:false라
    # 미국 상점으로 한 번 더 조회한다. 이미지는 같고 썸네일만 확보한다.
    for cc, lang in (("KR", "koreana"), ("US", "english")):
        try:
            payload = get_json(
                f"https://store.steampowered.com/api/appdetails?appids={appid}&cc={cc}&l={lang}",
                timeout=15)
            data = (payload.get(str(appid)) or {}).get("data") or {}
            found = data.get("header_image") or ""
        except Exception:
            found = ""
        if found:
            break
    _STEAM_HEADER_CACHE[appid] = found
    time.sleep(0.1)
    return found


def real_image(url: str) -> str:
    """추측한 스팀 헤더 주소면 실제 주소로 바꾸고, 못 바꾸면 빈 값."""
    url = (url or "").strip()
    m = _GUESSED_STEAM_HEADER.search(url)
    if m:
        return steam_header_image(int(m.group(1)))
    return url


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
            "headerImage": "" if _GUESSED_STEAM_HEADER.search(old.get("headerImage") or "") else (old.get("headerImage") or ""),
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
                "headerImage": "" if _GUESSED_STEAM_HEADER.search(old.get("headerImage") or "") else (old.get("headerImage") or ""),
                "source": "Steam",
                "aliases": aliases_for(name, appid, store_ko),
            }
            ko = korean_name(name, appid, store_ko)
            if ko:
                game["nameKo"] = ko
            push(game)
    return games


# 스토어 짧은 소개는 업데이트·확장 홍보 문구로 바뀌는 게임이 있다(예: 포탈 2).
# 공식 설명은 about_the_game 본문 첫 문단에서 가져오고, 홍보 문단은 건너뛴다.
_PROMO_DESC = re.compile(
    r"(확장되었습니다|업데이트(가|를|로| 출시| 공개)|새로운 (시즌|업데이트|모드|콘텐츠)|"
    r"시즌\s*\d|DLC|이벤트 (개최|진행)|할인|무료 배포|사전 예약|지금 바로)")

def official_description(data: dict) -> str:
    """appdetails에서 공식 게임 설명을 뽑는다. 업데이트 홍보 문구는 쓰지 않는다."""
    raw = data.get("about_the_game") or data.get("detailed_description") or ""
    raw = re.sub(r"<br\s*/?>", "\n", raw)
    raw = re.sub(r"</(p|h\d|li)>", "\n", raw)
    text = html.unescape(re.sub(r"<[^>]+>", "", raw))
    paras = [re.sub(r"\s+", " ", x).strip() for x in text.splitlines()]
    picked: list[str] = []
    for para in paras:
        if len(para) < 50 or not re.search(r"[가-힣]", para):
            continue
        if _PROMO_DESC.search(para) and not picked:
            continue
        picked.append(para)
        if sum(len(x) for x in picked) >= 180:
            break
    desc = " ".join(picked).strip()
    if not desc:
        short = re.sub(r"<[^>]+>", "", data.get("short_description") or "").strip()
        desc = "" if _PROMO_DESC.search(short) else short
    if len(desc) > 300:
        cut = desc[:300]
        end = max(cut.rfind(". "), cut.rfind("다. "))
        desc = cut[:end + 1] if end > 120 else cut.rstrip() + "…"
    return desc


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
            desc = official_description(d)
            if desc:
                game["description"] = desc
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



# --- 캘린더 품질 필터 -------------------------------------------------------
# 인벤 캘린더는 출시·업데이트·테스트·행사·할인을 플랫폼과 함께 월 단위로
# 촘촘히 싣는다. 기존 수집은 Steam 피처드 출시 예정 상위 10개를 무조건
# 넣어 임박한 무명 인디만 쌓였고, 할인 종료를 게임마다 쪼개 정보량을
# 부풀렸다. 아래 신호(멀티플랫폼, 주요 배급사, 게임 DB 일치, 예약 가격,
# 동접 상위 게임의 공식 뉴스)로 한국 독자에게 의미 있는 일정만 남긴다.

MAJOR_PUBLISHERS = (
    "square enix", "ubisoft", "nintendo", "capcom", "sega", "atlus",
    "bandai namco", "electronic arts", "sony interactive", "xbox game studios",
    "microsoft", "activision", "blizzard", "take-two", "rockstar", "2k",
    "bethesda", "warner bros", "deep silver", "thq nordic", "focus entertainment",
    "nacon", "atari", "koei tecmo", "level-5", "spike chunsoft", "aniplex",
    "netease", "mihoyo", "hoyoverse", "nexon", "netmarble", "ncsoft",
    "smilegate", "krafton", "pearl abyss", "kakao games", "line games",
    "joycity", "com2us", "devsisters", "shift up", "gravity", "cfk",
    "h2 interactive", "playism", "raw fury", "annapurna", "devolver",
    "tinybuild", "chucklefish", "team cherry", "grinding gear games",
    "fromsoftware", "cd projekt", "larian", "owlcat", "bloober team",
    "nightdive", "kalypso", "astragon", "daedalic", "headup", "curve games",
    "astrolabe", "deck13", "whitethorn", "kepler interactive", "paradox",
    "saber interactive", "wizards of the coast", "amazon game studios",
    "konami", "marvelous", "nis america", "aksys", "idea factory",
    "clouded leopard", "shueisha games", "kodansha", "team17", "funcom",
    "hello games", "io interactive", "mundfish", "level infinite",
    "xseed games", "cloud imperium games",
    "cygames", "wemade", "stove", "elementa", "silver studio",
)

# 국내 매체에서 통용되는 표기. DB에 없는 신작만 여기서 표시명을 정한다.
KOREAN_TITLES = {
    "dragon quest monsters the withered world": "드래곤 퀘스트 몬스터즈 4",
    "professor layton and the new world of steam": "레이튼 교수와 증기의 신세계",
    "attack on titan 3": "진격의 거인 3",
    "path of exile 2": "패스 오브 엑자일 2",
    "hollow knight silksong sea of sorrow": "할로우 나이트: 실크송 - 슬픔의 바다",
    "silver palace": "실버 팰리스",
    "warhammer 40000 dawn of war iv": "워해머 40,000: 던 오브 워 4",
    "rayman legends retold": "레이맨 레전드 리톨드",
    "thief the dark project remastered": "시프: 더 다크 프로젝트 리마스터",
    "monster hunter wilds": "몬스터 헌터 와일즈",
    "petit planet": "쁘띠플래닛",
    "freestyle football 2": "프리스타일 풋볼 2",
    "xenoblade chronicles 3 nintendo switch 2 edition": "제노블레이드 크로니클스 3 스위치 2 에디션",
    "cronos lazarus": "크로노스: 라자루스",
    "edge of memories": "엣지 오브 메모리즈",
    "hela of mice and magic": "헬라",
    "inzoi": "인조이",
    "ananta": "무한대",
    "stranger than heaven": "STRANGER THAN HEAVEN",
    "danganronpa 22": "단간론파 2×2",
    "fateextra record": "Fate/EXTRA Record",
    "until dawn 2": "언틸 던 2",
    "tropico 7": "트로피코 7",
    "metro 2039": "메트로 2039",
    "tomb raider legacy of atlantis": "툼 레이더: 레거시 오브 아틀란티스",
    "persona 4 revival": "페르소나 4 리바이벌",
    "final fantasy vii revelation": "파이널 판타지 VII 리벨레이션",
    "injustice 3": "인저스티스 3",
    "mega man dual override": "록맨: 듀얼 오버라이드",
    "gundam rogue orbit": "건담 로그 오비트",
    "wo long 2 wings of ember": "와룡 2",
    "resident evil requiem echoes of spencer": "바이오하자드 레퀴엠: 에코즈 오브 스펜서",
}


def norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9가-힣]", "", (text or "").lower())


_IMAGE_CACHE: dict[str, str] = {}


def _title_score(query: str, candidate: str) -> float:
    """검색 후보가 같은 게임인지 이름 겹침으로만 보수적으로 판정한다."""
    import difflib

    q, c = norm_key(query), norm_key(candidate)
    if not q or not c:
        return 0.0
    if q == c:
        return 1.0
    if q in c or c in q:
        return 0.85
    return difflib.SequenceMatcher(None, q, c).ratio()


def find_image(title: str, game_name: str = "") -> str:
    """썸네일은 필수다. 이미지 없는 일정은 실제 이미지를 찾아 연결한다.

    순서: Steam 상점 검색 헤더 이미지 → 위키피디아 대표 이미지(영문·한국어).
    이름이 충분히 맞는 후보만 쓰고, 못 찾으면 빈 값을 돌려준다.
    """
    reverse = {v: k for k, v in KOREAN_TITLES.items()}
    base = re.sub(r"\s*(업데이트|정식 출시|출시|쇼케이스|페스티벌|이벤트|할인 종료)$", "",
                  (game_name or title or "")).strip()
    queries = []
    for q in (game_name, reverse.get(title, ""), base, title):
        if q and q not in queries:
            queries.append(q)
    cache_key = norm_key(queries[0]) if queries else ""
    if cache_key in _IMAGE_CACHE:
        return _IMAGE_CACHE[cache_key]
    found = ""
    for query in queries:
        if found:
            break
        try:
            params = urllib.parse.urlencode({"term": query, "l": "korean", "cc": "KR"})
            payload = get_json(f"https://store.steampowered.com/api/storesearch/?{params}", timeout=15)
            best = max(payload.get("items") or [],
                       key=lambda i: _title_score(query, i.get("name") or ""), default=None)
            if best and _title_score(query, best.get("name") or "") >= 0.55:
                found = steam_header_image(int(best["id"])) or (best.get("tiny_image") or "")
        except Exception:
            pass
        time.sleep(0.1)
    for query in queries:
        if found:
            break
        for lang in ("en", "ko"):
            try:
                params = urllib.parse.urlencode({
                    "action": "query", "generator": "search", "gsrsearch": query,
                    "gsrnamespace": 0, "gsrlimit": 3, "prop": "pageimages",
                    "piprop": "thumbnail", "pithumbsize": 640,
                    "format": "json", "formatversion": 2})
                payload = get_json(f"https://{lang}.wikipedia.org/w/api.php?{params}", timeout=15)
                pages = (payload.get("query") or {}).get("pages") or []
                best = max(pages, key=lambda p: _title_score(query, p.get("title") or ""),
                           default=None)
                if best and _title_score(query, best.get("title") or "") >= 0.55:
                    found = ((best.get("thumbnail") or {}).get("source") or "")
                    if found:
                        break
            except Exception:
                pass
            time.sleep(0.1)
    _IMAGE_CACHE[cache_key] = found
    return found


def platform_families(text: str) -> list[str]:
    """플랫폼 코드·표기를 PC/PS/Xbox/Nintendo/Mobile 다섯 갈래로 묶는다."""
    raw = f" {text or ''} "
    families = []
    if re.search(r"\b(WIN|OSX|LIN|PC|Windows|macOS|Linux|Steam)\b", raw):
        families.append("PC")
    if re.search(r"\b(PS4|PS5|PSVR|PlayStation)\b", raw):
        families.append("PS")
    if re.search(r"\b(XBO|XBX/S|Xbox)\b", raw):
        families.append("Xbox")
    if re.search(r"\b(NS|NS2|Nintendo|Switch)\b", raw):
        families.append("Nintendo")
    if re.search(r"\b(iOS|DROID|Android|Mobile|모바일)\b", raw):
        families.append("Mobile")
    return families


def _wiki_clean(text: str) -> str:
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = re.sub(r"<ref[^>]*/>", "", text)
    text = re.sub(r"\{\{sort\|[^|}]+\|([^}]+)\}\}", r"\1", text)
    text = re.sub(r"\{\{efn\|[^}]*\}\}", "", text)
    text = re.sub(r"\{\{small\|([^}]+)\}\}", r"\1", text)
    text = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]", r"\1", text)
    text = text.replace("''", "")
    text = re.sub(r'(?:colspan|rowspan)="\d+"\s*\|', "", text)
    return re.sub(r"\s+", " ", text).strip()


def wikipedia_releases(games: list[dict], floor: str, horizon: str) -> list[dict]:
    """연도별 출시 목록에서 품질 신호를 통과한 확정 날짜 출시작만 고른다.

    위키피디아는 일정 사실(날짜·플랫폼·배급사)의 색인으로만 쓰고,
    본문·설명을 복제하지 않는다. 일본 전용·날짜 미확정·저신호 포트는 제외한다.
    """
    by_key = {}
    for game in games:
        for name in [game.get("name"), game.get("nameKo"), *(game.get("aliases") or [])]:
            key = norm_key(name or "")
            if key and key not in by_key:
                by_key[key] = game
    months = {name: i + 1 for i, name in enumerate(
        ["January", "February", "March", "April", "May", "June", "July",
         "August", "September", "October", "November", "December"])}
    today = datetime.now(KST).date()
    out: list[dict] = []
    for year in (today.year, today.year + 1):
        params = urllib.parse.urlencode({
            "action": "parse", "page": f"List of video games released in {year}",
            "prop": "wikitext", "format": "json", "formatversion": 2})
        try:
            payload = get_json(f"https://en.wikipedia.org/w/api.php?{params}", timeout=30)
            text = payload["parse"]["wikitext"]
        except Exception as exc:
            print(f"Wikipedia {year} 출시 목록 건너뜀: {exc}", file=sys.stderr)
            continue
        rows, cur = [], []
        for line in text.splitlines():
            if line.startswith("|-"):
                if len(cur) >= 6:
                    rows.append(cur)
                cur = []
            elif line.startswith("|") and not line.startswith("|}"):
                cur.extend(cell.strip() for cell in line[1:].split("||"))
        if len(cur) >= 6:
            rows.append(cur)
        for raw in rows:
            cells = [_wiki_clean(cell) for cell in raw]
            if len(cells) < 6:
                continue
            date_text = raw[0]
            m = re.search(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})", date_text)
            if not m:
                continue
            try:
                when = date(year, months[m.group(1)], int(m.group(2))).isoformat()
            except ValueError:
                continue
            if when < floor or when > horizon:
                continue
            title = re.sub(r"\s*\((JP|JP/AS|NA|WW)\)\s*$", "", cells[1]).strip()
            if not title or "(JP" in cells[1] or len(title) > 80:
                continue
            platforms = platform_families(cells[2])
            kind_raw = cells[3]
            credit = " ".join(cells[5:7]).lower()
            seed = by_key.get(norm_key(title))
            major = any(pub in credit for pub in MAJOR_PUBLISHERS)
            seed_popular = bool(seed and ((seed.get("reviewCount") or 0) >= 5000 or (seed.get("ccu") or 0) >= 500))
            score = len(platforms) * 8
            # 주요 배급사라도 단일 플랫폼 소품까지 통과시키지 않는다.
            score += 45 if major and len(platforms) >= 2 else 20 if major else 0
            score += 35 if seed_popular else 10 if seed else 0
            score += 12 if kind_raw in ("Original", "Full release", "Expansion") else 6 if kind_raw in ("Remake", "Remaster") else 4 if kind_raw == "Early access" else 0
            # 반년 넘게 남은 확정 날짜는 그 자체가 신호다. 내년 하반기까지
            # 일정이 비지 않게 하되, 월별 상한이 무명작 유입을 막는다.
            if (date.fromisoformat(when) - today).days > 180:
                score += 25
            if kind_raw == "Port" and not (major or seed or len(platforms) >= 4):
                continue
            if kind_raw == "Compilation" and not major:
                continue
            if score < 50:
                continue
            display = {norm_key(k): v for k, v in KOREAN_TITLES.items()}.get(norm_key(title)) or (seed or {}).get("nameKo") or title
            kind = "정식 출시" if kind_raw == "Full release" else "업데이트" if kind_raw == "Expansion" else "출시"
            detail_bits = [cells[6] if len(cells) > 6 and cells[6] else cells[5],
                           {"Original": "신작", "Full release": "정식 출시", "Expansion": "확장팩",
                            "Remake": "리메이크", "Remaster": "리마스터", "Port": "이식",
                            "Early access": "앞서 해보기"}.get(kind_raw, "")]
            out.append({
                "date": when, "title": display, "type": kind,
                "detail": " · ".join(bit for bit in detail_bits if bit),
                "source": "Wikipedia 출시 목록", "game_name": title,
                "image": (seed or {}).get("headerImage") or "",
                "appid": (seed or {}).get("steamAppId"),
                "platforms": platforms, "priority": score,
            })
    # 월별 상한: 신호가 약한 항목이 달을 채우지 않게 점수순으로 자른다.
    by_month: dict[str, list[dict]] = {}
    for item in out:
        by_month.setdefault(item["date"][:7], []).append(item)
    capped = []
    for items in by_month.values():
        capped.extend(sorted(items, key=lambda x: -x["priority"])[:45])
    return capped


def steam_upcoming_priced(floor: str, horizon: str) -> list[dict]:
    """한국어 지원 출시 예정작 중 예약 가격이 공개된 주요작만 고른다.

    피처드 coming_soon 상위권은 출시가 임박한 무명 인디라 품질 신호가 없다.
    가격 공개(2만 원 이상)는 배급 규모를 보여주는 보수적인 신호다.
    """
    out = []
    for start in range(0, 1000, 100):
        params = urllib.parse.urlencode({
            "count": 100, "start": start, "filter": "popularcomingsoon",
            "category1": 998, "cc": "KR", "l": "koreana", "supportedlang": "koreana"})
        try:
            req = urllib.request.Request(
                f"https://store.steampowered.com/search/results/?{params}", headers=UA)
            with urllib.request.urlopen(req, timeout=30) as resp:
                page = resp.read().decode("utf-8", "ignore")
        except Exception as exc:
            print(f"Steam 출시 예정 검색 {start} 건너뜀: {exc}", file=sys.stderr)
            break
        for part in re.split(r'data-ds-appid="', page)[1:]:
            def clean(pattern):
                m = re.search(pattern, part, re.S)
                return html.unescape(re.sub(r"<[^>]+>", " ", m.group(1))).strip() if m else ""
            appid = part.split('"', 1)[0]
            title = clean(r'class="title">(.*?)</span>')
            when = parse_release_date(clean(r'search_released[^>]*>(.*?)</div>'))
            price_text = clean(r'discount_final_price">(.*?)</div>')
            price = int(re.sub(r"[^0-9]", "", price_text) or 0)
            if not title or not when or when < floor or when > horizon or price < 20000:
                continue
            if re.search(r"\b(demo|prologue|playtest)\b", title, re.I):
                continue
            out.append({
                "date": when, "title": title, "type": "출시",
                "detail": f"스팀 예약 {price:,}원", "source": "Steam",
                "game_name": title, "image": "", "appid": int(appid),
                "platforms": ["PC"], "priority": 90,
            })
        time.sleep(0.2)
    return out


def steam_major_updates(games: list[dict], floor: str) -> list[dict]:
    """동접·리뷰 상위 게임의 공식 뉴스에서 대형 업데이트·이벤트만 고른다."""
    ranked = [g for g in games if g.get("steamAppId")]
    ranked.sort(key=lambda g: (g.get("ccu") or 0) * 10 + (g.get("reviewCount") or 0), reverse=True)
    include = re.compile(r"update|season|event|festival|expansion|dlc|new hero|new map|operation|version \d|patch \d|anniversary|playtest|beta test|showcase", re.I)
    exclude = re.compile(r"ban|sale|discount|% off|save up to|merch|soundtrack|hotfix|bugfix|balance update|anti-cheat|trailer|keycap|figurine|nominated|awards? vote|feedback|devlog|developer update", re.I)
    out = []
    for game in ranked[:50]:
        params = urllib.parse.urlencode({
            "appid": game["steamAppId"], "count": 3, "maxlength": 0,
            "feeds": "steam_community_announcements", "format": "json"})
        try:
            payload = get_json(f"https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?{params}", timeout=20)
        except Exception as exc:
            print(f"Steam 뉴스 {game['name']} 건너뜀: {exc}", file=sys.stderr)
            continue
        for news in payload.get("appnews", {}).get("newsitems", []):
            when = datetime.fromtimestamp(news.get("date") or 0, tz=KST).date().isoformat()
            title = (news.get("title") or "").strip()
            if when < floor or len(title) < 12 or not include.search(title) or exclude.search(title):
                continue
            name = game.get("nameKo") or game["name"]
            kind = "테스트" if re.search(r"playtest|beta test", title, re.I) else "이벤트" if re.search(r"event|festival|anniversary", title, re.I) else "업데이트"
            out.append({
                "date": when, "title": f"{name} {kind}", "type": kind,
                "detail": title, "source": "Steam 공식 뉴스", "game_name": game["name"],
                "image": game.get("headerImage") or "", "appid": game["steamAppId"],
                "official": news.get("url") or "", "platforms": ["PC"], "priority": 60,
            })
            break
        time.sleep(0.15)
        if len(out) >= 25:
            break
    return out


def crawl_calendar(games: list[dict]) -> list[dict]:
    today = datetime.now(KST).date()
    # 내년 말까지 등록한다. 확정 날짜가 없는 일정은 만들지 않는다.
    horizon = date(today.year + 1, 12, 31).isoformat()
    floor = (today - timedelta(days=45)).isoformat()
    links = article_links_by_game()
    # 이미 등록된 일정의 썸네일은 재사용한다. 매일 가볍게 확인하는 실행에서
    # 같은 이미지를 매번 다시 찾지 않기 위해서다.
    known_images = {}
    if SCHEDULE.exists():
        try:
            for e in json.loads(SCHEDULE.read_text(encoding="utf-8")):
                if e.get("image"):
                    known_images[norm_key(e.get("title", ""))] = e["image"]
        except Exception:
            pass
    events: list[dict] = []

    def add(when: str, title: str, kind: str, detail: str, source: str, game_name: str = "",
            image: str = "", appid: int | None = None, platforms: list[str] | None = None,
            official: str = "", priority: int = 0):
        if not when or when < floor or when > horizon or not title:
            return
        key = norm_key(game_name or title)
        item = {"date": when, "title": title, "type": kind, "detail": detail, "source": source}
        seed = next((g for g in games
                     if norm_key(g["name"]) == key or norm_key(g.get("nameKo") or "") == key), None)
        if seed:
            item["gameSlug"] = seed["slug"]
            image = image or seed.get("headerImage") or ""
        image = real_image(image) or known_images.get(norm_key(title), "")
        if not image:
            image = real_image(find_image(title, game_name))
        if not image:
            # 썸네일은 필수다. 실제 이미지를 못 찾은 일정은 등록하지 않는다.
            print(f"썸네일 없어 일정 제외: {when} {title}", file=sys.stderr)
            return
        item["image"] = image
        if key in links:
            item["link"] = links[key]
        appid = appid or (seed or {}).get("steamAppId")
        if official:
            item["official"] = official
        elif source == "Epic Games":
            item["official"] = "https://store.epicgames.com/ko/free-games"
        elif appid:
            item["official"] = f"https://store.steampowered.com/app/{appid}/"
        elif source == "Steam":
            item["official"] = "https://store.steampowered.com/"
        item["platforms"] = platforms or platform_families(detail) or (["PC"] if appid else [])
        if priority:
            item["priority"] = priority
        events.append(item)

    def add_raw(raw: dict):
        add(raw["date"], raw["title"], raw["type"], raw.get("detail", ""), raw["source"],
            raw.get("game_name", ""), raw.get("image", ""), raw.get("appid"),
            raw.get("platforms"), raw.get("official", ""), raw.get("priority", 0))

    # 1) 주요 게임 DB의 확정 출시일 (과거 45일~미래, 월별 화면을 채운다)
    for game in games:
        if game.get("steamAppId") and game.get("releaseDate") and floor <= game["releaseDate"] <= horizon \
                and ((game.get("reviewCount") or 0) >= 1000 or (game.get("ccu") or 0) >= 200):
            add(game["releaseDate"], game.get("nameKo") or game["name"], "출시",
                " · ".join(game.get("platforms") or []) or "스팀 출시",
                "Steam", game["name"], game.get("headerImage") or "",
                game.get("steamAppId"), ["PC"], priority=55)

    # 2) 멀티플랫폼 주요 출시작 (Wikipedia 색인 + 품질 필터)
    for raw in wikipedia_releases(games, floor, horizon):
        add_raw(raw)

    # 3) 예약 가격이 공개된 스팀 주요 출시 예정작
    for raw in steam_upcoming_priced(floor, horizon):
        add_raw(raw)

    # 4) 동접 상위 게임의 대형 업데이트·이벤트 (Steam 공식 뉴스)
    for raw in steam_major_updates(games, floor):
        add_raw(raw)

    # 5) Steam 피처드 할인: 게임마다 쪼개지 않고 종료일별로 한 건으로 통합한다.
    try:
        featured = get_json("https://store.steampowered.com/api/featuredcategories/?cc=KR&l=koreana")
        by_end: dict[str, list[dict]] = {}
        seen_discount: set[int] = set()
        for section in ("specials", "top_sellers"):
            for item in (featured.get(section) or {}).get("items", []):
                appid, expires = item.get("id"), item.get("discount_expiration")
                if not appid or not expires or appid in seen_discount:
                    continue
                seen_discount.add(appid)
                when = datetime.fromtimestamp(expires, tz=KST).date().isoformat()
                by_end.setdefault(when, []).append(item)
        for when, items in by_end.items():
            names = ", ".join(item["name"] for item in items[:4])
            add(when, "스팀 주요 할인 종료", "할인",
                f"{names} 등 {len(items)}개 게임 할인 종료", "Steam", "",
                (items[0].get("header_image") or ""), None, ["PC"],
                "https://store.steampowered.com/specials", priority=40)
    except Exception as exc:
        print(f"Steam 피처드 건너뜀: {exc}", file=sys.stderr)

    # 6) Epic 무료 배포 시작·종료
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
                            "에픽게임즈 스토어 기간 한정 무료 배포", "Epic Games", title,
                            image or "", None, ["PC"], priority=50)
                    if end:
                        add(end, f"{title} 에픽 무료 배포 종료", "이벤트",
                            "에픽게임즈 스토어 무료 배포 마감", "Epic Games", title,
                            image or "", None, ["PC"], priority=45)
    except Exception as exc:
        print(f"Epic 프로모션 건너뜀: {exc}", file=sys.stderr)

    # 중복 제거: 같은 날짜·게임·유형이면 신호가 강한 쪽(플랫폼 정보 많은 쪽)을 남긴다.
    unique: dict[tuple, dict] = {}
    for event in events:
        # 지역·시간대 차이로 하루 이틀 어긋난 같은 일정은 하나로 합친다.
        key = (norm_key(event["title"]), event["type"])
        old = unique.get(key)
        if old and abs((date.fromisoformat(event["date"]) - date.fromisoformat(old["date"])).days) > 7:
            key = (key[0], key[1], event["date"])
            old = unique.get(key)
        if not old or (event.get("priority", 0), len(event.get("platforms", []))) > \
                (old.get("priority", 0), len(old.get("platforms", []))):
            unique[key] = event
    return sorted(unique.values(), key=lambda e: (e["date"], -e.get("priority", 0), e["title"]))


def merge_schedule(crawled: list[dict]) -> list[dict]:
    """기존 기사 일정(link가 /posts/)은 보존하고 크롤링 일정으로 교체·병합한다."""
    existing = []
    if SCHEDULE.exists():
        try:
            existing = json.loads(SCHEDULE.read_text(encoding="utf-8"))
        except Exception:
            existing = []
    floor = (datetime.now(KST).date() - timedelta(days=45)).isoformat()
    kept = [{**e, "platforms": e.get("platforms") or []} for e in existing if str(e.get("link", "")).startswith("/posts/")
            and not e.get("source") and str(e.get("date", "")) >= floor]
    merged: dict[tuple, dict] = {}
    for event in kept + crawled:
        merged.setdefault((event["date"], event["title"], event["type"]), event)
    return sorted(merged.values(), key=lambda e: (e["date"], -e.get("priority", 0), e["title"]))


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


def light_calendar_check() -> int:
    """일정만 가볍게 확인한다. 게임 DB 전체 크롤링·보강은 하지 않는다.

    기존 6시간 주기 워크플로 안에서 하루 한 번만 돌려, 새로 확정된
    출시일·업데이트·할인·무료 배포를 schedule.json에 추가한다.
    """
    games = list(load_existing_games().values())
    if not games:
        print("게임 DB가 비어 있어 가벼운 일정 확인 중단", file=sys.stderr)
        return 1
    crawled = crawl_calendar(games)
    schedule = merge_schedule(crawled)
    SCHEDULE.write_text(json.dumps(schedule, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"가벼운 일정 확인: 크롤링 일정 {len(crawled)}건, 전체 일정 {len(schedule)}건")
    return 0


def main() -> int:
    if os.environ.get("CALENDAR_LIGHT") == "1" or "--light" in sys.argv:
        return light_calendar_check()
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
    # 시리즈 표시명 언어 통일(영어·한국어 혼합 금지)을 등록 전에 적용한다.
    unify_series_names(games)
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
