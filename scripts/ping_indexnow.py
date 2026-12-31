#!/usr/bin/env python3
"""IndexNow로 Bing과 네이버에 URL 변경을 알린다.

키는 코드에 박지 않는다. INDEXNOW_KEY 환경변수를 먼저 쓰고, 없으면
public/ 아래 공개 키 파일(파일 이름과 내용이 같은 32자리 16진수 파일)
중에서 찾는다. 키 파일이 여럿이어도 파일 이름과 내용이 같은 키는
어느 것이든 소유 증명이 되므로 첫 후보를 쓴다. 실패해도 종료 코드는 0이라 발행
경로를 막지 않는다.

사용법: python scripts/ping_indexnow.py [URL ...] [--dry-run]
URL을 주지 않으면 홈과 주요 섹션을 알린다.
"""

import json
import os
import re
import sys
import urllib.request
from pathlib import Path

HOST = "metaspecdaily.com"
DEFAULT_URLS = [
    "https://metaspecdaily.com/",
    "https://metaspecdaily.com/about/",
    "https://metaspecdaily.com/category/news/",
    "https://metaspecdaily.com/category/reviews/",
    "https://metaspecdaily.com/score/",
    "https://metaspecdaily.com/calendar/",
    "https://metaspecdaily.com/games/",
    "https://metaspecdaily.com/rss.xml",
]


def find_key() -> str:
    env_key = os.environ.get("INDEXNOW_KEY", "").strip()
    if env_key:
        return env_key
    public_dir = Path(__file__).resolve().parents[1] / "public"
    candidates = []
    for path in sorted(public_dir.glob("*.txt")):
        stem = path.stem
        if not re.fullmatch(r"[0-9a-fA-F]{32}", stem):
            continue
        try:
            if path.read_text(encoding="utf-8").strip() == stem:
                candidates.append(stem)
        except OSError:
            continue
    return candidates[0] if candidates else ""


def main() -> int:
    args = [a for a in sys.argv[1:] if a != "--dry-run"]
    dry_run = "--dry-run" in sys.argv
    urls = [a for a in args if a.startswith(f"https://{HOST}/")] or DEFAULT_URLS
    key = find_key()
    if not key:
        print("IndexNow 키를 확정할 수 없어 건너뜁니다. INDEXNOW_KEY를 설정하세요.")
        return 0
    payload = {
        "host": HOST,
        "key": key,
        "keyLocation": f"https://{HOST}/{key}.txt",
        "urlList": urls,
    }
    if dry_run:
        redacted = {**payload, "key": "(redacted)", "keyLocation": f"https://{HOST}/(redacted).txt"}
        print(json.dumps(redacted, ensure_ascii=False))
        return 0
    try:
        req = urllib.request.Request(
            "https://api.indexnow.org/indexnow",
            data=json.dumps(payload).encode(),
            headers={"content-type": "application/json"},
        )
        status = urllib.request.urlopen(req, timeout=10).status
        print(f"IndexNow {status} · {len(urls)}개 URL 전송")
    except Exception as e:  # 알림 실패가 발행을 막으면 안 된다
        print("IndexNow ping skipped:", e)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
