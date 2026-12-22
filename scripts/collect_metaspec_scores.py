"""메타스펙 게임 DB 전수 보완·스코어 다중 출처 수집.

기본 실행(자동 수집 워크플로가 6시간마다 호출)은 전체 게임을 대상으로
아직 수집한 적 없거나 오래된 게임, 빈 필드가 많은 게임부터 DAILY_BATCH개씩
회전 수집한다. 주요 게임 500개는 기본 활성화(metascoreEnabled) 대상이다.
--all을 주면 전체(또는 --offset/--limit 구간)를 한 번에 수집하고,
--headers-only는 썸네일(headerImage) 응답만 전수 확인한다.

출처는 스팀(appdetails·appreviews), 애플 앱스토어, 구글 플레이,
갤럭시 스토어, 에픽게임즈, 오픈크리틱, 메타크리틱이며 제목이 정확히
일치하는 실제 점수만 저장한다. 찾지 못한 출처는 평균에서 빠지고
점수를 추정하지 않는다. 전수 수집(--all)에서는 일시적 실패로 기존
점수를 지우지 않는다.
"""
from __future__ import annotations
import argparse, html as html_lib, http.client, json, re, sys, threading, time, unicodedata
import urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAMES_DB = ROOT / "src" / "data" / "games-db.json"
DEFAULT_ENABLED = 500
DAILY_BATCH = 50
UA = {"User-Agent": "Mozilla/5.0 MetaSpec score collector", "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"}

PRESERVE = False          # 전수 수집 시 기존 점수를 실패로 지우지 않는다
HEADER_CANDIDATES = {}    # slug -> 공식 이미지 후보(스팀 header/앱스토어 아트워크)
STEAMSPY = {}             # appid -> SteamSpy 전수 목록 행(긍정/부정 평가 수)
STEAM_REVIEWS_BLOCKED = False
STATS = {}
_STATS_LOCK = threading.Lock()

def stat(key, n=1):
    with _STATS_LOCK:
        STATS[key] = STATS.get(key, 0) + n

def fetch(url, data=None, headers=None, timeout=15):
    for attempt in range(3):
        req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return res.status, res.read().decode("utf-8", "replace")
        except http.client.IncompleteRead as exc:
            return 200, exc.partial.decode("utf-8", "replace")
        except urllib.error.HTTPError as exc:
            try: body = exc.read().decode("utf-8", "replace")
            except Exception: body = ""
            if exc.code in (429, 503) and attempt < 2:
                stat(f"http_{exc.code}_retry"); time.sleep(3 * (attempt + 1)); continue
            return exc.code, body
        except Exception as exc:
            if attempt < 2:
                time.sleep(2 * (attempt + 1)); continue
            print(f"수집 호출 실패 {url[:90]}: {exc}", file=sys.stderr); return 0, ""

def get_json(url, timeout=20):
    status, text = fetch(url, timeout=timeout)
    if status != 200: return status, None
    try: return status, json.loads(text)
    except Exception: return status, None

