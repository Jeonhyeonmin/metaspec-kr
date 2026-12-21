import json, sys, urllib.request

KEY = "915af56833b540cab273b81b6f5b89db"
URLS = [
    "https://metaspecdaily.com/",
    "https://metaspecdaily.com/about/",
    "https://metaspecdaily.com/category/news/",
    "https://metaspecdaily.com/category/reviews/",
    "https://metaspecdaily.com/score/",
    "https://metaspecdaily.com/calendar/",
    "https://metaspecdaily.com/games/",
    "https://metaspecdaily.com/rss.xml",
]
payload = {
    "host": "metaspecdaily.com",
    "key": KEY,
    "keyLocation": f"https://metaspecdaily.com/{KEY}.txt",
    "urlList": URLS,
}

if "--dry-run" in sys.argv:
    print(json.dumps(payload, ensure_ascii=False))
    raise SystemExit

try:
    data = json.dumps(payload).encode()
    req = urllib.request.Request(
        "https://api.indexnow.org/indexnow",
        data=data,
        headers={"content-type": "application/json"},
    )
    print(urllib.request.urlopen(req, timeout=10).status)
except Exception as e:
    print("IndexNow ping skipped:", e)
