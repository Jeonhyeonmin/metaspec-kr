#!/usr/bin/env python3
"""발행 기사에서 확인된 게임 일정만 추려 src/data/schedule.json에 등록한다.

- 결정적 추출: 프론트매터 releaseDate(YYYY-MM-DD)가 있는 기사만 출시 일정으로 등록한다.
- AI 추출: GEMINI_API_KEY가 있으면 기사 제목·설명·지표에 명시된 날짜만
  출시/이벤트/테스트/업데이트/행사 일정으로 정리한다. 본문에 없는 날짜는 만들지 않는다.
- 검증: 실제 존재하는 기사 슬러그, 유효한 날짜, 허용 유형만 통과시킨다.
  링크는 해당 기사로만 연결하고, 기사 없는 일정은 만들지 않는다.
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POSTS = ROOT / "src" / "content" / "posts"
OUT = ROOT / "src" / "data" / "schedule.json"
ALLOWED_TYPES = {"출시", "정식 출시", "이벤트", "테스트", "업데이트", "행사", "쇼케이스", "할인"}
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def frontmatter(text: str) -> dict[str, str]:
    if not text.startswith("---"):
        return {}
    end = text.find("\n---", 3)
    if end < 0:
        return {}
    fields: dict[str, str] = {}
    for line in text[3:end].splitlines():
        m = re.match(r"^([A-Za-z]+):\s*(.*)$", line)
        if m:
            fields[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    return fields


def valid_date(value: str) -> bool:
    if not DATE_RE.match(value or ""):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def load_posts() -> list[dict]:
    posts = []
    for path in sorted(POSTS.glob("*.md")):
        fm = frontmatter(path.read_text(encoding="utf-8", errors="ignore"))
        if fm.get("status") not in (None, "", "published"):
            continue
        posts.append({"slug": path.stem, **fm})
    return posts


def deterministic(posts: list[dict]) -> list[dict]:
    items = []
    for post in posts:
        release = post.get("releaseDate", "")
        if not valid_date(release):
            continue
        if release < date.today().isoformat():
            continue
        title = post.get("gameTitle") or post.get("title", "")
        if not title or title.lower() == "steam":
            title = post.get("title", "")
        haystack = f"{post.get('title','')} {post.get('metrics','')}"
        kind = "출시"
        for keyword, label in (("할인", "이벤트"), ("개봉", "행사"), ("영화", "행사"),
                               ("테스트", "테스트"), ("업데이트", "업데이트"),
                               ("쇼케이스", "행사"), ("다이렉트", "행사")):
            if keyword in haystack:
                kind = label
                break
        items.append({
            "date": release,
            "title": title,
            "type": kind,
            "detail": post.get("title", ""),
            "link": f"/posts/{post['slug']}/",
        })
    return items


def ai_extract(posts: list[dict]) -> list[dict]:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return []
    today = date.today().isoformat()
    source = [
        {k: post.get(k, "") for k in ("slug", "title", "description", "gameTitle", "releaseDate", "metrics")}
        for post in posts
    ]
    prompt = (
        "아래 발행 기사 메타데이터에서 게임 일정만 정리하라. "
        "제목·설명·지표·releaseDate에 명시된 날짜만 사용하고, 없는 날짜를 추정하거나 만들지 마라. "
        f"오늘은 {today}이다. 지난 일정은 제외하라. "
        "유형은 출시, 이벤트, 테스트, 업데이트, 행사 중 하나만 쓴다. "
        "JSON 배열만 출력하라. 각 항목은 "
        '{"date":"YYYY-MM-DD","title":"일정 이름","type":"출시","detail":"한 줄 설명","slug":"기사 슬러그"} 형식이다.\n'
        + json.dumps(source, ensure_ascii=False)
    )
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
    }).encode()
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
        data=body,
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            payload = json.loads(resp.read())
        text = payload["candidates"][0]["content"]["parts"][0]["text"]
        rows = json.loads(text)
    except Exception as exc:  # AI 실패 시 결정적 추출만으로 계속한다.
        print(f"일정 AI 추출 건너뜀: {exc}", file=sys.stderr)
        return []
    slugs = {post["slug"] for post in posts}
    items = []
    for row in rows if isinstance(rows, list) else []:
        slug = str(row.get("slug", ""))
        when = str(row.get("date", ""))
        kind = str(row.get("type", ""))
        title = str(row.get("title", "")).strip()
        if slug not in slugs or not valid_date(when) or kind not in ALLOWED_TYPES or not title:
            continue
        items.append({
            "date": when,
            "title": title,
            "type": kind,
            "detail": str(row.get("detail", "")).strip(),
            "link": f"/posts/{slug}/",
        })
    return items


def main() -> int:
    posts = load_posts()
    cutoff = (date.today() - timedelta(days=30)).isoformat()
    merged: dict[tuple, dict] = {}
    for item in deterministic(posts) + ai_extract(posts):
        if item["date"] < cutoff:
            continue
        key = (item["link"], item["date"], item["type"])
        merged.setdefault(key, item)
    schedule = sorted(merged.values(), key=lambda item: (item["date"], item["title"]))
    OUT.write_text(json.dumps(schedule, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"기사 일정 {len(schedule)}건 등록")
    # 캘린더는 기사 중심이 아니다. 매일(워크플로 6시간 주기) 외부 출처를
    # 크롤링해 주요 게임 DB와 일정을 다시 등록한다.
    try:
        import crawl_calendar
        return crawl_calendar.main()
    except Exception as exc:
        print(f"캘린더 크롤링 건너뜀: {exc}", file=sys.stderr)
        return 0


if __name__ == "__main__":
    sys.exit(main())
