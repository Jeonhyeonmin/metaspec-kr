"""메타스코어 점수 수집. 부하를 줄이기 위해 나눠서만 수집한다.

- 주요 게임 500개(게임 DB 앞 500개)는 기본 활성화로 자동 수집한다.
- 하루 한 번 실행에서 50개만 회전 수집한다. 500개를 열흘에 한 바퀴 돈다.
- 관리자가 활성화한 게임은 관리자 API가 그때 수집하므로 여기서 돌리지 않는다.
- 확인 가능한 출처만 쓴다: 스팀 긍정률, 애플 앱스토어 평점.
  에픽·구글 플레이·갤럭시·오픈크리틱·메타크리틱은 수집 원천이 생기면
  같은 필드(epicRating 등)에 채워 평균에 자동 포함된다.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAMES_DB = ROOT / "src" / "data" / "games-db.json"
DEFAULT_ENABLED = 500
DAILY_BATCH = 50


def get_json(url: str, timeout: int = 20):
    req = urllib.request.Request(url, headers={"User-Agent": "MetaSpec score collector"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read().decode("utf-8"))


def collect_batch(games: list[dict]) -> int:
    today = date.today()
    defaults = games[:DEFAULT_ENABLED]
    for game in defaults:
        game["metascoreEnabled"] = True
    start = (today.timetuple().tm_yday * DAILY_BATCH) % max(len(defaults), 1)
    batch = (defaults + defaults)[start:start + DAILY_BATCH]
    done = 0
    # 애플 평점은 한 번에 묶어 조회한다.
    apple_ids = [str(g["appStoreId"]) for g in batch if g.get("appStoreId")]
    apple: dict[str, dict] = {}
    if apple_ids:
        try:
            data = get_json(f"https://itunes.apple.com/lookup?id={','.join(apple_ids)}&country=KR")
            apple = {str(r["trackId"]): r for r in data.get("results", [])}
        except Exception as exc:
            print(f"애플 평점 수집 건너뜀: {exc}", file=sys.stderr)
    for game in batch:
        appid = game.get("steamAppId")
        if appid:
            try:
                data = get_json(
                    f"https://store.steampowered.com/appreviews/{appid}"
                    "?json=1&language=all&purchase_type=all&num_per_page=0")
                s = data.get("query_summary") or {}
                total = int(s.get("total_positive") or 0) + int(s.get("total_negative") or 0)
                if total >= 100:
                    game["positiveRate"] = round(int(s["total_positive"]) / total * 100)
                    game["reviewCount"] = total
            except Exception as exc:
                print(f"스팀 점수 건너뜀 {game.get('slug')}: {exc}", file=sys.stderr)
        row = apple.get(str(game.get("appStoreId")))
        if row and row.get("averageUserRating"):
            game["appStoreRating"] = round(float(row["averageUserRating"]), 2)
            game["appStoreRatingCount"] = int(row.get("userRatingCount") or 0)
        game["metascoreCollectedAt"] = today.isoformat()
        time.sleep(1.5)  # 스팀 호출 간격을 둬 한도에 걸리지 않게 한다
        done += 1
    return done


def main() -> int:
    payload = json.loads(GAMES_DB.read_text(encoding="utf-8"))
    games = payload.get("games", [])
    if not games:
        print("게임 DB가 비어 있어 중단", file=sys.stderr)
        return 1
    done = collect_batch(games)
    payload["games"] = games
    GAMES_DB.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"메타스코어 수집 {done}개 (기본 활성화 {min(DEFAULT_ENABLED, len(games))}개 중 하루 {DAILY_BATCH}개 회전)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
