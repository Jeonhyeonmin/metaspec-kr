"""메타스펙 스코어 다중 출처 수집. 부하를 줄이기 위해 나눠서만 수집한다.

주요 게임 500개는 기본 활성화로 하루 50개씩 회전 수집한다.
출처는 스팀, 애플 앱스토어, 구글 플레이, 갤럭시 스토어, 에픽게임즈,
오픈크리틱, 메타크리틱이며 제목이 정확히 일치하는 실제 점수만 저장한다.
찾지 못한 출처는 평균에서 빠지고 점수를 추정하지 않는다.
"""
from __future__ import annotations
import argparse, http.client, json, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAMES_DB = ROOT / "src" / "data" / "games-db.json"
DEFAULT_ENABLED = 500
DAILY_BATCH = 50
UA = {"User-Agent": "Mozilla/5.0 MetaSpec score collector", "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"}

def fetch(url, data=None, headers=None, timeout=20):
    req = urllib.request.Request(url, data=data, headers={**UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.read().decode("utf-8", "replace")
    except http.client.IncompleteRead as exc:
        return 200, exc.partial.decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        try: return exc.code, exc.read().decode("utf-8", "replace")
        except Exception: return exc.code, ""
    except Exception as exc:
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
    return bool(c) and c in variants
def clear(g, *keys):
    for k in keys: g.pop(k, None)

def collect_steam(g):
    if not g.get("steamAppId"): return
    status, data = get_json(f"https://store.steampowered.com/appreviews/{g['steamAppId']}?json=1&language=all&purchase_type=all&num_per_page=0")
    if status != 200 or not data: return
    s = data.get("query_summary") or {}
    total = int(s.get("total_positive") or 0) + int(s.get("total_negative") or 0)
    if total >= 100:
        g["positiveRate"] = round(int(s["total_positive"]) / total * 100); g["reviewCount"] = total

def collect_steam_details(g):
    if not g.get("steamAppId"): return
    status, payload = get_json(f"https://store.steampowered.com/api/appdetails?appids={g['steamAppId']}&cc=kr&l=koreana")
    data = (payload or {}).get(str(g["steamAppId"]), {}).get("data") if status == 200 else None
    if not data: return
    if data.get("is_free"): g["priceKrw"] = 0
    elif (data.get("price_overview") or {}).get("final") is not None:
        g["priceKrw"] = round(data["price_overview"]["final"] / 100)
    langs = str(data.get("supported_languages") or "")
    if langs: g["koreanSupport"] = bool(re.search(r"Korean|한국어", langs, re.I))
    platforms = [label for k, label in (("windows", "Windows"), ("mac", "macOS"), ("linux", "Linux")) if (data.get("platforms") or {}).get(k)]
    if platforms: g["platforms"] = platforms

def apply_apple(g, row):
    rating, count = row.get("averageUserRating"), int(row.get("userRatingCount") or 0)
    if not rating or count < 100: return False
    g["appStoreId"] = int(row["trackId"]); g["appStoreRating"] = round(float(rating), 2); g["appStoreRatingCount"] = count
    if row.get("bundleId") and not g.get("bundleId"): g["bundleId"] = row["bundleId"]
    return True

def collect_apple_search(g):
    if g.get("appStoreId"): return
    for term in names(g):
        url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({"term": term, "country": "KR", "media": "software", "entity": "software", "limit": 10})
        status, data = get_json(url)
        if status != 200 or not data: continue
        for row in data.get("results", []):
            if row.get("primaryGenreName") not in ("Games", "게임"): continue
            if exact_name(g, row.get("trackName")) and apply_apple(g, row): return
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
    values = [g.get("galaxyPackageId" if store == "galaxy" else "googlePlayPackageId"), bundle]
    if store == "galaxy" and bundle and not bundle.endswith(".samsung"): values.append(bundle + ".samsung")
    if store == "google" and bundle.endswith(".samsung"): values.append(bundle[:-8])
    return list(dict.fromkeys(str(v) for v in values if v))

def collect_package_store(g, store):
    rk = "galaxyRating" if store == "galaxy" else "googlePlayRating"
    ck, pk = rk + "Count", "galaxyPackageId" if store == "galaxy" else "googlePlayPackageId"
    candidates = package_candidates(g, store)
    if not candidates: clear(g, rk, ck); return
    definitive = False
    for package in candidates:
        url = (f"https://galaxystore.samsung.com/detail/{urllib.parse.quote(package)}?cntyCd=KOR" if store == "galaxy"
               else "https://play.google.com/store/apps/details?" + urllib.parse.urlencode({"id": package, "hl": "ko", "gl": "KR"}))
        status, html = fetch(url)
        if status == 404: definitive = True; continue
        if status != 200: continue
        definitive = True
        agg = parse_aggregate(html)
        if not agg or not exact_name(g, page_title(html)): continue
        rating, count = agg
        if 0 < rating <= 5 and count >= 10:
            g[rk] = round(rating, 2); g[ck] = count; g[pk] = package; return
    if definitive: clear(g, rk, ck, pk)

def collect_metacritic(g):
    if not names(g): return
    status, data = get_json(f"https://backend.metacritic.com/finder/metacritic/search/{urllib.parse.quote(names(g)[0])}/web?limit=30")
    if status != 200 or not data: return
    items = [i for i in (data.get("data") or {}).get("items", []) if i.get("typeId") == 13 and exact_name(g, i.get("title")) and (i.get("criticScoreSummary") or {}).get("score")]
    if not items: clear(g, "metacriticScore", "metacriticSlug"); return
    year = int(str(g.get("releaseDate") or "")[:4] or 0)
    if year:
        items.sort(key=lambda i: abs(int(i.get("premiereYear") or year) - year))
        if len(items) > 1 and abs(int(items[0].get("premiereYear") or year)-year) == abs(int(items[1].get("premiereYear") or year)-year) and items[0]["criticScoreSummary"]["score"] != items[1]["criticScoreSummary"]["score"]:
            clear(g, "metacriticScore", "metacriticSlug"); return
    elif len({i["criticScoreSummary"]["score"] for i in items}) > 1:
        clear(g, "metacriticScore", "metacriticSlug"); return
    g["metacriticScore"] = int(items[0]["criticScoreSummary"]["score"]); g["metacriticSlug"] = items[0].get("slug")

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
        if index: clear(g, "opencriticScore", "opencriticReviewCount", "opencriticId", "opencriticSlug")
        return
    status, html = fetch(f"https://opencritic.com/game/{index[slug]}/{slug}")
    if status != 200: return
    agg = parse_aggregate(html)
    if not agg or not exact_name(g, page_title(html)) or not (0 < agg[0] <= 100 and agg[1] >= 5):
        clear(g, "opencriticScore", "opencriticReviewCount", "opencriticId", "opencriticSlug"); return
    g["opencriticScore"] = round(agg[0], 1); g["opencriticReviewCount"] = agg[1]
    g["opencriticId"] = int(index[slug]); g["opencriticSlug"] = slug

def collect_epic(g):
    candidates = list(dict.fromkeys(str(v) for v in (g.get("epicSlug"), slugify(g.get("name")), g.get("slug")) if v))
    namespace = slug = None
    for cand in candidates:
        status, text = fetch(f"https://store-content-ipv4.ak.epicgames.com/api/ko/content/products/{urllib.parse.quote(cand)}")
        if status != 200: continue
        name_m = re.search(r'"productName"\s*:\s*"([^"]+)"', text)
        ns_m = re.search(r'"namespace"\s*:\s*"([^"]+)"', text)
        if name_m and ns_m and exact_name(g, name_m.group(1)):
            namespace, slug = ns_m.group(1), cand; break
    if not namespace: clear(g, "epicRating", "epicRatingCount", "epicNamespace", "epicSlug"); return
    g["epicNamespace"], g["epicSlug"] = namespace, slug
    query = "query getProductRatingsPolls($namespace: String!, $locale: String) { RatingsPolls { getProduct(namespace: $namespace, locale: $locale) { averageRating pollResult { id total } } } }"
    status, text = fetch("https://store.epicgames.com/graphql", data=json.dumps({"query": query, "variables": {"namespace": namespace, "locale": "ko"}}).encode(), headers={"Content-Type": "application/json", "Accept": "application/json"})
    if status != 200: return
    try: product = json.loads(text)["data"]["RatingsPolls"]["getProduct"]
    except Exception: return
    rating = (product or {}).get("averageRating")
    if not rating or not (0 < float(rating) <= 5): clear(g, "epicRating", "epicRatingCount"); return
    g["epicRating"] = round(float(rating), 2)
    totals = [int(p.get("total") or 0) for p in (product.get("pollResult") or [])]
    if totals: g["epicRatingCount"] = max(totals)

def collect_batch(games, batch):
    today = date.today()
    for g in games[:DEFAULT_ENABLED]: g["metascoreEnabled"] = True
    apple_ids = [str(g["appStoreId"]) for g in batch if g.get("appStoreId")]
    apple = {}
    if apple_ids:
        status, data = get_json(f"https://itunes.apple.com/lookup?id={','.join(apple_ids)}&country=KR")
        if status == 200 and data: apple = {str(r["trackId"]): r for r in data.get("results", [])}
    oc_index = opencritic_index()
    def one(g):
        collect_steam(g); collect_steam_details(g)
        row = apple.get(str(g.get("appStoreId")))
        if row: apply_apple(g, row)
        else: collect_apple_search(g)
        collect_package_store(g, "google"); collect_package_store(g, "galaxy")
        collect_epic(g); collect_opencritic(g, oc_index); collect_metacritic(g)
        g["metascoreCollectedAt"] = today.isoformat()
    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(one, batch))
    return len(batch)

def main(argv=None):
    p = argparse.ArgumentParser(); p.add_argument("--limit", type=int, default=DAILY_BATCH)
    p.add_argument("--offset", type=int); p.add_argument("--slugs"); args = p.parse_args(argv)
    payload = json.loads(GAMES_DB.read_text(encoding="utf-8")); games = payload.get("games", [])
    if not games: print("게임 DB가 비어 있어 중단", file=sys.stderr); return 1
    defaults = games[:DEFAULT_ENABLED]
    if args.slugs:
        wanted = {s.strip() for s in args.slugs.split(",") if s.strip()}
        batch = [g for g in games if g.get("slug") in wanted]
    else:
        start = args.offset if args.offset is not None else (date.today().timetuple().tm_yday * DAILY_BATCH) % max(len(defaults), 1)
        batch = (defaults + defaults)[start:start + max(1, args.limit)]
    done = collect_batch(games, batch); payload["games"] = games
    GAMES_DB.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    counts = {k: sum(1 for g in batch if g.get(k)) for k in ("positiveRate", "appStoreRating", "googlePlayRating", "galaxyRating", "epicRating", "opencriticScore", "metacriticScore")}
    print(f"메타스펙 스코어 수집 {done}개, 출처별 확인 {counts}"); return 0

if __name__ == "__main__": sys.exit(main())