def norm(v): return re.sub(r"[^0-9a-z가-힣]+", "", unicodedata.normalize("NFKC", str(v or "")).lower())
def slugify(v):
    t = unicodedata.normalize("NFKD", str(v or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", t)).strip("-")
def names(g): return [str(g[k]) for k in ("name", "nameKo") if g.get(k)]
def exact_name(g, cand):
    c = norm(cand); ns = names(g)
    variants = {norm(n) for n in ns}
    if len(ns) == 2: variants |= {norm(ns[0]+ns[1]), norm(ns[1]+ns[0])}
    # 별칭도 정확히 일치하면 같은 게임으로 본다(예: 배틀그라운드).
    variants |= {norm(a) for a in (g.get("aliases") or [])}
    return bool(c) and c in variants
def clear(g, *keys):
    if PRESERVE: return
    for k in keys: g.pop(k, None)
def add_platform(g, label):
    plats = list(g.get("platforms") or [])
    if label not in plats: plats.append(label)
    g["platforms"] = plats

def load_steamspy():
    """SteamSpy 전수 목록(소유자 상위 약 1,856개)으로 긍정률을 한 번에 받는다."""
    if STEAMSPY: return
    for page in range(4):
        status, data = get_json(f"https://steamspy.com/api.php?request=all&page={page}", timeout=30)
        if status != 200 or not isinstance(data, dict) or not data:
            stat(f"steamspy_fail_{status}"); break
        for appid, row in data.items():
            try: STEAMSPY[int(appid)] = row
            except (TypeError, ValueError): pass
        if len(data) < 1000: break
    stat("steamspy_games", len(STEAMSPY))

def collect_steam(g):
    global STEAM_REVIEWS_BLOCKED
    if not g.get("steamAppId"): return
    row = STEAMSPY.get(int(g["steamAppId"]))
    if row:
        pos, neg = int(row.get("positive") or 0), int(row.get("negative") or 0)
        total = pos + neg
        if total > 0: g["reviewCount"] = total
        # 표본 100개 미만 긍정률은 노이즈라 저장하지 않는다(기존 기준 유지).
        if total >= 100:
            g["positiveRate"] = round(pos / total * 100); stat("steam_positive_rate_steamspy")
        elif total > 0:
            stat("steam_reviews_below_100")
        if row.get("owners"): g["owners"] = row["owners"]
        if row.get("ccu") is not None: g["ccu"] = int(row["ccu"])
        if not g.get("developer") and row.get("developer"): g["developer"] = row["developer"]
        if not g.get("publisher") and row.get("publisher"): g["publisher"] = row["publisher"]
        return
    if STEAM_REVIEWS_BLOCKED:
        stat("steam_reviews_blocked_skip"); return
    status, text = fetch(f"https://store.steampowered.com/appreviews/{g['steamAppId']}?json=1&language=all&purchase_type=all&num_per_page=0")
    try: data = json.loads(text) if status == 200 else None
    except Exception: data = None
    if not data:
        # 봇 차단으로 스토어 홈 HTML이 돌아오는 환경에서는 반복 호출하지 않는다.
        if status == 200 and text.lstrip().startswith("<"):
            STEAM_REVIEWS_BLOCKED = True; stat("steam_reviews_blocked_html")
        else:
            stat(f"steam_reviews_fail_{status}")
        return
    s = data.get("query_summary") or {}
    total = int(s.get("total_positive") or 0) + int(s.get("total_negative") or 0)
    if total > 0: g["reviewCount"] = total
    if total >= 100:
        g["positiveRate"] = round(int(s["total_positive"]) / total * 100)
        stat("steam_positive_rate")
    elif total > 0:
        stat("steam_reviews_below_100")

def parse_release_date(raw):
    raw = str(raw or "").strip()
    m = re.search(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", raw)
    if m: return f"{int(m[1]):04d}-{int(m[2]):02d}-{int(m[3]):02d}"
    for fmt in ("%d %b, %Y", "%b %d, %Y", "%d %B, %Y", "%B %d, %Y", "%Y-%m-%d"):
        try: return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError: pass
    return None

def clean_text(raw, limit=600):
    text = html_lib.unescape(re.sub(r"<[^>]+>", " ", str(raw or "")))
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit].strip() or None

def collect_steam_details(g):
    if not g.get("steamAppId"): return
    status, payload = get_json(f"https://store.steampowered.com/api/appdetails?appids={g['steamAppId']}&cc=kr&l=koreana")
    entry = (payload or {}).get(str(g["steamAppId"]), {}) if status == 200 else {}
    data = entry.get("data") if entry.get("success") else None
    fallback = False
    if not data:
        # 한국 지역 차단 게임(로스트아크 등)은 미국 상점 정보로 빈 필드만 채운다.
        status, payload = get_json(f"https://store.steampowered.com/api/appdetails?appids={g['steamAppId']}&cc=us&l=english")
        entry = (payload or {}).get(str(g["steamAppId"]), {}) if status == 200 else {}
        data = entry.get("data") if entry.get("success") else None
        fallback = bool(data)
    if not data:
        stat(f"steam_details_fail_{status}"); return
    stat("steam_details_us_fallback" if fallback else "steam_details")
    if data.get("header_image"): HEADER_CANDIDATES[g["slug"]] = data["header_image"]
    if not g.get("headerImage") and data.get("header_image"): g["headerImage"] = data["header_image"]
    if data.get("is_free"): g["priceKrw"] = 0
    elif fallback:
        stat("steam_price_unavailable_kr")  # 미국 가격은 원화 가격으로 쓰지 않는다
    elif (data.get("price_overview") or {}).get("final") is not None:
        g["priceKrw"] = round(data["price_overview"]["final"] / 100)
    else:
        stat("steam_price_unavailable_kr")
    langs = str(data.get("supported_languages") or "")
    if langs: g["koreanSupport"] = bool(re.search(r"Korean|한국어", langs, re.I))
    platforms = [label for k, label in (("windows", "Windows"), ("mac", "macOS"), ("linux", "Linux")) if (data.get("platforms") or {}).get(k)]
    if platforms:
        merged = platforms + [p for p in (g.get("platforms") or []) if p in ("iOS", "Android")]
        g["platforms"] = merged
    genre_ko = {"Action": "액션", "Adventure": "어드벤처", "Casual": "캐주얼", "Indie": "인디",
                "Massively Multiplayer": "대규모 멀티플레이어", "Racing": "레이싱", "RPG": "RPG",
                "Simulation": "시뮬레이션", "Sports": "스포츠", "Strategy": "전략",
                "Free to Play": "무료 플레이", "Early Access": "앞서 해보기"}
    genres = [genre_ko.get(x.get("description"), x.get("description")) if fallback else x.get("description")
              for x in (data.get("genres") or []) if x.get("description")]
    if genres and not g.get("genres"): g["genres"] = genres
    if not g.get("releaseDate"):
        parsed = parse_release_date((data.get("release_date") or {}).get("date"))
        if parsed: g["releaseDate"] = parsed
    if not g.get("developer") and data.get("developers"): g["developer"] = ", ".join(data["developers"])
    if not g.get("publisher") and data.get("publishers"): g["publisher"] = ", ".join(data["publishers"])
    if fallback:
        if not g.get("descriptionEn"):
            desc = clean_text(data.get("short_description"))
            if desc: g["descriptionEn"] = desc
    elif not g.get("description"):
        desc = clean_text(data.get("short_description"))
        if desc: g["description"] = desc
    if not g.get("nameKo") and re.search(r"[가-힣]", str(data.get("name") or "")):
        g["nameKo"] = data["name"]
    # 스팀 상점에 실린 메타크리틱 점수는 같은 게임의 실제 점수다.
    # 메타크리틱 검색이 실패할 때의 폴백으로만 쓰고, 검색 성공 시 덮어쓴다.
    meta = data.get("metacritic") or {}
    if meta.get("score") and not g.get("metacriticScore"):
        g["metacriticScore"] = int(meta["score"])
        m = re.search(r"metacritic\.com/game/([^/?#]+)", str(meta.get("url") or ""))
        if m: g["metacriticSlug"] = m.group(1)
        stat("metacritic_from_steam")
    g["enrichedAt"] = date.today().isoformat()

def apply_apple(g, row, min_count=100):
    rating, count = row.get("averageUserRating"), int(row.get("userRatingCount") or 0)
    if not rating or count < min_count: return False
    g["appStoreId"] = int(row["trackId"]); g["appStoreRating"] = round(float(rating), 2); g["appStoreRatingCount"] = count
    if row.get("bundleId") and not g.get("bundleId"): g["bundleId"] = row["bundleId"]
    stat("apple_rating")
    return True

def apply_apple_info(g, row):
    """앱스토어에서 확인된 같은 게임의 기본 정보를 빈 필드에만 채운다."""
    g["appStoreId"] = int(row["trackId"])
    if row.get("bundleId") and not g.get("bundleId"): g["bundleId"] = row["bundleId"]
    if row.get("artworkUrl512"): HEADER_CANDIDATES.setdefault(g["slug"], row["artworkUrl512"])
    if not g.get("headerImage") and row.get("artworkUrl512"): g["headerImage"] = row["artworkUrl512"]
    if not g.get("description"):
        desc = clean_text(row.get("description"), limit=500)
        if desc: g["description"] = desc
    if not g.get("genres") and row.get("genres"): g["genres"] = list(row["genres"])
    if not g.get("releaseDate") and row.get("releaseDate"):
        g["releaseDate"] = str(row["releaseDate"])[:10]
    if not g.get("developer") and row.get("artistName"): g["developer"] = row["artistName"]
    if not g.get("publisher") and row.get("artistName"): g["publisher"] = row["artistName"]
    add_platform(g, "iOS")
    if "koreanSupport" not in g and row.get("languageCodesISO2A"):
        g["koreanSupport"] = "KO" in row["languageCodesISO2A"]
    if not g.get("steamAppId") and "priceKrw" not in g and row.get("price") is not None:
        g["priceKrw"] = round(float(row["price"]))

def collect_apple_search(g):
    if g.get("appStoreId"): return
    for term in names(g):
        url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({"term": term, "country": "KR", "media": "software", "entity": "software", "limit": 10})
        status, data = get_json(url)
        if status != 200 or not data:
            stat(f"apple_search_fail_{status}"); continue
        for row in data.get("results", []):
            if row.get("primaryGenreName") not in ("Games", "게임"): continue
            if exact_name(g, row.get("trackName")):
                apply_apple_info(g, row); apply_apple(g, row)
                stat("apple_match"); return
    stat("apple_no_match")
    clear(g, "appStoreRating", "appStoreRatingCount")

def parse_aggregate(html):
    m = re.search(r'"aggregateRating"\s*:\s*\{(.{0,600}?)\}', html, re.S)
    if not m: return None
    block = m.group(1)
    rating = re.search(r'"ratingValue"\s*:\s*"?([0-9.]+)"?', block)
    count = re.search(r'"(?:ratingCount|reviewCount)"\s*:\s*"?([0-9]+)"?', block)
    return (float(rating.group(1)), int(count.group(1))) if rating and count else None

def page_title(html):
    m = re.search(r'<meta property="og:title" content="([^"]+)"', html) or re.search(r"<title[^>]*>([^<]+)</title>", html)
    return re.sub(r"\s*(?:[-|]\s*)?(Google Play 앱|Galaxy Store|OpenCritic|Reviews - OpenCritic|Reviews)\s*$", "", m.group(1) if m else "").strip()

def package_candidates(g, store):
    bundle = str(g.get("bundleId") or "")
    if store == "galaxy":
        base = g.get("galaxyPackageId") or g.get("googlePlayPackageId") or bundle
        values = [base]
        if base and not str(base).endswith(".samsung"): values.append(str(base) + ".samsung")
        if bundle and bundle != base: values.append(bundle)
    else:
        values = [g.get("googlePlayPackageId"), bundle]
    if store == "google" and bundle.endswith(".samsung"): values.append(bundle[:-8])
    return list(dict.fromkeys(str(v) for v in values if v))

def _package_page(g, store, package):
    url = (f"https://galaxystore.samsung.com/detail/{urllib.parse.quote(package)}?cntyCd=KOR" if store == "galaxy"
           else "https://play.google.com/store/apps/details?" + urllib.parse.urlencode({"id": package, "hl": "ko", "gl": "KR"}))
    status, html = fetch(url)
    if status != 200: return status, None
    agg = parse_aggregate(html)
    if not agg or not exact_name(g, page_title(html)): return status, None
    rating, count = agg
    if 0 < rating <= 5 and count >= 10: return status, (rating, count)
    return status, None

def collect_package_store(g, store):
    rk = "galaxyRating" if store == "galaxy" else "googlePlayRating"
    ck, pk = rk + "Count", "galaxyPackageId" if store == "galaxy" else "googlePlayPackageId"
    candidates = package_candidates(g, store)
    # 구글 플레이는 모바일판이 확인된 게임만 검색으로 패키지를 찾는다.
    if store == "google" and not g.get("googlePlayPackageId") and (g.get("appStoreId") or g.get("bundleId")):
        term = g.get("nameKo") or g.get("name")
        url = "https://play.google.com/store/search?" + urllib.parse.urlencode({"q": term, "c": "apps", "hl": "ko", "gl": "KR"})
        status, html = fetch(url)
        if status == 200:
            found = list(dict.fromkeys(re.findall(r"/store/apps/details\?id=([a-zA-Z0-9_.]+)", html)))[:3]
            candidates = list(dict.fromkeys(found + candidates))
            stat("google_search")
        else:
            stat(f"google_search_fail_{status}")
    if not candidates:
        stat(f"{store}_no_package"); clear(g, rk, ck); return
    definitive = False
    for package in candidates:
        status, hit = _package_page(g, store, package)
        if status == 404: definitive = True; continue
        if status != 200:
            stat(f"{store}_fail_{status}"); continue
        definitive = True
        if hit:
            g[rk] = round(hit[0], 2); g[ck] = hit[1]; g[pk] = package
            if store == "google": add_platform(g, "Android")
            stat(f"{store}_rating"); return
    stat(f"{store}_no_match")
    if definitive: clear(g, rk, ck, pk)

def collect_metacritic(g):
    if not names(g): return
    status, data = get_json(f"https://backend.metacritic.com/finder/metacritic/search/{urllib.parse.quote(names(g)[0])}/web?limit=30")
    if status != 200 or not data:
        stat(f"metacritic_fail_{status}"); return
    items = [i for i in (data.get("data") or {}).get("items", []) if i.get("typeId") == 13 and exact_name(g, i.get("title")) and (i.get("criticScoreSummary") or {}).get("score")]
    if not items:
        stat("metacritic_no_match"); clear(g, "metacriticScore", "metacriticSlug"); return
    year = int(str(g.get("releaseDate") or "")[:4] or 0)
    if year:
        items.sort(key=lambda i: abs(int(i.get("premiereYear") or year) - year))
        if len(items) > 1 and abs(int(items[0].get("premiereYear") or year)-year) == abs(int(items[1].get("premiereYear") or year)-year) and items[0]["criticScoreSummary"]["score"] != items[1]["criticScoreSummary"]["score"]:
            stat("metacritic_ambiguous"); clear(g, "metacriticScore", "metacriticSlug"); return
    elif len({i["criticScoreSummary"]["score"] for i in items}) > 1:
        stat("metacritic_ambiguous"); clear(g, "metacriticScore", "metacriticSlug"); return
    g["metacriticScore"] = int(items[0]["criticScoreSummary"]["score"]); g["metacriticSlug"] = items[0].get("slug")
    stat("metacritic_rating")

def opencritic_index():
    index = {}
    for page in range(1, 6):
        status, text = fetch(f"https://opencritic.com/sitemap_games_{page}.xml")
        if status == 200:
            for gid, slug in re.findall(r"opencritic\.com/game/(\d+)/([a-z0-9-]+)", text): index.setdefault(slug, gid)
    return index

def collect_opencritic(g, index):
    candidates = list(dict.fromkeys(str(v) for v in (g.get("opencriticSlug"), slugify(g.get("name")), g.get("slug")) if v))
    slug = next((c for c in candidates if c in index), None)
    if not slug:
        stat("opencritic_not_in_sitemap")
        if index: clear(g, "opencriticScore", "opencriticReviewCount", "opencriticId", "opencriticSlug")
        return
    status, html = fetch(f"https://opencritic.com/game/{index[slug]}/{slug}")
    if status != 200:
        stat(f"opencritic_fail_{status}"); return
    agg = parse_aggregate(html)
    if not agg or not exact_name(g, page_title(html)) or not (0 < agg[0] <= 100 and agg[1] >= 5):
        stat("opencritic_no_score")
        clear(g, "opencriticScore", "opencriticReviewCount", "opencriticId", "opencriticSlug"); return
    g["opencriticScore"] = round(agg[0], 1); g["opencriticReviewCount"] = agg[1]
    g["opencriticId"] = int(index[slug]); g["opencriticSlug"] = slug
    stat("opencritic_rating")

def collect_epic(g):
    candidates = list(dict.fromkeys(str(v) for v in (g.get("epicSlug"), slugify(g.get("name")), g.get("slug")) if v))
    namespace = slug = None
    for cand in candidates:
        # 한국어 페이지는 제품명이 번역돼 있어 영어 페이지로 제목을 대조한다.
        status, text = fetch(f"https://store-content-ipv4.ak.epicgames.com/api/en/content/products/{urllib.parse.quote(cand)}")
        if status != 200: continue
        name_m = re.search(r'"productName"\s*:\s*"([^"]+)"', text)
        ns_m = re.search(r'"namespace"\s*:\s*"([^"]+)"', text)
        if name_m and ns_m and exact_name(g, name_m.group(1)):
            namespace, slug = ns_m.group(1), cand; break
    if not namespace:
        stat("epic_no_match"); clear(g, "epicRating", "epicRatingCount", "epicNamespace", "epicSlug"); return
    g["epicNamespace"], g["epicSlug"] = namespace, slug
    stat("epic_match")
    query = "query getProductRatingsPolls($namespace: String!, $locale: String) { RatingsPolls { getProduct(namespace: $namespace, locale: $locale) { averageRating pollResult { id total } } } }"
    status, text = fetch("https://store.epicgames.com/graphql", data=json.dumps({"query": query, "variables": {"namespace": namespace, "locale": "ko"}}).encode(), headers={"Content-Type": "application/json", "Accept": "application/json"})
    if status != 200:
        stat(f"epic_rating_fail_{status}"); return
    try: product = json.loads(text)["data"]["RatingsPolls"]["getProduct"]
    except Exception: return
    rating = (product or {}).get("averageRating")
    if not rating or not (0 < float(rating) <= 5): clear(g, "epicRating", "epicRatingCount"); return
    g["epicRating"] = round(float(rating), 2)
    totals = [int(p.get("total") or 0) for p in (product.get("pollResult") or [])]
    if totals: g["epicRatingCount"] = max(totals)
    stat("epic_rating")

def header_status(url):
    if not url: return 0
    for method, headers in (("HEAD", {}), ("GET", {"Range": "bytes=0-0"})):
        req = urllib.request.Request(url, method=method, headers={**UA, **headers})
        try:
            with urllib.request.urlopen(req, timeout=15) as res:
                res.read(1)
                if res.status in (200, 206): return res.status
                last = res.status
        except urllib.error.HTTPError as exc:
            last = exc.code
            if exc.code not in (403, 405, 501): return exc.code
        except Exception:
            last = 0
    return last

def check_headers(games, workers=16):
    """썸네일이 실제로 응답하는지 전수 확인하고, 깨진 것은 공식 이미지로 교체한다."""
    def one(g):
        status = header_status(g.get("headerImage"))
        if status in (200, 206): return None
        candidates = [HEADER_CANDIDATES.get(g["slug"])]
        if g.get("steamAppId"):
            candidates.append(f"https://cdn.akamai.steamstatic.com/steam/apps/{g['steamAppId']}/header.jpg")
            candidates.append(f"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{g['steamAppId']}/header.jpg")
        if g.get("steamAppId"):
            for cc, lang in (("kr", "koreana"), ("us", "english")):
                _, payload = get_json(f"https://store.steampowered.com/api/appdetails?appids={g['steamAppId']}&cc={cc}&l={lang}")
                entry = (payload or {}).get(str(g["steamAppId"]), {})
                data = entry.get("data") if entry.get("success") else None
                if data:
                    candidates += [data.get("header_image"), data.get("capsule_image")]
                    break
        for cand in candidates:
            if cand and cand != g.get("headerImage") and header_status(cand) in (200, 206):
                old = g.get("headerImage"); g["headerImage"] = cand
                stat("header_replaced")
                return {"slug": g["slug"], "name": g.get("name"), "old": old, "oldStatus": status, "new": cand}
        stat("header_broken_unresolved")
        return {"slug": g["slug"], "name": g.get("name"), "old": g.get("headerImage"), "oldStatus": status, "new": None}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        results = [r for r in pool.map(one, games) if r]
    return results

def collect_batch(games, batch, workers=8, progress=None):
    today = date.today()
    for g in games[:DEFAULT_ENABLED]: g["metascoreEnabled"] = True
    apple_ids = [str(g["appStoreId"]) for g in batch if g.get("appStoreId")]
    apple = {}
    for i in range(0, len(apple_ids), 100):
        chunk = apple_ids[i:i + 100]
        status, data = get_json(f"https://itunes.apple.com/lookup?id={','.join(chunk)}&country=KR")
        if status == 200 and data:
            apple.update({str(r["trackId"]): r for r in data.get("results", [])})
        else:
            stat(f"apple_lookup_fail_{status}")
    if any(g.get("steamAppId") for g in batch): load_steamspy()
    oc_index = opencritic_index()
    if not oc_index: stat("opencritic_index_empty")
    def one(g):
        collect_steam(g); collect_steam_details(g)
        row = apple.get(str(g.get("appStoreId")))
        if row:
            apply_apple_info(g, row)
            # 카탈로그에 이미 있는 모바일 게임은 표본이 적어도 실제 평점을 갱신한다.
            apply_apple(g, row, min_count=1)
        else:
            collect_apple_search(g)
        collect_package_store(g, "google"); collect_package_store(g, "galaxy")
        collect_epic(g); collect_opencritic(g, oc_index); collect_metacritic(g)
        g["metascoreCollectedAt"] = today.isoformat()
    done = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for _ in pool.map(one, batch):
            done += 1
            if progress and done % 100 == 0: progress(done, len(batch))
    return len(batch)

def empty_count(g):
    return sum(1 for k in ("description", "genres", "platforms", "releaseDate", "developer", "headerImage")
               if not g.get(k)) + (0 if "priceKrw" in g else 1) + (0 if "koreanSupport" in g else 1)

def save(payload, games):
    payload["games"] = games
    payload["updatedAt"] = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    GAMES_DB.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

def main(argv=None):
    global PRESERVE
    p = argparse.ArgumentParser()
    p.add_argument("--limit", type=int)
    p.add_argument("--offset", type=int)
    p.add_argument("--slugs")
    p.add_argument("--all", action="store_true", help="전체 게임 대상(구간 지정 가능), 기존 점수 보존")
    p.add_argument("--workers", type=int, default=8)
    p.add_argument("--check-headers", action="store_true", help="수집 후 배치 썸네일 응답 확인")
    p.add_argument("--headers-only", action="store_true", help="썸네일 전수 확인만 수행")
    p.add_argument("--report", help="수집 통계·깨진 썸네일 목록을 JSON으로 저장할 경로")
    args = p.parse_args(argv)
    payload = json.loads(GAMES_DB.read_text(encoding="utf-8")); games = payload.get("games", [])
    if not games: print("게임 DB가 비어 있어 중단", file=sys.stderr); return 1
    started = time.time()
    header_results = []
    if args.headers_only:
        batch = games[args.offset or 0:(args.offset or 0) + args.limit] if args.limit else games[args.offset or 0:]
        header_results = check_headers(batch, workers=max(args.workers, 16))
        save(payload, games)
        print(f"썸네일 전수 확인 {len(batch)}개, 깨짐 {len(header_results)}개, "
              f"교체 {sum(1 for r in header_results if r['new'])}개, 미해결 {sum(1 for r in header_results if not r['new'])}개")
    else:
        if args.slugs:
            wanted = {s.strip() for s in args.slugs.split(",") if s.strip()}
            batch = [g for g in games if g.get("slug") in wanted]
        elif args.all:
            PRESERVE = True
            start = args.offset or 0
            batch = games[start:start + args.limit] if args.limit else games[start:]
        else:
            # 자동 수집: 전체 게임 중 미수집·오래된 순, 빈 필드 많은 순으로 회전한다.
            # 새로 들어온 게임은 수집 기록이 없어 맨 앞에서 먼저 채워진다.
            PRESERVE = True
            args.check_headers = True  # 회전 수집분 썸네일도 함께 전수 확인한다
            pool = sorted(games, key=lambda g: (g.get("metascoreCollectedAt") or "", -empty_count(g)))
            batch = pool[:args.limit or DAILY_BATCH]
        def progress(done, total):
            elapsed = time.time() - started
            eta = elapsed / done * (total - done) if done else 0
            print(f"진행 {done}/{total} ({done / total:.0%}), 남은 {total - done}개, "
                  f"경과 {elapsed:.0f}초, 예상 잔여 {eta:.0f}초", flush=True)
        # 100개 단위로 나눠 중간 저장한다(중단돼도 진행분이 남는다).
        for i in range(0, len(batch), 100):
            chunk = batch[i:i + 100]
            collect_batch(games, chunk, workers=args.workers,
                          progress=lambda d, t, i=i: progress(i + d, len(batch)))
            if args.check_headers:
                header_results += check_headers(chunk, workers=max(args.workers, 16))
            save(payload, games)
            progress(min(i + 100, len(batch)), len(batch))
        counts = {k: sum(1 for g in batch if g.get(k)) for k in ("positiveRate", "appStoreRating", "googlePlayRating", "galaxyRating", "epicRating", "opencriticScore", "metacriticScore")}
        print(f"메타스펙 스코어 수집 {len(batch)}개, 출처별 확인 {counts}")
        if args.check_headers:
            print(f"썸네일 깨짐 {len(header_results)}개, 교체 {sum(1 for r in header_results if r['new'])}개, "
                  f"미해결 {sum(1 for r in header_results if not r['new'])}개")
    print(f"통계 {dict(sorted(STATS.items()))}, 소요 {time.time() - started:.0f}초")
    if args.report:
        Path(args.report).write_text(json.dumps(
            {"stats": STATS, "headers": header_results}, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0

if __name__ == "__main__": sys.exit(main())
