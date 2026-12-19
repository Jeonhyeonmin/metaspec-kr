#!/usr/bin/env python3
"""스팀 전체 카탈로그를 D1 steam_catalog 검색 색인으로 적재한다.

- 전체 목록: IStoreService/GetAppList (STEAM_API_KEY 필요, 옛 GetAppList/v2는 폐기됨)
- 키가 없으면 --seed-local 로 기존 games-db.json(인기 3,000개)만 적재한다.
- 결과는 SQL 파일로 쓰고, --apply 시 wrangler d1 execute 로 원격 적용한다.
"""
import argparse, json, os, re, subprocess, sys, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def slugify(name: str, app_id: int) -> str:
    slug = re.sub(r"[^a-z0-9가-힣]+", "-", name.lower()).strip("-")
    return slug or f"app-{app_id}"

def search_key(*parts: str) -> str:
    return re.sub(r"[^a-z0-9가-힣]", "", " ".join(p for p in parts if p).lower())

def sql_str(v) -> str:
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"

def rows_to_sql(rows: list[dict]) -> str:
    now = datetime.now(timezone.utc).isoformat()
    lines = []
    for r in rows:
        lines.append(
            "INSERT INTO steam_catalog (app_id,name,slug,name_ko,aliases,search_key,updated_at) VALUES ("
            f"{r['app_id']},{sql_str(r['name'])},{sql_str(r['slug'])},{sql_str(r.get('name_ko'))},"
            f"{sql_str(r.get('aliases'))},{sql_str(r['search_key'])},{sql_str(now)}) "
            "ON CONFLICT(app_id) DO UPDATE SET name=excluded.name, slug=excluded.slug, "
            "name_ko=COALESCE(excluded.name_ko, steam_catalog.name_ko), "
            "aliases=COALESCE(excluded.aliases, steam_catalog.aliases), "
            "search_key=excluded.search_key, updated_at=excluded.updated_at;"
        )
    return "\n".join(lines) + "\n"

def fetch_all_apps(api_key: str) -> list[dict]:
    apps, last = [], 0
    while True:
        params = urllib.parse.urlencode({
            "key": api_key, "include_games": 1, "include_dlc": 0, "include_software": 0,
            "include_videos": 0, "include_hardware": 0, "max_results": 50000, "last_appid": last,
        })
        with urllib.request.urlopen(f"https://api.steampowered.com/IStoreService/GetAppList/v1/?{params}", timeout=60) as res:
            data = json.load(res)["response"]
        batch = data.get("apps", [])
        apps.extend(batch)
        print(f"수집 {len(apps)}개", file=sys.stderr)
        if not data.get("have_more_results") or not batch:
            return apps
        last = data["last_appid"]

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed-local", action="store_true", help="API 키 없이 games-db.json 3,000개만 적재")
    ap.add_argument("--out", default="/tmp/steam-catalog.sql")
    ap.add_argument("--apply", action="store_true", help="wrangler로 원격 D1에 적용")
    args = ap.parse_args()

    if args.seed_local:
        games = json.loads((ROOT / "src/data/games-db.json").read_text())["games"]
        rows = [{
            "app_id": g["steamAppId"], "name": g["name"], "slug": g["slug"],
            "name_ko": g.get("nameKo"), "aliases": json.dumps(g.get("aliases") or [], ensure_ascii=False),
            "search_key": search_key(g["name"], g.get("nameKo") or "", " ".join(g.get("aliases") or []), g["slug"]),
        } for g in games if g.get("steamAppId")]
    else:
        api_key = os.environ.get("STEAM_API_KEY", "").strip()
        if not api_key:
            print("STEAM_API_KEY가 없습니다. 전체 목록 적재에는 Steam Web API 키가 필요합니다.\n"
                  "키 없이 인기 3,000개만 넣으려면 --seed-local 을 쓰세요.", file=sys.stderr)
            return 2
        rows = [{
            "app_id": a["appid"], "name": a["name"], "slug": slugify(a["name"], a["appid"]),
            "search_key": search_key(a["name"], slugify(a["name"], a["appid"])),
        } for a in fetch_all_apps(api_key) if a.get("name")]

    Path(args.out).write_text(rows_to_sql(rows))
    print(f"{len(rows)}개 -> {args.out}")
    if args.apply:
        subprocess.run(["npx", "wrangler", "d1", "execute", "metaspec-comments", "--remote",
                        f"--file={args.out}"], cwd=ROOT, check=True)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
