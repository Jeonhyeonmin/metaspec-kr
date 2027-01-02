#!/usr/bin/env python3
"""메타스펙 자동 기사 생성 스크립트.

Steam 공식 뉴스 RSS와 상점/리뷰 API에서 아직 다루지 않은 항목을 가져와
Gemini 구조화 출력으로 한국어 마크다운 기사를 만든다.

필요한 환경변수:
    GEMINI_API_KEY: Google Gemini API 키

사용 라이브러리는 Python 표준 라이브러리와 google-genai, pydantic뿐이다.
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

import feedparser
from bs4 import BeautifulSoup
from google import genai
from google.genai import types
from pydantic import BaseModel, Field, ValidationError
from article_routing import LEAK_CATEGORY, decide_publication, has_leak_signal, target_dir
import article_schema
from post_rules import DATA_CLAIM_RE, EDITORIAL_POLICY, GATE_VERSION, GENERIC_SUBJECTS, META_SENTENCE_RE, MIN_IMAGES, TITLE_CATEGORY_SUFFIX_RE, subject_in_text, subject_title_matches, validate_article
from image_pipeline import (
    apply_quality_gate,
    assign_images,
    filter_candidates,
    is_official_image_host,
    parse_steam_news_images,
    pick_hero,
    select_vlm_candidates,
)

ROOT = Path(__file__).resolve().parents[1]
POSTS_DIR = ROOT / "src" / "content" / "posts"
# 검토 대기 초안은 Astro 콘텐츠 컬렉션 밖에 저장해 사이트 빌드에 포함되지 않는다.
DRAFTS_DIR = ROOT / "content" / "drafts" / "pending-review"
PROCESSED_PATH = ROOT / "src" / "data" / "processed.json"

STEAM_NEWS_RSS = "https://store.steampowered.com/feeds/news/collection/featured/"
STEAM_FEATURED_API = (
    "https://store.steampowered.com/api/featuredcategories/?cc=KR&l=koreana"
)
# 구 store.steampowered.com/appreviews 엔드포인트는 폐기되어 상점 홈으로
# 리다이렉트되므로, 후속 Web API인 GetAppReviews를 사용한다.
STEAM_REVIEWS_API = (
    "https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/"
)
STEAM_DETAILS_API = (
    "https://store.steampowered.com/api/appdetails"
    "?appids={appid}&cc=KR&l=koreana"
)
# 후보 수집 출처는 한 매체에 기대지 않는다. 해외 웹진·공식 블로그·
# 국내 매체를 함께 모아 교차 확인 재료를 만든다. 인용 기반 기사는 독자 기사가 아니다.
# functions/api/admin/operations/_ops.ts의 DEFAULT_FEED_SOURCES와 맞춘다.
EXTERNAL_RSS_FEEDS = (
    ("Eurogamer", "https://www.eurogamer.net/feed"),
    ("IGN", "https://feeds.ign.com/ign/all"),
    ("Polygon", "https://www.polygon.com/rss/index.xml"),
    ("GameSpot", "https://www.gamespot.com/feeds/mashup/"),
    ("PC Gamer", "https://www.pcgamer.com/rss/"),
    ("Rock Paper Shotgun", "https://www.rockpapershotgun.com/feed"),
    ("VG247", "https://www.vg247.com/feed"),
    ("GamesRadar+", "https://www.gamesradar.com/rss/"),
    ("Kotaku", "https://kotaku.com/rss"),
    ("GamesIndustry.biz", "https://www.gamesindustry.biz/feed"),
    ("Gematsu", "https://www.gematsu.com/feed"),
    ("Siliconera", "https://www.siliconera.com/feed/"),
    ("Automaton", "https://automaton-media.com/en/feed/"),
    ("Nintendo Life", "https://www.nintendolife.com/feeds/latest"),
    ("Push Square", "https://www.pushsquare.com/feeds/latest"),
    ("Pure Xbox", "https://www.purexbox.com/feeds/latest"),
    ("PlayStation Blog", "https://blog.playstation.com/feed/"),
    ("Xbox Wire", "https://news.xbox.com/en-us/feed/"),
    ("인벤", "https://webzine.inven.co.kr/news/rss.php"),
    ("디스이즈게임", "https://www.thisisgame.com/main/RSS.php"),
)
# 6시간마다 후보 1건만 발행한다(2026-12-27 지시). 뉴스가 되면 리뷰는 건너뛴다.
MAX_NEWS_PER_RUN = 1
MAX_REVIEWS_PER_RUN = 1
# 앞 후보가 이미지 부족·게이트 차단으로 탈락하면 다음 후보로 넘어간다.
# 예전에는 앞 3건만 시도해 그 3건이 막히면 후보가 수십 건 있어도
# 실행 전체가 실패했고, 같은 후보를 다음 실행에서 또 시도했다.
MAX_NEWS_CANDIDATES_PER_RUN = 5
MAX_REVIEW_ATTEMPTS_PER_RUN = 2
# gemini-2.5-flash는 신규 사용자에게 더 이상 제공되지 않아 후속 모델을 쓴다.
# 기본 모델이 수요 급증(503)이나 할당량(429)에 걸리면 대체 모델로 넘어간다.
# 모델별 할당량이 따로 잡히므로 대체 모델이 많을수록 한 모델의 한도가
# 실행 전체를 막을 가능성이 줄어든다.
GEMINI_MODELS = (
    "gemini-helium",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
)
# 본문 작성만 헬륨 HIGH를 쓰고, 식별·태깅·분류·팩트체크 같은
# 가벼운 작업은 경량 모델로 고정해 헬륨 할당량을 본문에 아낀다.
WRITING_MODELS = GEMINI_MODELS[:4]
LIGHT_MODELS = GEMINI_MODELS[3:]
# 429를 받은 모델은 다음 슬롯까지 쉰다. 슬롯 간격이 3시간이라
# 쿨다운도 3시간으로 두고 processed.json에 남겨 실행을 넘어 유지한다.
QUOTA_COOLDOWN_SECONDS = 3 * 60 * 60
USER_AGENT = "MetaSpecBot/1.0 (+https://metaspecdaily.com)"

Category = Literal["게임 소식", "게임 리뷰", "트렌드", "유출 검증"]


class Metric(BaseModel):
    label: str
    value: str
    source: Optional[str] = None
    asOf: Optional[str] = None

class SpecMetrics(BaseModel):
    """리뷰 기사 정량 스펙 지표."""

    approval_rate: str
    optimization_tier: str
    playtime_value: str
    target_player: str



def slugify_words(text, max_words=9):
    """English-word slug only; never numeric-only, hash, or app-id slugs."""
    normalized = unicodedata.normalize("NFKD", text or "")
    ascii_text = normalized.encode("ascii", "ignore").decode("ascii").lower()
    words = re.findall(r"[a-z0-9]+", ascii_text)
    words = [w for w in words if not (len(w) >= 12 and any(c.isdigit() for c in w))]
    slug = "-".join(words[:max_words]).strip("-")
    if not slug or slug.replace("-", "").isdigit():
        return ""
    return slug


def unique_english_slug(base, fallback="game-news-update"):
    slug = slugify_words(base) or slugify_words(fallback) or "game-news-update"
    if "-" not in slug:
        slug = slug + "-update"
    candidate = slug
    suffixes = ["update", "follow-up", "latest", "report"]
    i = 0
    while (POSTS_DIR / f"{candidate}.md").exists() or (DRAFTS_DIR / f"{candidate}.md").exists():
        candidate = slug + "-" + suffixes[i % len(suffixes)]
        i += 1
        if i > 20:
            candidate = slug + "-update-" + suffixes[i % len(suffixes)]
    return candidate

class Article(BaseModel):
    """Gemini가 반환해야 하는 기사 구조."""

    title: str
    description: str
    category: Category
    game_title: str
    game: str = ""
    metrics: list[Metric] = Field(default_factory=list)
    spec_score: Optional[str] = None
    slug_en: str = ""
    game_title_en: str = ""
    format: Literal["brief", "longform"] = "longform"
    game_ko: str = ""
    developer: str = ""
    event_name: str = ""
    period_kst: str = ""
    spec_metrics: Optional[SpecMetrics] = None
    tags: list[str]
    # 유출 검증 전용 (docs/RUMOR_PROMPT.md). 그 외 카테고리는 null.
    evidence_level: Optional[Literal["evidence", "reviewing", "low"]] = Field(default=None)
    verification_status: Optional[Literal["unconfirmed", "confirmed", "debunked"]] = Field(default=None)
    credibility_score: Optional[int] = None
    leaker_name: Optional[str] = Field(default=None)
    claim_summary: Optional[str] = None
    body_markdown: str


class ImageSuitability(BaseModel):
    article: int = 5
    hero: int = 5
    carousel: int = 5
    reels: int = 5


class ImageTag(BaseModel):
    index: int
    scene_type: Literal[
        "key_art", "combat", "ui_system", "cutscene",
        "environment", "character", "irrelevant",
    ]
    caption_ko: str
    alt_ko: str
    quality_score: int
    text_overlay: Literal["none", "low", "high"] = "none"
    watermark: bool = False
    suitability: ImageSuitability = Field(default_factory=ImageSuitability)


class ImageTags(BaseModel):
    tags: list[ImageTag]


# 마지막 기사 생성의 이미지 진단. 발행 시 JSON으로 남겨 수집, 필터,
# VLM 태그, 섹션 배정을 로그 밖에서도 대조할 수 있게 한다.
LAST_IMAGE_DIAGNOSTICS: dict = {}
# 자동 수집 VLM·AI 호출 기록. 워크플로가 커밋하는 processed.json에
# 함께 실려 관리자 화면에서 로그 없이 바로 확인할 수 있게 한다.
VLM_LOG: list[dict] = []
AI_USAGE_LOG: list[dict] = []
# 후보별 탈락 사유. 실행 요약(annotation)에 남겨 로그 없이도 원인을 본다.
CANDIDATE_FAILURES: list[str] = []
QUOTA_DEAD_MODELS: set[str] = set()
QUOTA_COOLDOWNS: dict[str, str] = {}
_SAVED_FAILURE_COUNT = 0
# 실행 전체 시간 상한. 후보 12건 순차 시도가 무한히 늘어져 다음
# 슬롯까지 막는 것을 방지한다(2027-01-01 40분 이상 실행 확인).
RUN_STARTED = time.monotonic()
RUN_BUDGET_SECONDS = 20 * 60

def run_budget_exceeded() -> bool:
    return time.monotonic() - RUN_STARTED > RUN_BUDGET_SECONDS

def run_elapsed_seconds() -> float:
    return time.monotonic() - RUN_STARTED

def record_candidate_failure(title: str, reason: str) -> None:
    CANDIDATE_FAILURES.append(f"{str(title)[:60]} :: {str(reason)[:300]}")


def log(message: str) -> None:
    print(f"[metaspec] {message}", flush=True)


def fetch_bytes(url: str) -> bytes:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json, application/rss+xml, application/xml, text/xml, */*",
        },
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def fetch_json(url: str) -> dict:
    text = fetch_bytes(url).decode("utf-8", errors="replace")
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"JSON 응답이 아닙니다: {url}") from exc


def search_steam_app(game_title_en: str) -> Optional[tuple[int, str]]:
    """스팀 상점 검색으로 영문 타이틀에 맞는 AppID와 커버 이미지를 찾는다."""
    title = (game_title_en or "").strip()
    if not title or title.lower() in GENERIC_SUBJECTS:
        # 플랫폼명으로 검색하면 첫 결과가 다른 대상(Steam Frame 등)이
        # 되어 후보 재료와 합쳐진다. 대상이 확정되지 않으면 찾지 않는다.
        return None
    url = (
        "https://store.steampowered.com/api/storesearch/?term="
        f"{urllib.parse.quote(title)}&l=english&cc=US"
    )
    try:
        data = fetch_json(url)
    except Exception as exc:
        log(f"스팀 상점 검색 실패({title}): {exc}")
        return None
    items = data.get("items") or []
    # 검색 첫 결과를 그대로 쓰지 않는다. 고정 대상과 이름이 같은
    # 상품만 인정한다(2027-01-02 Steam Frame 사건).
    matched_item = next((it for it in items if subject_title_matches(title, it.get("name", ""))), None)
    if not matched_item:
        log(f"스팀 상점 검색: '{title}'과 이름이 같은 상품이 없어 앱 연결을 건너뜁니다")
        return None
    items = [matched_item]
    app_id = items[0].get("id")
    if not isinstance(app_id, int):
        return None
    cover = (
        "https://shared.akamai.steamstatic.com/store_item_assets/"
        f"steam/apps/{app_id}/header.jpg"
    )
    # appdetails의 header_image(해시 경로 포함)가 가장 정확하다.
    try:
        details = fetch_json(STEAM_DETAILS_API.format(appid=app_id))
        header_image = (
            details.get(str(app_id), {}).get("data", {}).get("header_image") or ""
        ).split("?")[0]
        if header_image:
            return app_id, header_image
    except Exception:
        pass
    # 신규 앱은 고정 경로 이미지가 없어 해시 경로만 있는 경우가 있다.
    try:
        request = urllib.request.Request(
            cover, method="HEAD", headers={"User-Agent": USER_AGENT}
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            if response.status != 200:
                raise OSError(response.status)
    except Exception:
        tiny = (items[0].get("tiny_image") or "").split("?")[0]
        if tiny:
            cover = tiny
    return app_id, cover


def load_processed() -> dict:
    if not PROCESSED_PATH.exists():
        return {"news_ids": [], "reviewed_app_ids": [], "last_checked": ""}
    data = json.loads(PROCESSED_PATH.read_text(encoding="utf-8"))
    return {
        "news_ids": list(data.get("news_ids", [])),
        "reviewed_app_ids": [int(app_id) for app_id in data.get("reviewed_app_ids", [])],
        "last_checked": str(data.get("last_checked", "")),
        "vlm_log": list(data.get("vlm_log", []))[-50:],
        "candidate_failures": list(data.get("candidate_failures", []))[-30:],
        "ai_usage_log": list(data.get("ai_usage_log", []))[-200:],
        "quota_cooldowns": dict(data.get("quota_cooldowns", {})),
    }


def save_processed(processed: dict) -> None:
    # 이번 실행의 VLM·AI 호출 기록을 기존 로그 뒤에 붙인다. 같은
    # 항목이 반복 저장되지 않게 실행 로그는 비우지 않고 id로 거른다.
    global _SAVED_FAILURE_COUNT
    new_failures = CANDIDATE_FAILURES[_SAVED_FAILURE_COUNT:]
    if new_failures:
        _SAVED_FAILURE_COUNT = len(CANDIDATE_FAILURES)
        stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
        processed["candidate_failures"] = (
            list(processed.get("candidate_failures", []))
            + [{"at": stamp, "reason": r} for r in new_failures]
        )[-30:]
    if QUOTA_COOLDOWNS:
        processed["quota_cooldowns"] = dict(QUOTA_COOLDOWNS)
    for key, entries, limit in (("vlm_log", VLM_LOG, 50), ("ai_usage_log", AI_USAGE_LOG, 200)):
        existing = list(processed.get(key, []))
        known = {e.get("id") for e in existing if isinstance(e, dict)}
        processed[key] = (existing + [e for e in entries if e.get("id") not in known])[-limit:]
    PROCESSED_PATH.parent.mkdir(parents=True, exist_ok=True)
    PROCESSED_PATH.write_text(
        json.dumps(processed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


class _SkipCollection(Exception):
    pass


class QuotaExhausted(RuntimeError):
    """모든 대체 모델에서 할당량(429)에 걸렸다. 후보를 바꿔도 소용없다."""


class ArticleFormatError(RuntimeError):
    """AI 응답이 기사 양식 검증을 재시도 후에도 통과하지 못했다.

    게이트 탈락과 마찬가지로 해당 후보만 건너뛰고 다음 후보를 시도한다.
    품질 기준을 낮춰 통과시키는 대신 후보를 버리는 쪽이다.
    """

    def __init__(self, message: str, app_id: Optional[int] = None):
        super().__init__(message)
        self.app_id = app_id


# 초안 PR이 머지되기 전에는 processed.json이 main에 반영되지 않아
# 이미 초안이 만들어진 뉴스·게임을 다음 실행에서 또 생성하게 된다.
# 열린 초안 PR의 processed.json을 읽어 중복 생성을 막는다(최선 노력).
GITHUB_REPO = os.environ.get("GITHUB_REPOSITORY", "Jeonhyeonmin/metaspec-kr")


def merge_open_draft_processed(processed: dict) -> int:
    """열린 automation/drafts-* PR의 처리 이력을 합친다. 합친 건수 반환."""
    merged = 0
    try:
        pulls = fetch_json(
            f"https://api.github.com/repos/{GITHUB_REPO}/pulls"
            "?state=open&per_page=50"
        )
    except Exception as exc:
        log(f"열린 초안 PR 확인 실패(중복 방지 없이 계속): {exc}")
        return 0
    if not isinstance(pulls, list):
        return 0
    known_news = set(processed["news_ids"])
    known_reviews = set(processed["reviewed_app_ids"])
    for pull in pulls:
        head = pull.get("head") or {}
        if not str(head.get("ref", "")).startswith("automation/drafts-"):
            continue
        sha = head.get("sha")
        if not sha:
            continue
        try:
            draft = fetch_json(
                f"https://raw.githubusercontent.com/{GITHUB_REPO}/{sha}"
                "/src/data/processed.json"
            )
        except Exception:
            continue
        for news_id in draft.get("news_ids", []):
            if news_id not in known_news:
                known_news.add(news_id)
                processed["news_ids"].append(news_id)
                merged += 1
        for app_id in draft.get("reviewed_app_ids", []):
            try:
                app_id = int(app_id)
            except (TypeError, ValueError):
                continue
            if app_id not in known_reviews:
                known_reviews.add(app_id)
                processed["reviewed_app_ids"].append(app_id)
                merged += 1
    if merged:
        log(f"열린 초안 PR에서 처리 이력 {merged}건을 합쳐 중복 생성을 막습니다.")
    return merged


def strip_html(value: str) -> str:
    text = re.sub(r"<[^>]+>", " ", value or "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def news_id_for(item: dict) -> str:
    identity = item.get("guid") or item.get("link") or item.get("title", "")
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16]


def extract_image_urls(html_text: str) -> list[str]:
    """Steam 뉴스 공식 이미지 경로만 뽑는다.

    임의 HTML img 크롤링은 하지 않는다. RSS 설명에 든 이미지 중
    Steam CDN 공지 이미지만 후보가 되고, 외부 매체 RSS 이미지는
    여기서 버려진다.
    """
    return [c["url"] for c in parse_steam_news_images(html_text or "")][:8]


def fetch_steam_news() -> list[dict]:
    root = ET.fromstring(fetch_bytes(STEAM_NEWS_RSS))
    items: list[dict] = []
    for node in root.findall(".//item"):
        item = {
            "title": strip_html(node.findtext("title", "")),
            "link": (node.findtext("link", "") or "").strip(),
            "description": strip_html(node.findtext("description", "")),
                    "image_urls": extract_image_urls(node.findtext("description", "")),
            "pub_date": (node.findtext("pubDate", "") or "").strip(),
            "guid": (node.findtext("guid", "") or "").strip(),
        }
        if item["title"] and item["link"]:
            item["id"] = news_id_for(item)
            items.append(item)
    return items


def fetch_external_news() -> list[dict]:
    """해외 주요 게임 웹진 RSS에서 최신 항목을 수집한다."""
    items: list[dict] = []
    for source, url in EXTERNAL_RSS_FEEDS:
        try:
            parsed = feedparser.parse(url, agent=USER_AGENT)
        except Exception as exc:
            log(f"{source} RSS 수집 실패(계속 진행): {exc}")
            continue
        for entry in parsed.entries[:10]:
            link = (entry.get("link") or "").strip()
            title = strip_html(entry.get("title", ""))
            if not link or not title:
                continue
            identity = entry.get("id") or link
            items.append(
                {
                    "id": hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16],
                    "title": title,
                    "link": link,
                    "description": strip_html(
                        entry.get("summary") or entry.get("description", "")
                    )[:2000],
                    "image_urls": extract_image_urls(
                        entry.get("summary") or entry.get("description", "")
                    ),
                    "pub_date": entry.get("published", ""),
                    "source": source,
                }
            )
    return items


def fetch_featured_games() -> list[dict]:
    payload = fetch_json(STEAM_FEATURED_API)
    preferred_keys = (
        "top_sellers",
        "new_releases",
        "specials",
        "coming_soon",
    )
    ordered_keys = [key for key in preferred_keys if key in payload]
    ordered_keys.extend(key for key in payload if key not in ordered_keys)

    games: list[dict] = []
    seen: set[int] = set()
    for key in ordered_keys:
        section = payload.get(key)
        if not isinstance(section, dict):
            continue
        for item in section.get("items", []):
            try:
                app_id = int(item.get("id"))
            except (TypeError, ValueError):
                continue
            if app_id in seen or not item.get("name"):
                continue
            seen.add(app_id)
            games.append(
                {
                    "appid": app_id,
                    "name": str(item["name"]),
                    "section": key,
                    "discount_percent": item.get("discount_percent"),
                    "original_price": item.get("original_price"),
                    "final_price": item.get("final_price"),
                    "currency": item.get("currency"),
                }
            )
    return games


def fetch_game_details(app_id: int) -> dict:
    """스펙 요약에 쓸 상점 정보를 가져온다. 실패해도 리뷰 생성은 계속한다."""
    try:
        payload = fetch_json(STEAM_DETAILS_API.format(appid=app_id))
        entry = payload.get(str(app_id), {})
        if not entry.get("success"):
            return {}
        data = entry.get("data", {})
        return {
            "name": data.get("name"),
            "short_description": strip_html(data.get("short_description", "")),
            "genres": [genre.get("description") for genre in data.get("genres", [])],
            "categories": [
                category.get("description") for category in data.get("categories", [])
            ],
            "release_date": data.get("release_date", {}).get("date"),
            "price_overview": data.get("price_overview"),
            "pc_requirements": {
                key: strip_html(value)
                for key, value in (data.get("pc_requirements") or {}).items()
                if isinstance(value, str)
            },
            "platforms": data.get("platforms"),
            "developers": data.get("developers") or [],
            "publishers": data.get("publishers") or [],
            "website": data.get("website") or "",
            "support_url": (data.get("support_info") or {}).get("url") or "",
            "header_image": (data.get("header_image") or "").split("?")[0],
            "capsule_image": (data.get("capsule_image") or "").split("?")[0],
            "screenshots": [
                (shot.get("path_full") or "").split("?")[0]
                for shot in data.get("screenshots") or []
                if shot.get("path_full")
            ],
            "supported_languages": strip_html(data.get("supported_languages", "")),
            "movies": [
                {
                    "name": movie.get("name"),
                    "thumbnail": movie.get("thumbnail"),
                    "hls": (movie.get("hls_h264") or movie.get("dash_h264") or ""),
                    "mp4": ((movie.get("mp4") or {}).get("max") or ""),
                }
                for movie in data.get("movies") or []
            ],
            "required_age": data.get("required_age"),
            "content_descriptors": (data.get("content_descriptors") or {}).get("ids", []),
        }
    except Exception as exc:  # 상점 상세 정보는 보조 자료다.
        log(f"앱 {app_id} 상세 정보 조회 실패(계속 진행): {exc}")
        return {}


def parse_pc_requirements(html_text: str) -> dict[str, str]:
    """스팀 사양 HTML의 <li> 항목을 라벨: 값 딕셔너리로 구조화한다."""
    result: dict[str, str] = {}
    if not html_text:
        return result
    soup = BeautifulSoup(html_text, "html.parser")
    for li in soup.find_all("li"):
        text = re.sub(r"\s+", " ", li.get_text(" ", strip=True)).strip().replace("Prosessor", "Processor")
        if ":" in text:
            label, value = text.split(":", 1)
            result[label.strip()] = value.strip()
        elif text:
            result.setdefault("기타", text)
    if not result:
        text = strip_html(html_text)
        if text:
            result["기타"] = text
    return result


def fetch_steam_app_details(appid: int) -> dict:
    """한국 스토어 가격·할인율과 공식 PC 사양을 수집한다. 실패 시 빈 딕셔너리."""
    time.sleep(1.2)  # API 레이트 리밋 방지
    url = (
        "https://store.steampowered.com/api/appdetails"
        f"?appids={appid}&cc=KR&l=koreana"
    )
    try:
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.loads(response.read().decode("utf-8"))
        entry = payload.get(str(appid), {})
        if not entry.get("success"):
            return {}
        data = entry.get("data", {})

        if data.get("is_free"):
            price_text = "무료 플레이 (Free to Play)"
        elif data.get("price_overview"):
            overview = data["price_overview"]
            final = overview.get("final_formatted", "")
            initial = overview.get("initial_formatted", "")
            discount = overview.get("discount_percent") or 0
            if discount > 0 and initial:
                price_text = f"{final} (정가 {initial} / -{discount}% 할인)"
            else:
                price_text = final or "출시 예정 / 가격 미정"
        else:
            price_text = "출시 예정 / 가격 미정"

        requirements = data.get("pc_requirements") or {}
        return {
            "price_text": price_text,
            "header_image": (data.get("header_image") or "").split("?")[0],
            "capsule_image": (data.get("capsule_image") or "").split("?")[0],
            "website": data.get("website") or "",
            "support_url": (data.get("support_info") or {}).get("url") or "",
            "developers": data.get("developers") or [],
            "publishers": data.get("publishers") or [],
            "screenshots": [
                (shot.get("path_full") or "").split("?")[0]
                for shot in data.get("screenshots") or []
                if shot.get("path_full")
            ],
            "is_free": bool(data.get("is_free")),
            "price_overview": data.get("price_overview"),
            "minimum": parse_pc_requirements(requirements.get("minimum", "")),
            "recommended": parse_pc_requirements(
                requirements.get("recommended", "")
            ),
        }
    except Exception as exc:
        log(f"앱 {appid} 한국 가격·사양 조회 실패(계속 진행): {exc}")
        return {}


SPEC_ROWS = (
    ("운영체제", ("운영체제", "운영 체제", "OS", "Operating System")),
    ("프로세서 (CPU)", ("프로세서", "Processor", "CPU")),
    ("메모리 (RAM)", ("메모리", "Memory", "RAM")),
    ("그래픽 (GPU)", ("그래픽", "Graphics", "GPU", "Video Card")),
    ("DirectX", ("DirectX",)),
    ("저장공간", ("저장공간", "저장 공간", "Storage", "Hard Drive", "여유 공간")),
)


def _spec_value(requirements: dict[str, str], labels: tuple[str, ...]) -> str:
    for label in labels:
        for key, value in requirements.items():
            if label.lower() in key.lower():
                return value.replace("|", "/")
    return "-"


def build_spec_section(details: dict) -> str:
    """한국 가격과 공식 PC 사양 비교표 마크다운 섹션을 만든다."""
    price_text = details.get("price_text") or "출시 예정 / 가격 미정"
    minimum = details.get("minimum") or {}
    recommended = details.get("recommended") or {}
    lines = [
        "## 한국 스토어 가격 및 공식 PC 시스템 요구 사양",
        "",
        f"현재 한국 스토어 가격: **{price_text}**",
        "",
        "| 구분 | 최소 사양 (Minimum) | 권장 사양 (Recommended) |",
        "|---|---|---|",
    ]
    for title, labels in SPEC_ROWS:
        min_value = _spec_value(minimum, labels)
        rec_value = _spec_value(recommended, labels)
        if rec_value == "-":
            rec_value = "공식 권장 사양 미표기"
        lines.append(f"| {title} | {min_value} | {rec_value} |")
    return "\n".join(lines)


def fetch_reviews(app_id: int) -> dict:
    # GetAppReviews는 파라미터를 input_json 객체로 받고, 필터 값은 숫자 enum이다.
    # filter 0 = 도움순, purchase_type 1 = 전체 구매, languages all = 전체 언어.
    input_json = {
        "appid": app_id,
        "filter": 0,
        "languages": ["all"],
        "purchase_type": 1,
        "num_per_page": 20,
        "cursor": "*",
        "day_range": 365,
    }
    url = (
        STEAM_REVIEWS_API
        + "?input_json="
        + urllib.parse.quote(json.dumps(input_json))
    )
    payload = fetch_json(url).get("response", {})
    summary = payload.get("query_summary", {})
    reviews = []
    for review in payload.get("reviews", [])[:20]:
        text = strip_html(str(review.get("review", "")))
        if not text:
            continue
        author = review.get("author", {})
        reviews.append(
            {
                "review": text[:1200],
                "voted_up": bool(review.get("voted_up")),
                "votes_up": review.get("votes_up", 0),
                "playtime_forever_minutes": author.get("playtime_forever"),
            }
        )

    total = int(summary.get("total_reviews") or 0)
    positive = int(summary.get("total_positive") or 0)
    positive_rate = round(positive / total * 100) if total else None
    return {
        "review_score_desc": summary.get("review_score_desc"),
        "total_reviews": total,
        "total_positive": positive,
        "total_negative": int(summary.get("total_negative") or 0),
        "positive_rate_percent": positive_rate,
        "reviews": reviews,
    }


def make_client() -> genai.Client:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError(
            "GEMINI_API_KEY 환경변수가 없습니다. "
            "GitHub 저장소 Secrets에 GEMINI_API_KEY를 등록해 주세요."
        )
    return genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=120_000))


_TRANSIENT_MARKERS = (
    "429", "500", "502", "503", "504",
    "RESOURCE_EXHAUSTED", "UNAVAILABLE", "overloaded", "quota",
)
_QUOTA_MARKERS = ("429", "RESOURCE_EXHAUSTED", "quota")


def _is_quota_error(exc: Exception) -> bool:
    message = str(exc)
    return any(marker in message for marker in _QUOTA_MARKERS)


def mark_quota_dead(model: str) -> None:
    """429 모델을 이번 실행에서 빼고 다음 슬롯까지 쿨다운을 기록한다."""
    QUOTA_DEAD_MODELS.add(model)
    QUOTA_COOLDOWNS[model] = (
        datetime.now(timezone.utc) + timedelta(seconds=QUOTA_COOLDOWN_SECONDS)
    ).isoformat(timespec="seconds")


def restore_quota_cooldowns(processed: dict) -> None:
    """지난 실행에서 429를 받은 모델 중 쿨다운이 남은 것을 쉰다."""
    now = datetime.now(timezone.utc)
    kept: dict[str, str] = {}
    for model, until in (processed.get("quota_cooldowns") or {}).items():
        try:
            until_dt = datetime.fromisoformat(str(until))
        except ValueError:
            continue
        if until_dt.tzinfo is None:
            until_dt = until_dt.replace(tzinfo=timezone.utc)
        if until_dt > now:
            kept[model] = str(until)
            QUOTA_DEAD_MODELS.add(model)
    QUOTA_COOLDOWNS.clear()
    QUOTA_COOLDOWNS.update(kept)
    processed["quota_cooldowns"] = dict(kept)
    if kept:
        log("429 쿨다운 중인 모델을 이번 실행에서 제외합니다: " + ", ".join(sorted(kept)))


def record_ai_usage(stage: str, model: str, ok: bool, response=None, error: str = "") -> None:
    """Gemini 호출 1건을 관리자 AI 사용량에 기록한다.

    운영 크론 비밀값(OPS_CRON_SECRET)이 워크플로에 연결되면 서버에도
    전송한다. 비밀값이 없어도 processed.json 로그에는 항상 남겨
    관리자 화면에서 자동 수집 호출을 확인할 수 있게 한다.
    기록 실패가 기사 생성을 막으면 안 된다.
    """
    secret = os.environ.get("OPS_CRON_SECRET", "").strip()
    usage = getattr(response, "usage_metadata", None)
    AI_USAGE_LOG.append({
        "id": f"{stage}-{len(AI_USAGE_LOG)}-{int(time.time() * 1000)}",
        "stage": stage, "model": model, "ok": bool(ok),
        "quota": bool("429" in str(error) or "RESOURCE_EXHAUSTED" in str(error)),
        "promptTokens": int(getattr(usage, "prompt_token_count", 0) or 0),
        "completionTokens": int(getattr(usage, "candidates_token_count", 0) or 0),
        "totalTokens": int(getattr(usage, "total_token_count", 0) or 0),
        "error": str(error)[:300],
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    })
    payload = {
        "action": "record_ai_usage",
        "stage": stage,
        "model": model,
        "ok": ok,
        "promptTokens": int(getattr(usage, "prompt_token_count", 0) or 0),
        "completionTokens": int(getattr(usage, "candidates_token_count", 0) or 0),
        "totalTokens": int(getattr(usage, "total_token_count", 0) or 0),
        "error": str(error)[:500],
    }
    if "429" in str(error) or "RESOURCE_EXHAUSTED" in str(error):
        payload["httpStatus"] = 429
    if not secret:
        return
    try:
        request = urllib.request.Request(
            "https://metaspecdaily.com/api/admin/operations",
            data=json.dumps(payload).encode("utf-8"),
            headers={"content-type": "application/json", "x-ops-secret": secret},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=5):
            pass
    except Exception:
        pass


def generate_article(client: genai.Client, prompt: str, image_parts: Optional[list] = None, fast: bool = False, stage: str = "python_writing") -> Article:
    # 수요 급증(503)·할당량(429)은 같은 모델을 오래 붙잡지 않고
    # 대체 모델로 바로 넘어간다. 예전 방식(10초+30초 대기 후 대체 1회)은
    # 할당량이 찬 모델에서 시간만 쓰고 실행 전체를 실패로 만들었다.
    # 같은 모델 재시도와 긴 대체 사슬은 탈락 후보마다 시간을 곱으로
    # 늘렸다. 본문 작성은 헬륨 HIGH + 대체 2개, 식별 같은 가벼운
    # 호출(fast)은 가벼운 모델 2개만 시도한다.
    chain = LIGHT_MODELS if fast else WRITING_MODELS
    attempts = tuple(
        (model, 0) for model in chain if model not in QUOTA_DEAD_MODELS
    )
    if not attempts:
        # 쿨다운 중인 모델을 다시 찌르지 않는다. 후보는 버리지 않고
        # 다음 슬롯에서 그대로 다시 시도한다.
        raise QuotaExhausted(
            "사용 가능한 모델이 전부 429 쿨다운 중입니다: " + ", ".join(chain)
        )
    last_error: Optional[Exception] = None
    quota_errors = 0
    format_errors = 0
    current_prompt = prompt
    for attempt, (model, delay) in enumerate(attempts, start=1):
        if delay and not format_errors:
            log(f"Gemini 일시 오류로 {delay}초 후 재시도합니다 ({attempt}/{len(attempts)}).")
            time.sleep(delay)
        try:
            contents = [current_prompt, *(image_parts or [])] if image_parts else current_prompt
            response = client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=Article,
                    max_output_tokens=16384,
                    thinking_config=types.ThinkingConfig(
                        thinking_level="HIGH" if model == "gemini-helium" and not fast else "LOW"
                    ),
                ),
            )
            # 양식 검증도 재시도 루프 안에서 한다. 예전에는 루프 밖에서
            # 파싱해 응답 1건이 어긋나면 재시도 없이 실행 전체가 죽었다.
            parsed = getattr(response, "parsed", None)
            if isinstance(parsed, Article):
                article = parsed
            elif parsed is not None:
                article = Article.model_validate(parsed)
            else:
                article = Article.model_validate_json(response.text)
            record_ai_usage(stage, model, True, response=response)
            return article
        except ValidationError as exc:
            format_errors += 1
            # 검증 실패 재시도는 최대 2회로 묶는다(2단계 스키마 강제).
            # 재시도 호출도 AI 사용량에 남긴다. 상한을 넘으면 후보를
            # 버리는 게 아니라 이 후보 시도를 접고 다음 후보로 넘어간다.
            record_ai_usage(
                stage, model, False,
                error=f"양식 검증 탈락(검증 재시도 {format_errors - 1}/{article_schema.MAX_VALIDATION_RETRIES}): {exc}",
            )
            if "EOF" in str(exc) or "Invalid JSON" in str(exc):
                mark_quota_dead(model)
            last_error = exc
            if format_errors > article_schema.MAX_VALIDATION_RETRIES:
                log(
                    f"Gemini {model} 응답이 기사 양식 검증을 "
                    f"{format_errors}회 연속 통과하지 못해 재시도 상한"
                    f"({article_schema.MAX_VALIDATION_RETRIES}회)에 닿았습니다: {exc}"
                )
                break
            log(
                f"Gemini {model} 응답이 기사 양식 검증에서 탈락 "
                f"({attempt}/{len(attempts)}), 교정 지시를 붙여 재시도합니다: {exc}"
            )
            current_prompt = (
                prompt
                + "\n\n[양식 교정 지시] 직전 응답이 기사 양식 검증에서 "
                "탈락했다. 아래 오류를 고쳐 스키마에 맞는 JSON으로 전체를 "
                "다시 반환하라. 필수 필드를 빠뜨리거나 타입을 바꾸지 마라.\n"
                + str(exc)
            )
            continue
        except Exception as exc:
            record_ai_usage(stage, model, False, error=str(exc))
            last_error = exc
            message = str(exc)
            if _is_quota_error(exc):
                quota_errors += 1
                mark_quota_dead(model)
            if "504" in message or "DEADLINE" in message:
                mark_quota_dead(model)
            # 모델 없음(404)도 다음 대체 모델로 넘어가면 살릴 수 있다.
            if not any(marker in message for marker in _TRANSIENT_MARKERS) and "404" not in message:
                raise
            log(f"Gemini {model} 호출 실패, 다음 모델로 시도합니다: {exc}")
    if format_errors and (
        format_errors > article_schema.MAX_VALIDATION_RETRIES
        or format_errors >= len(attempts) - quota_errors
    ):
        raise ArticleFormatError(
            f"AI 응답이 기사 양식 검증을 {format_errors}회 연속 통과하지 못했습니다: {last_error}"
        )
    if quota_errors and quota_errors >= len(attempts) - 1:
        raise QuotaExhausted(
            f"모든 Gemini 모델에서 할당량에 걸렸습니다: {last_error}"
        )
    raise RuntimeError(f"Gemini 호출이 반복 실패했습니다: {last_error}")

def yaml_string(value: str) -> str:
    # JSON 문자열은 YAML의 큰따옴표 문자열로도 유효하다.
    return json.dumps(value, ensure_ascii=False)


def normalize_body(body: str) -> str:
    """모델이 줄바꿈을 리터럴 \\n으로 이스케이프해 반환한 경우를 복원한다."""
    text = body.strip()
    if "\\n" in text and text.count("\\n") > text.count("\n"):
        text = text.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\t", "\t")
    # 한국어 조사 앞에서는 마크다운 볼드가 파싱되지 않는 경우가 있어 strong 태그로 바꾼다.
    text = re.sub(r"\*\*([^*\n]+)\*\*", r"<strong>\1</strong>", text)
    return text


def write_article(
    article: Article,
    filename: str,
    app_id: Optional[int] = None,
    cover_image: Optional[str] = None,
    source_texts: tuple[str, ...] = (),
    candidates: Optional[list[dict]] = None,
    source_urls: Optional[set[str]] = None,
) -> Path:
    # 기사 메타 스키마 강제(2단계): 제목·슬러그·태그·카테고리·출처를
    # 구조로 검증한다. enforce에서는 슬러그·태그를 결정적으로
    # 정규화해 발행 전 형식 위반을 0으로 만들고, shadow에서는
    # 위반만 기록한다. 제목·설명·카테고리 위반은 사실을 만들 수
    # 없어 정규화하지 않고 기록만 남긴다(게이트가 따로 막는다).
    meta = {
        "title": article.title.strip(),
        "description": article.description.strip(),
        "category": article.category,
        "slug": filename[:-3] if filename.endswith(".md") else filename,
        "tags": list(article.tags or []),
        "game_title": article.game_title.strip(),
        "format": article.format,
        "sources": [
            {"name": urllib.parse.urlparse(u).netloc or u, "url": u}
            for u in sorted(source_urls or [])[:12]
        ],
    }
    fixed_meta, meta_violations = article_schema.enforce_article_meta(meta)
    if meta_violations:
        log(
            f"기사 메타 스키마 위반({article_schema.schema_mode()}): "
            + "; ".join(meta_violations)[:500]
        )
    if article_schema.schema_mode() == "enforce":
        article.tags = fixed_meta["tags"]
        remaining = article_schema.validate_kind("articleMeta", fixed_meta)
        slug_tag_remaining = [
            e for e in remaining if ".slug" in e or ".tags" in e
        ]
        if slug_tag_remaining:
            raise GateBlocked(
                "슬러그·태그 스키마 위반이 정규화 뒤에도 남아 저장을 "
                f"차단합니다: {slug_tag_remaining}"
            )
    LAST_IMAGE_DIAGNOSTICS["schemaMeta"] = {
        "mode": article_schema.schema_mode(),
        "violationsBefore": meta_violations,
        "slug": fixed_meta["slug"],
        "tags": fixed_meta["tags"],
    }
    body = normalize_body(article.body_markdown)
    # 마지막 방어선: 호출자가 게이트를 건너뛰어도 위반 기사는 저장하지 않는다.
    gate = validate_article(
        **_gate_kwargs(article, candidates or [], source_urls or set(), cover_image)
    )
    if not gate.ok:
        raise GateBlocked(
            f"기계 검증 게이트 위반으로 저장을 차단합니다: {article.title}\n" + gate.describe()
        )
    status = decide_publication(article.category, *source_texts)
    destination = target_dir(status, POSTS_DIR, DRAFTS_DIR)
    destination.mkdir(parents=True, exist_ok=True)
    today = datetime.now(timezone(timedelta(hours=9))).isoformat(timespec="seconds")
    lines = [
        "---",
        f"title: {yaml_string(article.title.strip())}",
        f"pubDate: {today}",
        f"description: {yaml_string(article.description.strip())}",
        f"category: {yaml_string(article.category)}",
        f"status: {yaml_string(status)}",
        f"gameTitle: {yaml_string(article.game_title.strip())}",
        f"format: {yaml_string(article.format)}",
    ]
    if article.game.strip():
        lines.append(f"game: {yaml_string(article.game.strip())}")
    if article.metrics:
        lines.append("metrics:")
        for m in article.metrics[:3]:
            lines.append(f"  - label: {yaml_string(m.label.strip())}")
            lines.append(f"    value: {yaml_string(m.value.strip())}")
            if m.source and m.source.strip():
                lines.append(f"    source: {yaml_string(m.source.strip())}")
            if m.asOf and m.asOf.strip():
                lines.append(f"    asOf: {yaml_string(m.asOf.strip())}")
    if article.spec_score:
        lines.append(f"specScore: {yaml_string(article.spec_score.strip())}")
    if app_id is not None:
        lines.append(f"appId: {app_id}")
    if cover_image:
        lines.append(f"coverImage: {yaml_string(cover_image)}")
        cover_host = urllib.parse.urlparse(cover_image).netloc.lower()
        cover_credit = "Steam 공식 스토어" if "steamstatic" in cover_host or "steampowered" in cover_host else "공식 출처"
        lines.append(f"imageCredit: {yaml_string('출처: ' + cover_credit)}")
    if article.spec_metrics:
        metrics = article.spec_metrics
        lines.append("specMetrics:")
        lines.append(f"  approvalRate: {yaml_string(metrics.approval_rate.strip())}")
        lines.append(
            f"  optimizationTier: {yaml_string(metrics.optimization_tier.strip())}"
        )
        lines.append(f"  playtimeValue: {yaml_string(metrics.playtime_value.strip())}")
        lines.append(f"  targetPlayer: {yaml_string(metrics.target_player.strip())}")
    if article.category == LEAK_CATEGORY:
        lines.append(f"evidence_level: {yaml_string(article.evidence_level or 'reviewing')}")
        lines.append(f"verification_status: {yaml_string(article.verification_status or 'unconfirmed')}")
        lines.append(f"credibility_score: {int(article.credibility_score or 0)}")
        lines.append(f"leaker_name: {yaml_string(article.leaker_name or '익명 커뮤니티')}")
        lines.append(f"claim_summary: {yaml_string(article.claim_summary or article.title.strip())}")
    lines.append(f"editorialGate: {yaml_string(GATE_VERSION)}")
    vlm_result = LAST_IMAGE_DIAGNOSTICS.get("vlmResult") or {}
    if vlm_result:
        vlm_result["slug"] = filename[:-3]
        vlm_result["title"] = article.title.strip()
        lines.append(f"vlmStatus: {yaml_string(str(vlm_result.get('status') or ''))}")
        if vlm_result.get("model"):
            lines.append(f"vlmModel: {yaml_string(str(vlm_result['model']))}")
        lines.append(f"vlmImages: {int(vlm_result.get('passed') or 0)}")
        scene_text = ", ".join(f"{k} {v}" for k, v in sorted((vlm_result.get("scenes") or {}).items()))
        if scene_text:
            lines.append(f"vlmScenes: {yaml_string(scene_text)}")
        source_text = ", ".join(f"{k} {v}" for k, v in sorted((vlm_result.get("sources") or {}).items()))
        if source_text:
            lines.append(f"vlmSources: {yaml_string(source_text)}")
        if vlm_result.get("error"):
            lines.append(f"vlmError: {yaml_string(str(vlm_result['error'])[:200])}")
    tags = [tag.strip().lstrip("#") for tag in article.tags if tag.strip()]
    lines.append(f"tags: {json.dumps(tags, ensure_ascii=False)}")
    lines.extend(["---", "", body, ""])

    path = destination / filename
    if status == "published":
        diagnostics = {
            **LAST_IMAGE_DIAGNOSTICS,
            "slug": filename[:-3],
            "title": article.title.strip(),
            "category": article.category,
            "appId": app_id,
            "coverImage": cover_image or "",
            "publishedAtKst": today,
        }
        (ROOT / "src" / "data" / "last-pipeline-diagnostics.json").write_text(
            json.dumps(diagnostics, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        log("이미지 진단 기록: " + json.dumps(diagnostics, ensure_ascii=False)[:3000])
        manifest = ROOT / "src" / "data" / "last-auto-publish.json"
        manifest.write_text(json.dumps({
            "slug": filename[:-3], "title": article.title.strip(),
            "summary": article.description.strip(), "tags": tags,
            "gameTitle": article.game_title.strip(),
            "coverImage": cover_image or "",
            "body": body,
        }, ensure_ascii=False), encoding="utf-8")
        log(f"자동 발행: {filename[:-3]}")
    print(f"[{status}] {path}")
    path.write_text("\n".join(lines), encoding="utf-8")
    return path


CHECKLIST_RULES = (
    "체크리스트: _subject 게임명을 제목·첫 문단·본문에 그대로 쓰고 개발사·이벤트명·연도 포함 KST 기간을 첫 문단에 밝혀라. "
    "원문에 없는 보상·반응·감상, 수치 없는 데이터 분석 주장, 메타 문장, 제목 끝 카테고리 접미사를 쓰지 마라. "
    "이미지 캡션 출처는 후보 source_name 그대로 써라. "
)
SHORT_RULES = (
    "보도를 재료로 웹진 기사처럼 써라. 이미지는 후보 중 맞는 것만 쓰고 없는 사실·링크를 만들지 마라. "
    "인용 매체를 밝히고 단독·독자라고 쓰지 마라. "
    "직접 집계·한국 가격·공식 사양·비교 지표는 재료에 있을 때만 판단 근거로 써라. " + CHECKLIST_RULES
)


def source_word_count(text: str) -> int:
    clean = re.sub(r"https?://\S+", " ", text or "")
    tokens = [t for t in clean.split() if re.search(r"[0-9A-Za-z가-힣]", t)]
    hangul = len(re.findall(r"[가-힣]", clean))
    return max(len(tokens), -(-hangul // 3))


def decide_article_format(source_text: str, category: str = "게임 소식") -> str:
    if category in ("게임 리뷰", "트렌드"):
        return "longform"
    words = source_word_count(source_text)
    return "brief" if 0 < words < 150 else "longform"


def common_rules(category: str = "게임 소식", article_format: str = "longform") -> str:
    """짧은 작성 지시만 반환한다. 문서 전문 주입은 제거했다(2026-12-25).

    약 5만 자 규칙 전문이 글쓰기를 방해해, 기준(분량·사실·이미지)만
    남기고 나머지는 모델이 재료로 판단하게 한다.
    """
    leak = (
        " 유출 검증이면 제목에 루머·유출·미확인 중 하나를 넣고, "
        "전적이 없는 출처는 미검증으로 명시하라."
        if category == LEAK_CATEGORY else ""
    )
    length = (
        "원문이 짧은 공지다. 단신으로 본문 산문 400~700자만 써라. 분량을 채우려고 배경·감상·동어반복을 붙이지 마라. "
        if article_format == "brief"
        else "본문 산문은 공백 포함 3,500자 이상(상한 없음)으로 처음부터 길게 써라. 소제목 4~5개를 두고 각 소제목 아래 산문을 700자 이상씩 써라. 요약으로 끝내지 말고 재료의 배경·맥락·수치·비교·한국 독자 판단까지 풀어 써라. "
    )
    return length + SHORT_RULES + leak


class GateBlocked(RuntimeError):
    """기계 검증 게이트를 통과하지 못해 기사를 저장하지 않았다.

    app_id를 실어 보내면 호출자가 그 후보를 제외하고 다음 후보로
    넘어갈 수 있다.
    """

    def __init__(self, message: str, app_id: Optional[int] = None):
        super().__init__(message)
        self.app_id = app_id


def fetch_og_image(page_url: str) -> Optional[str]:
    """공식 사이트·원본 기사 페이지의 og:image를 이미지 후보로 가져온다."""
    if not page_url or not page_url.startswith("http"):
        return None
    try:
        request = urllib.request.Request(page_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=15) as response:
            html_text = response.read(300_000).decode("utf-8", errors="replace")
    except Exception:
        return None
    match = re.search(
        r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\'][^>]+content=["\']([^"\']+)',
        html_text,
    ) or re.search(
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+(?:property|name)=["\'](?:og:image|twitter:image)["\']',
        html_text,
    )
    if not match:
        return None
    return urllib.parse.urljoin(page_url, html.unescape(match.group(1))).split("?")[0]


def extract_article_text(page_url: str, html_text: Optional[str] = None) -> str:
    """원문 페이지에서 기사 본문만 추출한다.

    RSS 제목·설명만으로 장문 기사를 쓰지 않기 위한 재료 확보 단계다.
    article/main을 우선하고 내비게이션·헤더·푸터·사이드바를 제거한 뒤
    문단 텍스트를 모은다. 실패하면 빈 문자열을 돌려 호출자가 보류한다.
    """
    if html_text is None:
        if not page_url or not page_url.startswith("http"):
            return ""
        try:
            request = urllib.request.Request(page_url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=20) as response:
                html_text = response.read(2_000_000).decode("utf-8", errors="replace")
        except Exception as exc:
            log(f"원문 본문 추출 실패({page_url}): {exc}")
            return ""
    try:
        soup = BeautifulSoup(html_text, "html.parser")
    except Exception:
        return ""
    for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "aside", "form", "iframe", "svg"]):
        tag.decompose()
    root = soup.find("article") or soup.find("main") or soup.body or soup
    paragraphs = []
    seen = set()
    for node in root.find_all(["p", "h2", "h3", "li", "blockquote"]):
        text = re.sub(r"\s+", " ", node.get_text(" ", strip=True)).strip()
        if len(text) < 30 or text in seen:
            continue
        seen.add(text)
        paragraphs.append(text)
    if not paragraphs:
        text = re.sub(r"\s+", " ", root.get_text(" ", strip=True)).strip()
        return text[:12000]
    return "\n\n".join(paragraphs)[:12000]


def _store_title_matches(query: str, name: str) -> bool:
    # 접두·부분 토큰 일치 금지. 'Steam' 질의가 'Steam Prison' 이미지를
    # 가져온 것이 2027-01-02 사건의 이미지 원인이다.
    return subject_title_matches(query, name)


def _fetch_json(url: str, payload: Optional[dict] = None) -> Optional[dict]:
    try:
        data = json.dumps(payload).encode() if payload is not None else None
        headers = {"User-Agent": USER_AGENT}
        if data:
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, headers=headers)
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.loads(response.read(1_000_000).decode("utf-8", "replace"))
    except Exception:
        return None


def collect_official_store_images(title: str) -> list[dict]:
    """스팀 후보가 없을 때만 쓰는 공식 스토어 폴백 수집.

    에픽게임즈 스토어, GOG, 닌텐도 공식 스토어에서 제목이 맞는
    게임의 공식 키아트와 스크린샷만 가져온다. 플레이스테이션과
    엑스박스는 공식 블로그와 스토어 페이지의 og:image가 출처
    페이지 허용 목록으로 들어온다. 제목 대조를 통과하지 못하면
    버리고, 실패해도 빈 목록이라 발행 경로를 막지 않는다.
    """
    query = str(title or "").strip()
    if not query or query.lower() in GENERIC_SUBJECTS:
        return []
    out: list[dict] = []

    def push(url: str, source_name: str, kind: str = "official", subject_title: str = "") -> None:
        if url:
            out.append({"url": url, "source_name": source_name, "kind": kind,
                        "subject_title": subject_title or query})

    # GOG 공식 스토어 카탈로그
    data = _fetch_json(
        "https://catalog.gog.com/v1/catalog?limit=5&order=desc%3Ascore"
        "&productType=in%3Agame&query=like%3A" + urllib.parse.quote(query)
    )
    for product in (data or {}).get("products") or []:
        if _store_title_matches(query, product.get("title", "")):
            for shot in (product.get("screenshots") or [])[:6]:
                push(str(shot).replace("_{formatter}", ""), "GOG 공식 스토어", "official_screenshot", product.get("title", ""))
            if product.get("coverHorizontal"):
                push(str(product["coverHorizontal"]).replace("_{formatter}", ""), "GOG 공식 스토어", "official", product.get("title", ""))
            break
    # 닌텐도 공식 스토어 검색
    tokens = [t for t in re.split(r"[^A-Za-z0-9]+", query) if len(t) > 1]
    if tokens:
        params = urllib.parse.urlencode({
            "q": " AND ".join(f"title:{t}" for t in tokens),
            "fq": "type:GAME", "rows": "5", "wt": "json",
            "fl": "title,url,image_url,image_url_h2x1_s",
        })
        data = _fetch_json(f"https://search.nintendo-europe.com/en/select?{params}")
        for doc in ((data or {}).get("response") or {}).get("docs") or []:
            if _store_title_matches(query, doc.get("title", "")):
                push(doc.get("image_url_h2x1_s", ""), "닌텐도 공식 스토어", "official", doc.get("title", ""))
                push(doc.get("image_url", ""), "닌텐도 공식 스토어", "official", doc.get("title", ""))
                break
    # 에픽게임즈 스토어 GraphQL
    gql = (
        "query searchStoreQuery($allowCountries:String,$category:String,$count:Int,"
        "$country:String!,$keywords:String,$locale:String,$sortBy:String,$sortDir:String)"
        "{Catalog{searchStore(allowCountries:$allowCountries,category:$category,"
        "count:$count,country:$country,keywords:$keywords,locale:$locale,"
        "sortBy:$sortBy,sortDir:$sortDir){elements{title keyImages{type url}}}}}"
    )
    data = _fetch_json("https://store.epicgames.com/graphql", {
        "query": gql,
        "variables": {
            "allowCountries": "KR", "category": "games/edition/base", "count": 5,
            "country": "KR", "keywords": query, "locale": "ko",
            "sortBy": "relevancy", "sortDir": "DESC",
        },
    })
    elements = (((data or {}).get("data") or {}).get("Catalog") or {}).get("searchStore", {}).get("elements") or []
    for element in elements:
        if _store_title_matches(query, element.get("title", "")):
            key_images = element.get("keyImages") or []
            wide = [k for k in key_images if re.search(r"wide|screenshot", k.get("type", ""), re.I)]
            for key_image in (wide or key_images)[:6]:
                push(key_image.get("url", ""), "에픽게임즈 스토어 공식", "official", element.get("title", ""))
            break
    if out:
        log(f"공식 스토어 수집: '{query}' 공식 이미지 {len(out)}장 확보")
    return out


def collect_youtube_thumbnails(text: str, page_url: str) -> list[dict]:
    """공식 페이지가 링크한 유튜브 트레일러 썸네일만 후보로 쓴다.

    출처 페이지가 공식 허용 목록일 때만 읽는다. 웹진 기사에 박힌
    임의 영상 썸네일은 공식 트레일러인지 확인할 수 없어 버린다.
    """
    if not is_official_image_host(page_url or ""):
        return []
    out: list[dict] = []
    seen: set[str] = set()
    for video_id in re.findall(
        r"(?:youtube(?:-nocookie)?\.com/(?:watch\?v=|embed/|shorts/)|youtu\.be/)([A-Za-z0-9_-]{6,})",
        text or "",
    ):
        if video_id in seen:
            continue
        seen.add(video_id)
        out.append({
            "url": f"https://i.ytimg.com/vi/{video_id}/maxresdefault.jpg",
            "source_name": "공식 유튜브 트레일러",
            "kind": "official",
            "page_url": page_url,
            "width": 1280,
        })
        if len(out) >= 3:
            break
    return out


def collect_image_candidates(
    *,
    steam_details: Optional[dict] = None,
    cover_image: Optional[str] = None,
    extra: Optional[list[dict]] = None,
    title: str = "",
    source_page_url: str = "",
    source_text: str = "",
) -> list[dict]:
    """공식 출처 이미지 후보만 모으고 1차 필터를 적용한다.

    RSS 설명 HTML의 img와 비공식 og:image는 쓰지 않는다. 스팀에
    있는 게임도 스팀 스크린샷과 공식 스토어(에픽, GOG, 닌텐도),
    퍼블리셔 공식 사이트, 공식 페이지가 링크한 유튜브 트레일러
    썸네일을 같은 후보 풀에 넣고 출처별로 섞어 VLM 장면 종류와
    품질 기준으로 골고루 배정한다.
    공식 블로그와 스토어 페이지의 og:image는 출처 페이지가 공식
    허용 목록일 때만 후보가 된다.
    """
    raw: list[dict] = []
    for item in extra or []:
        url = item.get("url") or ""
        raw.append({
            "url": url,
            "source_name": item.get("source_name") or "공식 발표",
            "kind": "official" if is_official_image_host(url) else "rss",
            "page_url": item.get("page_url") or source_page_url,
            "subject_title": item.get("subject_title") or title,
        })
    details = steam_details or {}
    for shot in details.get("screenshots") or []:
        raw.append({"url": shot, "source_name": "Steam 공식 스토어", "kind": "steam_screenshot", "subject_title": details.get("name") or title})
    if details.get("capsule_image"):
        raw.append({
            "url": details["capsule_image"],
            "source_name": "Steam 공식 스토어",
            "kind": "steam_capsule",
            "subject_title": details.get("name") or title,
        })
    official_name = "개발사·퍼블리셔 공식 사이트"
    publishers = details.get("publishers") or details.get("developers") or []
    if publishers:
        official_name = f"{publishers[0]} 공식 사이트"
    for page_url in (details.get("website"), details.get("support_url")):
        if page_url:
            og = fetch_og_image(page_url)
            if og:
                raw.append({
                    "url": og,
                    "source_name": official_name,
                    "kind": "official" if is_official_image_host(og) else "official_site",
                    "subject_title": details.get("name") or title,
                })
    # 스팀 유무와 상관없이 공식 스토어와 프레스킷 이미지를 같은
    # 후보 풀에 넣는다. 스팀만 우선하지 않는다.
    raw.extend(collect_official_store_images(title))
    for cand in collect_youtube_thumbnails(source_text, source_page_url):
        cand["subject_title"] = title
        raw.append(cand)
    # 대상 고정: 출처가 공식이어도 기사 대상과 다른 작품의 이미지는
    # 후보 풀에 넣지 않는다. 대상명이 없는 후보도 버린다.
    if title and title.strip().lower() not in GENERIC_SUBJECTS:
        before = len(raw)
        raw = [c for c in raw if subject_title_matches(title, c.get("subject_title") or "")]
        if len(raw) != before:
            log(f"이미지 대상 대조: '{title}'과 다른 대상 이미지 {before - len(raw)}장 제외")
    else:
        raw = []
    # 출처별로 번갈아 섞어 한 출처가 후보 상한을 독점하지 않게 한다.
    groups: dict[str, list[dict]] = {}
    for cand in raw:
        groups.setdefault(cand.get("source_name") or "", []).append(cand)
    mixed: list[dict] = []
    while any(groups.values()):
        for group in groups.values():
            if group:
                mixed.append(group.pop(0))
    raw = mixed
    if cover_image:
        raw = [c for c in raw if c["url"].split("?")[0] != cover_image.split("?")[0]]
    kept, rejected = filter_candidates(raw)
    LAST_IMAGE_DIAGNOSTICS.clear()
    LAST_IMAGE_DIAGNOSTICS.update({
        "candidateCount": len(raw),
        "keptCount": len(kept),
        "rejected": rejected,
        "steamScreenshots": len(details.get("screenshots") or []),
        "steamMovies": len(details.get("movies") or []),
        "trailer": (details.get("movies") or [{}])[0] if details.get("movies") else None,
    })
    if rejected:
        reasons = sorted({r["reason"] for r in rejected})
        log(f"이미지 1차 필터: 후보 {len(raw)}장 중 {len(kept)}장 유지, 탈락 {len(rejected)}건 ({', '.join(reasons)})")
    else:
        log(f"이미지 1차 필터: 후보 {len(raw)}장 전부 유지")
    return kept[:12]


def _record_vlm_result(topic: str, status: str, *, model: str = "", selected: int = 0,
                       downloaded: int = 0, passed: int = 0, dropped: int = 0,
                       scenes: dict | None = None, error: str = "",
                       sources: dict | None = None) -> dict:
    """VLM 태깅 결과를 실행 로그와 진단에 남긴다.

    status는 success(태깅 성공), fallback(호출 실패로 태그 없이 공식
    후보 사용), no_candidates, download_failed 중 하나다. 관리자
    화면이 이 기록을 한 줄로 보여준다."""
    entry = {
        "id": f"vlm-{len(VLM_LOG)}-{int(time.time() * 1000)}",
        "topic": str(topic or "")[:120],
        "status": status,
        "model": model,
        "selected": selected,
        "downloaded": downloaded,
        "passed": passed,
        "dropped": dropped,
        "scenes": scenes or {},
        "sources": sources or {},
        "fallbackUsed": status == "fallback",
        "quota": bool("429" in str(error) or "RESOURCE_EXHAUSTED" in str(error)),
        "error": str(error)[:300],
        "slug": "",
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    VLM_LOG.append(entry)
    LAST_IMAGE_DIAGNOSTICS["vlmResult"] = entry
    secret = os.environ.get("OPS_CRON_SECRET", "").strip()
    if secret:
        try:
            request = urllib.request.Request(
                "https://metaspecdaily.com/api/admin/operations",
                data=json.dumps({"action": "record_vlm_result", **entry}).encode("utf-8"),
                headers={"content-type": "application/json", "x-ops-secret": secret},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=5):
                pass
        except Exception:
            pass
    return entry


def tag_image_candidates(client: genai.Client, candidates: list[dict], topic: str = "") -> list[dict]:
    """최대 8장을 비전 모델로 태깅하고 품질 게이트를 적용한다.

    태깅 실패 시 후보를 그대로 반환하지 않는다. 장면을 확인하지 못한
    이미지를 본문에 넣으면 캡션이 추측이 되므로 빈 목록으로 막는다.
    """
    selected = select_vlm_candidates(candidates, 8)
    if not selected:
        LAST_IMAGE_DIAGNOSTICS["vlm"] = {"selected": 0, "tags": [], "error": "후보 없음"}
        _record_vlm_result(topic, "no_candidates", error="후보 없음")
        return []
    parts = []
    downloadable = []
    mime_by_ext = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif"}
    for cand in selected:
        url = cand["url"]
        ext = "." + url.rsplit(".", 1)[-1].lower() if "." in url.rsplit("/", 1)[-1] else ""
        if ext not in mime_by_ext:
            continue
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=20) as response:
                data = response.read(4_000_001)
        except Exception as exc:
            log(f"VLM 이미지 내려받기 실패({url}): {exc}")
            continue
        if len(data) > 4_000_000:
            continue
        downloadable.append(cand)
        parts.append(types.Part.from_bytes(data=data, mime_type=mime_by_ext[ext]))
    if not downloadable:
        LAST_IMAGE_DIAGNOSTICS["vlm"] = {"selected": len(selected), "tags": [], "error": "이미지를 내려받지 못함"}
        _record_vlm_result(topic, "download_failed", selected=len(selected), error="이미지를 내려받지 못함")
        return []
    listing = "\n".join(
        f"{i}. {cand['url']} (출처: {cand.get('source_name')})"
        for i, cand in enumerate(downloadable)
    )
    prompt = f"""첨부 이미지를 순서대로 보고 각 이미지를 태깅하라. 주제: {topic}
이미지 목록:
{listing}
규칙:
- caption_ko와 alt_ko는 화면에 실제로 보이는 것만 한국어로 쓴다. 고유명사와 시스템명을 추측하지 않는다.
- 주제와 무관하거나 로고, 배너, 텍스트 위주면 scene_type을 irrelevant로 둔다.
- quality_score와 suitability는 1부터 10까지 정수다. UI 글자가 많은 이미지는 carousel과 reels 적합도를 낮게 준다.
- watermark가 보이면 true로 둔다."""
    last_error = None
    for model in [m for m in LIGHT_MODELS if m not in QUOTA_DEAD_MODELS]:
        try:
            response = client.models.generate_content(
                model=model,
                contents=[prompt, *parts],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ImageTags,
                    max_output_tokens=4096,
                    thinking_config=types.ThinkingConfig(
                        thinking_level="HIGH" if model == "gemini-helium" else "LOW"
                    ),
                ),
            )
            parsed = getattr(response, "parsed", None)
            tags = parsed if isinstance(parsed, ImageTags) else ImageTags.model_validate_json(response.text)
            by_index = {tag.index: tag for tag in tags.tags}
            tagged = []
            schema_dropped = 0
            for i, cand in enumerate(downloadable):
                tag = by_index.get(i)
                if not tag:
                    continue
                entry = {
                    **cand,
                    "scene_type": tag.scene_type,
                    "caption_ko": tag.caption_ko.strip(),
                    "alt_ko": tag.alt_ko.strip(),
                    "quality_score": max(1, min(10, tag.quality_score)),
                    "text_overlay": tag.text_overlay,
                    "watermark": tag.watermark,
                    "suitability": tag.suitability.model_dump(),
                }
                # 이미지 태그 스키마 강제(2단계): 캡션·alt·출처가
                # 깨진 태그는 그 이미지만 버린다. 예전에는 빈 캡션이
                # 그대로 흘러 게이트에서 후보 전체가 막혔다.
                tag_errors = article_schema.validate_kind("imageTag", {
                    "index": i,
                    "scene_type": entry["scene_type"],
                    "caption_ko": entry["caption_ko"],
                    "alt_ko": entry["alt_ko"],
                    "quality_score": entry["quality_score"],
                    "text_overlay": entry["text_overlay"],
                    "watermark": entry["watermark"],
                    "suitability": entry["suitability"],
                    "source_name": cand.get("source_name") or "공식 출처",
                    "url": cand.get("url"),
                })
                if tag_errors:
                    log(f"이미지 태그 스키마 위반({article_schema.schema_mode()}) index={i}: {tag_errors}")
                    if article_schema.schema_mode() == "enforce":
                        schema_dropped += 1
                        continue
                tagged.append(entry)
            if schema_dropped and not tagged:
                # 태그가 전부 구조 위반이면 VLM 실패와 같은 취급으로
                # 공식 후보 중립 캡션 폴백에 넘긴다(후보를 죽이지 않는다).
                raise ValueError(f"이미지 태그 {schema_dropped}건 전부 스키마 위반")
            passed, dropped = apply_quality_gate(tagged)
            LAST_IMAGE_DIAGNOSTICS["vlm"] = {
                "model": model,
                "selected": len(selected),
                "downloaded": len(downloadable),
                "tags": [
                    {k: c.get(k) for k in ("url", "scene_type", "caption_ko", "alt_ko", "quality_score", "text_overlay", "watermark", "suitability")}
                    for c in tagged
                ],
                "passed": [c["url"] for c in passed],
                "dropped": [
                    {"url": c["url"], "scene_type": c.get("scene_type"), "quality_score": c.get("quality_score")}
                    for c in dropped
                ],
            }
            log(
                "VLM 태깅 완료: "
                + json.dumps(LAST_IMAGE_DIAGNOSTICS["vlm"], ensure_ascii=False)[:3000]
            )
            record_ai_usage("python_vlm_tagging", model, True, response=response)
            scenes: dict = {}
            for c in passed:
                scenes[c.get("scene_type") or "unknown"] = scenes.get(c.get("scene_type") or "unknown", 0) + 1
            source_counts: dict = {}
            for c in passed:
                name = c.get("source_name") or "공식 출처"
                source_counts[name] = source_counts.get(name, 0) + 1
            _record_vlm_result(topic, "success", model=model, selected=len(selected),
                               downloaded=len(downloadable), passed=len(passed),
                               dropped=len(dropped), scenes=scenes, sources=source_counts)
            return passed
        except Exception as exc:
            record_ai_usage("python_vlm_tagging", model, False, error=str(exc))
            if _is_quota_error(exc) or "504" in str(exc) or "DEADLINE" in str(exc):
                # VLM에서 한도에 걸린 모델을 본문 작성에서 다시 찌르지 않는다.
                mark_quota_dead(model)
            last_error = exc
            log(f"VLM 태깅 실패({model}), 다음 모델로 시도: {exc}")
            continue
    LAST_IMAGE_DIAGNOSTICS["vlm"] = {
        "selected": len(selected), "downloaded": len(downloadable),
        "tags": [], "error": str(last_error),
    }
    # VLM 호출 자체가 실패(429 등)하면 공식 후보까지 버려 후보 전체가
    # 이미지 부족으로 탈락했다. 공식 스크린샷은 장면 태그 없이 중립
    # 캡션으로 배치한다(관리자 경로와 동일). 품질 판정 탈락과는 다르다.
    log(f"VLM 태깅 실패로 공식 후보 {len(downloadable)}장을 태그 없이 사용: {last_error}")
    fallback_sources: dict = {}
    for c in downloadable:
        name = c.get("source_name") or "공식 출처"
        fallback_sources[name] = fallback_sources.get(name, 0) + 1
    _record_vlm_result(topic, "fallback", selected=len(selected),
                       downloaded=len(downloadable), passed=len(downloadable),
                       scenes={"environment": len(downloadable)}, error=str(last_error),
                       sources=fallback_sources)
    return [
        {**cand, "scene_type": "environment",
         "caption_ko": "공식 스토어 스크린샷", "alt_ko": "공식 스토어 스크린샷 화면",
         "quality_score": 7, "text_overlay": "low", "watermark": False,
         "suitability": {"article": 7, "hero": 5, "carousel": 5, "reels": 5},
         "vlmFailed": True}
        for cand in downloadable
    ]


def prepare_image_candidates(
    client: genai.Client,
    candidates: list[dict],
    cover_image: Optional[str],
    topic: str = "",
) -> tuple[list[dict], Optional[str]]:
    """VLM 태깅 후 대표 이미지를 정하고 본문 후보에서 대표를 제외한다."""
    tagged = tag_image_candidates(client, candidates, topic)
    hero = pick_hero(tagged) if len(tagged) >= 2 else None
    if hero:
        cover_image = hero["url"]
        tagged = [c for c in tagged if c["url"] != hero["url"]]
        LAST_IMAGE_DIAGNOSTICS["hero"] = {
            "url": hero["url"], "scene_type": hero.get("scene_type"),
            "caption_ko": hero.get("caption_ko"), "promoted": True,
        }
        log(f"대표 이미지 승격: {hero['url']} ({hero.get('scene_type')})")
    else:
        # 유일한 통과 후보가 대표 이미지와 같으면 대표를 비워
        # 그 이미지를 본문에 넣는다. 대표만 있고 본문 0장인
        # 기사를 만들지 않기 위해서다.
        if tagged and cover_image and all(c["url"] == cover_image for c in tagged):
            cover_image = None
        LAST_IMAGE_DIAGNOSTICS["hero"] = {"url": cover_image or "", "promoted": False}
    return tagged, cover_image


def image_candidate_block(candidates: list[dict]) -> str:
    if not candidates:
        return "[이미지 후보] 없음. 이미지를 지어내지 말고 [이미지 필요: 장면]으로 표시하라."
    lines = ["[이미지 후보 — VLM 태깅 완료. 시스템이 섹션에 자동 배정하므로 본문에 직접 넣지 마라]"]
    for i, cand in enumerate(candidates, start=1):
        lines.append(
            f"{i}. {cand['url']} (출처: {cand['source_name']}, 장면: {cand.get('scene_type')}, "
            f"품질: {cand.get('quality_score')}, 캡션: {cand.get('caption_ko')})"
        )
    return "\n".join(lines)


def download_image_parts(candidates: list[dict], limit: int = 6) -> list:
    """캡션을 실제 이미지로 쓰도록 후보 이미지를 모델 입력에 첨부한다."""
    parts = []
    mime_by_ext = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
    for cand in candidates[:limit]:
        url = cand["url"]
        ext = "." + url.rsplit(".", 1)[-1].lower() if "." in url.rsplit("/", 1)[-1] else ""
        if ext not in mime_by_ext:
            continue
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=20) as response:
                data = response.read(2_000_001)
        except Exception:
            continue
        if len(data) > 2_000_000:
            continue
        parts.append(types.Part.from_bytes(data=data, mime_type=mime_by_ext[ext]))
    return parts


# 금지 표현의 결정적 교체. 의미를 바꾸지 않는 삭제·완화만 한다.
_FORBIDDEN_REPLACEMENTS = {
    "결론적으로": "",
    "종합하면": "",
    "요약하자면": "",
    "한마디로": "",
    "마무리하며": "",
    "중요한 것은": "핵심은",
    "주목할 만한": "눈에 띄는",
    "눈여겨볼": "확인할",
    "라고 할 수 있다": "이다",
    "압도적인": "큰",
    "혁신적인": "새로운",
    "다채로운": "여러",
    "손쉽게": "쉽게",
    "다양한": "여러",
    "단단히": "확실히",
}


# --- 작성 단계 코드 강제 (프롬프트를 늘리지 않는다) ---
# 게이트 규칙은 프롬프트 문장이 아니라 입력 확정과 결정적 수리로 지킨다.
def resolve_subject(probe_title: str, steam_name: str, title: str, material: str) -> str:
    """핵심 대상 게임명을 입력 단계에서 확정한다.

    식별 결과가 플랫폼명뿐이면 재료 본문의 인용 작품명과
    스팀 상점명으로 실제 게임명을 뽑는다. 제목 문장 전체를
    검색어로 던지지 않는다.
    """
    for cand in (steam_name, probe_title):
        cand = (cand or "").strip()
        if cand and cand.lower() not in GENERIC_SUBJECTS and len(cand) >= 2:
            return cand
    text = f"{title}\n{material}"
    for pattern in (
        r"['‘’\"]([A-Z][A-Za-z0-9 :\-']{2,40})['‘’\"]",
        r"\b([A-Z][A-Za-z0-9']+(?: [A-Z][A-Za-z0-9']+){1,5})\b(?=\s+(?:is|are|was|will|has|gets|goes)\b)",
    ):
        for m in re.finditer(pattern, text):
            cand = m.group(1).strip(" :-")
            if cand.lower() not in GENERIC_SUBJECTS and len(cand.split()) <= 6:
                return cand
    return (probe_title or "").strip()


def _strip_gate_sentences(body: str) -> str:
    """메타 문장과 수치 없는 데이터 주장을 코드가 제거한다."""
    out = []
    for block in body.split("\n"):
        if block.lstrip().startswith(("#", "!", "|", "-", "*")):
            out.append(block); continue
        sentences = re.split(r"(?<=[.!?。])\s+", block)
        kept = [x for x in sentences if x.strip() and not META_SENTENCE_RE.search(x)
                and not (DATA_CLAIM_RE.search(x) and not re.search(r"\d", x))]
        out.append(" ".join(kept))
    return "\n".join(out)


def _ensure_subject_in_body(body: str, subjects: list[str]) -> str:
    """확정된 게임명이 본문에 없으면 첫 문단에 코드가 넣는다."""
    norm = lambda x: re.sub(r"[\s&'’‘\"“”()]", "", x or "").lower()
    missing = [x.strip() for x in subjects if x and x.strip()
               and x.strip().lower() not in GENERIC_SUBJECTS and norm(x) not in norm(body)]
    if not missing:
        return body
    label = "·".join(dict.fromkeys(missing))
    lines = body.split("\n")
    for i, line in enumerate(lines):
        if line.strip() and not line.lstrip().startswith(("#", "!", "|", "-", "*")):
            lines[i] = f"{label} 관련 소식이다. " + line.lstrip()
            return "\n".join(lines)
    return f"{label} 관련 소식이다.\n\n" + body


def repair_article(
    article: Article, candidates: list[dict], source_urls: set[str], cover_image: Optional[str] = None
) -> Article:
    """형식 위반을 재작성 호출 없이 결정적으로 수리한다.

    사실·수치를 만들지 않는다. 태그 개수, description 길이, 금지 표현,
    후보에 없는 이미지·링크 제거, 이미지 출처 표기, 출처 섹션처럼
    기계적으로 고칠 수 있는 것만 손댄다. 분량·분석 품질 같은 본질
    위반은 그대로 게이트 재작성으로 넘긴다.
    """
    # 태그: 중복 제거, # 제거, 3~6개로 맞춘다.
    tags: list[str] = []
    for tag in article.tags or []:
        cleaned = str(tag).strip().lstrip("#").strip()
        if cleaned and cleaned not in tags:
            tags.append(cleaned)
    for fallback in (article.game_title.strip(), article.category, "게임 데이터"):
        if len(tags) >= 3:
            break
        if fallback and fallback not in tags:
            tags.append(fallback)
    article.tags = tags[:6]
    article.metrics = (article.metrics or [])[:3]

    # description: 130자를 넘으면 문장·공백 경계에서 자른다.
    description = (article.description or "").strip()
    if len(description) > 130:
        cut = description[:129]
        boundary = max(cut.rfind("다."), cut.rfind(". "), cut.rfind(" "))
        if boundary >= 100:
            cut = cut[: boundary + (2 if cut[boundary : boundary + 2] == "다." else 1)]
        description = cut.rstrip(" ,")[:129]
        if not description.endswith((".", "다")):
            description += "."
        article.description = description[:130]

    # 제목 끝 카테고리 접미사는 코드가 제거한다.
    article.title = TITLE_CATEGORY_SUFFIX_RE.sub("", (article.title or "").strip()).rstrip(" :：-–—")
    # 제목: 48자를 넘고 구분자가 있으면 그 지점에서 줄인다.
    title = (article.title or "").strip()
    if len(title) > 48:
        for separator in (",", ":", " - ", "…"):
            head = title.split(separator)[0].strip()
            if 35 <= len(head) <= 48:
                title = head
                break
        article.title = title

    body = _ensure_subject_in_body(_strip_gate_sentences(normalize_body(article.body_markdown)), [article.game_title, article.game_title_en])
    for phrase, replacement in _FORBIDDEN_REPLACEMENTS.items():
        body = body.replace(phrase, replacement)
        article.title = article.title.replace(phrase, replacement)
    body = re.sub(r"[ \t]{2,}", " ", body)
    body = re.sub(r"^\s*,\s*", "", body, flags=re.MULTILINE)

    # 캡션 출처는 호스트 기준으로 코드가 확정한다. 후보 source_name이
    # 웹진명으로 잘못 붙어 있어도 실제 이미지 출처와 맞게 고친다.
    _host_labels = (("steamstatic", "Steam 공식 스토어"), ("steampowered", "Steam 공식 스토어"),
                    ("gog-statics", "GOG 공식 스토어"), ("gog.com", "GOG 공식 스토어"),
                    ("nintendo", "닌텐도 공식 스토어"), ("epicgames", "에픽게임즈 스토어 공식"),
                    ("playstation", "PlayStation 공식"), ("xbox", "Xbox 공식"),
                    ("gamerant", "GameRant"), ("gamespot", "GameSpot"),
                    ("ignimgs", "IGN"), ("ign.com", "IGN"), ("ytimg", "공식 유튜브 트레일러"))
    for c in candidates:
        host = urllib.parse.urlparse(c["url"]).netloc.lower()
        label = next((v for k, v in _host_labels if k in host), None)
        if label:
            c["source_name"] = label
    _fixed = (article.game_title_en or "").strip()
    if _fixed and _fixed.lower() not in GENERIC_SUBJECTS:
        candidates = [c for c in candidates
                      if not c.get("subject_title") or subject_title_matches(_fixed, c["subject_title"])]
    allowed_images = {c["url"]: c.get("source_name") or "공식 출처" for c in candidates}
    lines: list[str] = []
    seen_images: set[str] = set()
    for line in body.splitlines():
        image = re.search(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", line)
        if image:
            url = image.group(2)
            # 후보에 없는(지어낸) 이미지와 중복 이미지는 줄째로 뺀다.
            if url not in allowed_images or url in seen_images:
                continue
            seen_images.add(url)
            if len(image.group(1).strip()) < 8:
                alt = f"{article.game_title.strip() or '게임'} 공식 이미지"
                line = line.replace(f"![{image.group(1)}]", f"![{alt}]", 1)
            lines.append(line)
            continue
        # 허용 목록에 없는 출처 링크는 표시 문구만 남긴다.
        def _strip_link(match: re.Match) -> str:
            return match.group(0) if match.group(2) in source_urls else match.group(1)

        line = re.sub(r"(?<!!)\[([^\]]*)\]\((https?://[^)\s]+)\)", _strip_link, line)
        lines.append(line)

    # 이미지 바로 아래 출처 표기가 없으면 후보 출처로 붙인다.
    repaired: list[str] = []
    for index, line in enumerate(lines):
        repaired.append(line)
        image = re.search(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", line)
        if not image:
            continue
        following = "\n".join(lines[index + 1 : index + 3])
        if "출처" not in following:
            repaired.append(f"*이미지 출처: {allowed_images[image.group(1)]}*")
    body = "\n".join(repaired)
    # 캡션 출처는 작성 AI 문구가 아니라 후보 source_name으로 코드가 확정한다.
    _lines = body.split("\n")
    for _i, _line in enumerate(_lines):
        _img = re.search(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", _line)
        if not _img or _img.group(1) not in allowed_images:
            continue
        for _j in range(_i + 1, min(_i + 3, len(_lines))):
            if "이미지 출처:" in _lines[_j]:
                _lines[_j] = re.sub(r"이미지 출처:\s*[^*]+", f"이미지 출처: {allowed_images[_img.group(1)]}", _lines[_j])
                break
    body = "\n".join(_lines)

    # 후보가 있으면 태깅 여부와 본문 구조를 가리지 않고 결정적
    # 배정으로 본문 이미지를 넣는다. 태그 없는 공식 후보도 중립
    # 캡션으로 들어가며, 대표 이미지는 본문에서 재사용하지 않는다.
    if candidates:
        body, picks = assign_images(body, candidates, hero_url=cover_image or "")
        LAST_IMAGE_DIAGNOSTICS["sectionPicks"] = picks
        if picks:
            log(
                "섹션 이미지 배정: "
                + json.dumps(picks, ensure_ascii=False)[:2000]
            )

    # 출처 링크가 없거나 한 곳만 인용했으면 허용 출처를 출처 섹션에 붙인다.
    cited = {
        url
        for _text, url in re.findall(r"(?<!!)\[([^\]]*)\]\((https?://[^)\s]+)\)", body)
        if url in source_urls
    }
    cited_hosts = {urllib.parse.urlparse(url).netloc for url in cited}
    allowed_hosts = {urllib.parse.urlparse(url).netloc for url in source_urls}
    media_labels = {"eurogamer": "유로게이머 Eurogamer", "bloomberg": "블룸버그 Bloomberg",
                    "reuters": "로이터 Reuters", "ign.com": "IGN", "polygon": "폴리곤 Polygon",
                    "gamespot": "게임스팟 GameSpot", "pcgamer": "PC 게이머 PC Gamer",
                    "kotaku": "코타쿠 Kotaku", "vg247": "VG247",
                    "gamesradar": "게임스레이더 GamesRadar+",
                    "rockpapershotgun": "록 페이퍼 샷건 Rock Paper Shotgun",
                    "gematsu": "게마츠 Gematsu", "siliconera": "실리코네라 Siliconera",
                    "automaton": "오토마톤 Automaton", "nintendolife": "닌텐도 라이프 Nintendo Life",
                    "pushsquare": "푸시 스퀘어 Push Square", "purexbox": "퓨어 엑스박스 Pure Xbox",
                    "blog.playstation": "PlayStation Blog 공식", "news.xbox": "Xbox Wire 공식",
                    "gamesindustry": "게임스인더스트리 GamesIndustry.biz",
                    "inven": "인벤", "thisisgame": "디스이즈게임"}
    def _source_label(url: str) -> str:
        host = urllib.parse.urlparse(url).netloc.lower()
        return next((label for key, label in media_labels.items() if key in host), host)
    for url in source_urls:
        body = re.sub(r"\[원본 출처\s*\d*\]\(" + re.escape(url) + r"\)", f"[{_source_label(url)}]({url})", body)
    if source_urls and (not cited or (len(allowed_hosts) >= 2 and len(cited_hosts) < 2)):
        missing = [url for url in sorted(source_urls) if url not in cited]
        if missing:
            additions = "\n".join(f"- [{_source_label(url)}]({url})" for url in missing)
            if re.search(r"^#{1,6}\s*(출처|원본 출처|참고 자료)\s*$", body, re.MULTILINE):
                body = body.rstrip() + "\n" + additions
            else:
                body = body.rstrip() + "\n\n## 출처\n\n" + additions

    # 독자 판단 마지막 줄이 질문이 아니면 게임명으로 질문을 닫는다.
    reader = re.search(
        r"^#{1,6}\s*독자 판단\s*$(.*?)(?=^#{1,6}\s|\Z)",
        body,
        re.MULTILINE | re.DOTALL,
    )
    if reader:
        section_lines = [
            line.strip()
            for line in reader.group(1).splitlines()
            if line.strip() and not line.strip().startswith(("![", "|", "*이미지"))
        ]
        if not section_lines or not section_lines[-1].endswith("?"):
            game = article.game_title.strip() or "이 게임"
            question = f"{game}의 이번 변화가 실제 플레이 판단까지 바꿀 수 있을까?"
            # 질문은 본문 맨 끝(출처 섹션 뒤)이 아니라 독자 판단 섹션
            # 맨 끝에 넣어야 게이트가 마지막 줄로 인정한다.
            insert_at = reader.start(1) + len(reader.group(1).rstrip())
            body = body[:insert_at] + f"\n\n{question}" + body[insert_at:]

    article.body_markdown = body
    return article


def _gate_kwargs(article: Article, candidates: list[dict], source_urls: set[str], cover_image: Optional[str], subject: str = "", source_subject_text: str = "") -> dict:
    rumor = None
    if article.category == LEAK_CATEGORY:
        rumor = {
            "evidence_level": article.evidence_level,
            "verification_status": article.verification_status,
            "credibility_score": article.credibility_score,
            "leaker_name": article.leaker_name,
            "claim_summary": article.claim_summary,
        }
    return {
        "category": article.category,
        "title": article.title,
        "body": normalize_body(article.body_markdown),
        "description": article.description,
        "tags": article.tags,
        "cover_image": cover_image,
        "play_memo": False,
        "allowed_image_urls": {c["url"] for c in candidates},
        "allowed_source_urls": set(source_urls),
        "rumor": rumor,
        "article_format": article.format,
        "subject": subject or article.game_title_en or article.game_title,
        "image_subjects": {c["url"]: c.get("subject_title") or "" for c in candidates},
        "source_subject_text": source_subject_text,
    }


def generate_with_gate(
    client: genai.Client,
    prompt: str,
    *,
    candidates: list[dict],
    source_urls: set[str],
    cover_image: Optional[str] = None,
    prepare=None,
    max_attempts: int = 4,
    subject: str = "",
    source_subject_text: str = "",
) -> Article:
    """생성 → 기계 검증 → 위반 목록을 주고 재작성. 최대 3회.

    끝까지 통과하지 못하면 GateBlocked를 던지고 기사를 저장하지 않는다.
    prepare(article)는 검증 전에 카테고리 강제·사양표 삽입 같은
    시스템 후처리를 적용하는 콜백이다.
    """
    image_parts = download_image_parts(candidates)
    current_prompt = prompt
    last_result = None
    for attempt in range(1, max_attempts + 1):
        if attempt > 1 and run_budget_exceeded():
            break
        # 재작성에는 이미지를 다시 보내지 않는다. 위반 사유와 초안만으로 고친다.
        article = generate_article(client, current_prompt, image_parts=image_parts if attempt == 1 else None, stage="python_writing" if attempt == 1 else "python_gate_rewrite")
        if prepare is not None:
            article = prepare(article)
        article = repair_article(article, candidates, source_urls, cover_image)
        result = validate_article(**_gate_kwargs(article, candidates, source_urls, cover_image, subject, source_subject_text))
        if result.ok:
            log(f"기계 검증 게이트 통과 ({attempt}/{max_attempts}회, {result.stats})")
            return article
        last_result = result
        # 4회차는 분량 부족만 남았을 때의 마지막 확장 기회다.
        if attempt >= 3 and {v.code for v in result.violations} != {"body_too_short"}:
            break
        log(f"기계 검증 게이트 위반 {len(result.violations)}건 ({attempt}/{max_attempts}회):\n{result.describe()}")
        # 재작성은 위반 사유와 이전 초안만 짧게 보낸다.
        # 전체 작성 프롬프트와 재료를 다시 보내면 토큰과 시간이 녹는다.
        current_prompt = (
            "[재작성] 아래 위반만 고쳐 전체 기사를 다시 써라. "
            "없는 사실·수치·이미지·링크를 만들지 마라. "
            "분량 부족이면 각 소제목 아래를 배경·맥락·수치·비교로 확장해 3,500자 이상으로 만들어라.\n"
            + result.describe()
            + "\n\n[이전 초안 JSON]\n"
            + article.model_dump_json(exclude_none=True)
        )
    raise GateBlocked(
        "기계 검증 게이트를 통과하지 못해 기사를 저장하지 않습니다:\n"
        + (last_result.describe() if last_result else "")
    )


def edit_article(
    client: genai.Client,
    article: Article,
    *,
    candidates: list[dict],
    source_urls: set[str],
    cover_image: Optional[str] = None,
) -> Article:
    """교정 AI 호출은 제거했다(2026-12-25). 게이트 통과 초안을 그대로 쓴다."""
    return article


def _topic_tokens(text: str) -> set[str]:
    stop = {"the","a","an","and","for","with","new","update","game","games","steam","official","announces","announced","reveals","revealed","launches","release","released","trailer","update"}
    return {t for t in re.findall(r"[a-z0-9]{3,}", (text or "").lower()) if t not in stop}


def is_duplicate_topic(title: str, game_title_en: str = "") -> bool:
    """최근 발행 기사와 같은 주제면 True. 연속 중복 발행을 막는다."""
    candidate = _topic_tokens(f"{title} {game_title_en}")
    if len(candidate) < 2:
        return False
    posts = sorted(POSTS_DIR.glob("*.md"), key=lambda x: x.stat().st_mtime, reverse=True)[:30]
    for post in posts:
        try:
            head = post.read_text(encoding="utf-8")[:2000]
        except OSError:
            continue
        existing = _topic_tokens(post.stem.replace("-", " ") + " " + head)
        # 게임명 토큰 2개 이상 겹치고 후보 핵심 토큰의 절반 이상이면 같은 주제
        if len(candidate & existing) >= 2 and len(candidate & existing) / len(candidate) >= 0.5:
            return True
    return False


def _fact_check_risks(article, material: str) -> list[str]:
    """AI 팩트체크가 필요한 문제 신호를 결정적으로 찾는다.

    수치·날짜·가격·인용처럼 재료와 기계 대조가 가능한 핵심 주장이
    재료에 없거나, 유출 검증처럼 출처 전적 판단이 필요한 경우만
    AI를 부른다. 문제가 없으면 게이트를 통과한 원본을 그대로 쓴다.
    """
    risks: list[str] = []
    if article.category == LEAK_CATEGORY:
        risks.append("유출 검증 기사")
    text = "\n".join([article.title or "", article.description or "", article.body_markdown or ""])
    material_norm = re.sub(r"[\s,]", "", material or "")
    # 수치·날짜·가격 토큰이 재료에 그대로 있는지 대조한다.
    tokens = set(re.findall(r"\d[\d,]*\.?\d*\s*(?:%|원|달러|엔|위안|유로|년|월|일|시간|분|초|명|개|편|위|점|GB|MB|TB)?", text))
    missing = []
    for token in tokens:
        compact = re.sub(r"[\s,]", "", token)
        number = re.match(r"\d+\.?\d*", compact)
        if not number:
            continue
        value = number.group(0)
        # 한 자리 수와 흔한 연도 표기는 오탐이 많아 제외한다.
        if len(value.replace(".", "")) < 2:
            continue
        if value not in material_norm and compact not in material_norm:
            missing.append(token.strip())
    if len(missing) >= 3:
        risks.append("재료에 없는 수치 후보 " + ", ".join(sorted(missing)[:5]))
    quotes = re.findall(r"[“\"']([^“”\"']{8,80})[”\"']", text)
    missing_quotes = [q for q in quotes if q.strip() and q.strip() not in (material or "")]
    if len(missing_quotes) >= 2:
        risks.append("재료에 없는 인용 후보")
    return risks


def fact_check_article(client, article, material: str, *, candidates, source_urls, cover_image=None, prepare=None, subject="", source_subject_text=""):
    """문제 신호가 있을 때만 경량 모델로 팩트체크한다.

    게이트를 통과했고 재료 대조에서 문제가 없으면 원본을 그대로
    써서 매 기사마다 AI를 한 번 더 부르는 낭비를 없앤다.
    """
    risks = _fact_check_risks(article, material)

    def record_verdict(verdict: str) -> None:
        # 팩트체크 판정을 스키마 구조로 기록한다(2단계). 프롬프트는
        # 늘리지 않는다. 판정 기록이 깨지면 로그로만 남기고 흐름은 막지 않는다.
        record = {
            "verdict": verdict,
            "risks": [r[:300] for r in risks][:20],
            "unsupported_claims": [],
            "checked_claims": len(risks),
        }
        errors = article_schema.validate_kind("factCheckVerdict", record)
        if errors:
            log(f"팩트체크 판정 스키마 위반: {errors}")
        LAST_IMAGE_DIAGNOSTICS["factCheck"] = record
        log(f"팩트체크 판정: {verdict} (위험 신호 {len(risks)}건)")

    if not risks:
        log("팩트체크: 재료 대조 문제 없음, AI 호출 없이 원본 유지")
        record_verdict("skipped_no_risk")
        return article
    log("팩트체크 AI 호출 사유: " + "; ".join(risks))
    prompt = (
        "아래 기사 초안의 핵심 주장(수치·날짜·가격·인용·공식 발표)을 재료와 대조해 팩트체크하라. "
        "재료에 없거나 틀린 주장은 제거하거나 재료대로 고치고, 나머지는 그대로 유지하라. "
        "단신(brief)은 400~700자, 장문(longform)은 3,000자 이상과 이미지·캡션·출처를 유지하라. 원문에 없는 보상·메커니즘·커뮤니티 반응·감상, GMT/UTC 미변환, 필수 엔티티 누락을 지적해 고쳐라. 기사 전체를 같은 양식으로 반환하라.\n\n"
        f"[재료]\n{material[:9000]}\n\n[초안 JSON]\n"
        + article.model_dump_json(exclude_none=True)
    )
    checked = generate_article(client, prompt, fast=True, stage="python_fact_check")
    if prepare is not None:
        checked = prepare(checked)
    checked = repair_article(checked, candidates, source_urls, cover_image)
    result = validate_article(**_gate_kwargs(checked, candidates, source_urls, cover_image, subject, source_subject_text))
    if not result.ok:
        # 팩트체크 모델이 고치면서 게이트를 깨면 후보 전체를 버리지 않고
        # 게이트를 통과했던 원본을 쓴다. 원본도 같은 재료로 쓴 기사다.
        log("팩트체크본 게이트 미달로 원본 유지: " + result.describe().replace("\n", " ")[:500])
        record_verdict("kept_original")
        return article
    log("팩트체크 더블체크 통과")
    record_verdict("repaired" if checked.model_dump() != article.model_dump() else "pass")
    return checked



def create_news_articles(
    client: genai.Client, processed: dict, candidates: list[dict]
) -> int:
    # 통과 가능성이 높은 후보부터 시도한다. 재료가 길고 공식 이미지가
    # 붙은 후보가 게이트·이미지 기준을 통과할 확률이 높다.
    def candidate_score(it: dict) -> int:
        link = str(it.get("link") or "")
        score = min(len(it.get("description") or ""), 2000)
        score += 800 * min(len(it.get("image_urls") or []), 4)
        if "store.steampowered.com" in link:
            score += 6000
        if "/news/app/" in link or "/app/" in link:
            score += 2000
        if it.get("source") in ("PlayStation Blog", "Xbox Wire"):
            score += 1500
        if not it.get("image_urls") and "steampowered.com" not in link:
            # 공식 이미지 후보가 없을 가능성이 높아 식별 호출을 낭비한다.
            score -= 3000
        return score

    fresh = []
    for it in candidates:
        # 후보 스키마 강제(2단계): 구조가 깨진 후보는 AI 호출 전에
        # 걸러 그 후보만 건너뛴다. 예전에는 깨진 후보가 시도 슬롯을
        # 차지하거나 중간에서 KeyError로 후보 전체를 죽였다.
        # shadow 모드에서는 위반만 기록하고 기존 흐름을 유지한다.
        schema_errors = article_schema.validate_kind("candidate", it)
        if schema_errors:
            log(f"후보 스키마 위반({article_schema.schema_mode()}): {it.get('title', '')!r} {schema_errors}")
            if article_schema.schema_mode() == "enforce":
                record_candidate_failure(
                    str(it.get("title") or "(제목 없음)"),
                    "후보 스키마 위반으로 건너뜀: " + "; ".join(schema_errors)[:300],
                )
                continue
        if is_duplicate_topic(it.get("title", "")):
            # 중복 주제가 시도 슬롯을 차지하지 않게 AI 호출 전에 뺀다.
            processed["news_ids"].append(it["id"])
            continue
        fresh.append(it)
    if len(fresh) != len(candidates):
        save_processed(processed)
    candidates = sorted(fresh, key=candidate_score, reverse=True)[:MAX_NEWS_CANDIDATES_PER_RUN]
    if not candidates:
        log("작업 A: 새 Steam 뉴스가 없습니다.")
        return 0

    created = 0
    editorial_failures = 0
    systemic_failures: list[str] = []
    for item in candidates:
        if created >= MAX_NEWS_PER_RUN:
            break
        if run_budget_exceeded():
            record_candidate_failure(item["title"], "실행 시간 상한 초과로 중단")
            break
        source_name = item.get("source", "Steam 공식 뉴스")
        if is_duplicate_topic(item.get("title", "")):
            log(f"자동 발행: 최근 기사와 같은 주제라 건너뜀: {item['title']}")
            processed["news_ids"].append(item["id"])
            save_processed(processed)
            continue
        try:
            if created:
                time.sleep(2)  # Gemini 무료 티어 RPM 보호
            # 원문 본문 확보가 먼저다. RSS 설명만으로 장문을 쓰지 않는다.
            # 스팀 그룹 뉴스 페이지는 다른 공지가 섞인 목록형 페이지라
            # 본문 추출이 다른 대상 재료를 끌어온다. RSS 설명만 쓴다.
            if "/news/group/" in item["link"]:
                article_text = item.get("description") or ""
            else:
                article_text = extract_article_text(item["link"])
            if len(article_text) < 500 and len(item.get("description") or "") >= 500:
                # 원문 페이지 추출이 막혀도 RSS 설명이 재료로 충분하면 쓴다.
                article_text = item["description"]
            source_text = f"{item['title']}\n{item['description']}\n{article_text}"
            article_format = decide_article_format(source_text)
            min_chars = int((EDITORIAL_POLICY.get("research") or {}).get("min_single_source_extracted_chars") or 500)
            # 짧은 공지는 재료 부족으로 보류하지 않고 단신으로 쓴다.
            if len(article_text) < min_chars and not (article_format == "brief" and len(article_text) >= 120):
                log(
                    f"작업 A: 원문 본문 부족으로 보류 "
                    f"(추출 {len(article_text)}자, 필요 {min_chars}자): {item['title']}"
                )
                editorial_failures += 1
                record_candidate_failure(item["title"], f"원문 본문 부족 {len(article_text)}자")
                processed["news_ids"].append(item["id"]); save_processed(processed)
                continue
            # 스팀 링크에 앱 번호가 있으면 식별 AI를 부르지 않는다.
            app_id = None
            cover_image = None
            steam_details = {}
            steam_app_match = re.search(r"/(?:news/app|app)/(\d+)", item["link"])
            if steam_app_match:
                direct_app_id = int(steam_app_match.group(1))
                direct_details = fetch_game_details(direct_app_id)
                if direct_details.get("name"):
                    probe = type("Probe", (), {
                        "game_title_en": direct_details["name"],
                        "category": LEAK_CATEGORY if has_leak_signal(item.get("title", ""), item.get("description", "")) else "게임 소식",
                    })()
                    category = probe.category
                    app_id = direct_app_id
                    cover_image = direct_details.get("header_image") or None
                    steam_details = direct_details
                else:
                    probe = None
            else:
                probe = None
            if probe is None:
              # 1단계: 핵심 게임과 카테고리만 식별해 공식 이미지 후보를 모은다.
              # 후보 없이 본문을 쓰게 하면 모델이 이미지 URL을 지어내기 때문이다.
              probe = generate_article(
                client,
                "아래 뉴스 원자료에서 핵심 게임의 공식 영문 타이틀(game_title_en, 플랫폼명 금지)과 "
                "카테고리만 식별하라. category는 기본 '게임 소식'이고, 원자료가 "
                "미공개 정보의 유출·루머를 명시적으로 다룰 때만 '유출 검증'이다. "
                "title·description·body_markdown에는 식별 결과 한 문장만 넣어라.\n\n"
                f"제목: {item['title']}\n설명: {item['description']}",
                fast=True, stage="python_identify",
            )
            category = probe.category if probe.category == LEAK_CATEGORY else "게임 소식"
            if category == LEAK_CATEGORY and not has_leak_signal(item.get("title", ""), item.get("description", "")):
                category = "게임 소식"
            # 대상 고정: 식별 결과가 플랫폼명이거나 후보 제목·설명에
            # 없으면 다른 대상 재료가 합쳐진 것이다. 제목·설명에서
            # 다시 뽑아도 확정되지 않으면 이 후보를 버리고 다음으로 간다.
            primary_text = f"{item['title']}\n{item.get('description') or ''}"
            subject = (probe.game_title_en or "").strip()
            if not app_id and not subject_in_text(subject, primary_text):
                fallback = resolve_subject("", "", item["title"], item.get("description") or "")
                subject = fallback if subject_in_text(fallback, primary_text) else ""
            if not subject or subject.lower() in GENERIC_SUBJECTS:
                editorial_failures += 1
                record_candidate_failure(item["title"], f"핵심 대상 확정 실패(식별 결과 {probe.game_title_en!r})로 후보 제외")
                processed["news_ids"].append(item["id"]); save_processed(processed)
                continue
            probe.game_title_en = subject
            # 추출 본문에 고정 대상이 없으면 다른 대상 재료로 보고 버린다.
            if article_text and not subject_in_text(subject, article_text) and len(item.get("description") or "") >= 120:
                article_text = item["description"]
            if not app_id:
                matched = search_steam_app(subject)
                app_id, cover_image = matched if matched else (None, None)
                steam_details = fetch_game_details(app_id) if app_id else {}
                if steam_details.get("name") and not subject_title_matches(subject, steam_details["name"]):
                    # 상점 상세가 다른 대상이면 재료·이미지·출처에서 전부 뺀다.
                    app_id, cover_image, steam_details = None, None, {}
            extra = [
                {"url": url, "source_name": source_name}
                for url in item.get("image_urls") or []
            ]
            og_image = fetch_og_image(item["link"])
            if og_image:
                extra.append({"url": og_image, "source_name": source_name})
            image_candidates = collect_image_candidates(
                steam_details=steam_details, cover_image=cover_image, extra=extra,
                title=subject,
                source_page_url=item["link"],
                source_text=f"{item.get('description', '')}\n{article_text}",
            )
            LAST_IMAGE_DIAGNOSTICS["candidateTopic"] = item["title"]
            LAST_IMAGE_DIAGNOSTICS["appId"] = app_id
            image_candidates, cover_image = prepare_image_candidates(
                client, image_candidates, cover_image, subject
            )
            hosts = {urllib.parse.urlparse(c["url"]).netloc for c in image_candidates}
            if len(image_candidates) < MIN_IMAGES[category]:
                # 이미지 장수·출처 다양성을 채울 공식 후보가 없으면 지어내지
                # 않고 이 건을 건너뛴다. processed에 넣지 않아 다음 실행에서
                # 후보가 보강되면 다시 시도한다.
                log(
                    f"작업 A: 공식 이미지 후보 부족으로 건너뜀 "
                    f"(후보 {len(image_candidates)}장, 필요 대표 {MIN_IMAGES[category]}장): {item['title']}"
                )
                editorial_failures += 1
                record_candidate_failure(item["title"], f"공식 이미지 후보 부족 {len(image_candidates)}장, VLM={LAST_IMAGE_DIAGNOSTICS.get('vlm', {}).get('error', '')}")
                processed["news_ids"].append(item["id"]); save_processed(processed)
                continue
            source_urls = {item["link"]}
            if app_id:
                source_urls.add(f"https://store.steampowered.com/app/{app_id}/")
            if steam_details.get("website"):
                source_urls.add(steam_details["website"])

            prompt = f"""
너는 전 장르 게임 트렌드·데이터 분석 웹진 '메타스펙(MetaSpec)'의 기자다.
아래 뉴스 원자료(출처: {source_name})를 재료로 읽고, 메타스펙의 의견·해석을 담은 한국어 기사를 작성하라.

category는 "{category}"로 지정하라.{" 유출 검증 필드(evidence_level, verification_status, credibility_score, leaker_name, claim_summary)를 채우고, 제목에 루머·유출·미확인 중 하나를 넣어라. 전적이 없는 출처는 미검증으로 명시하라." if category == LEAK_CATEGORY else ""}
spec_score는 원자료에 명확한 평가 수치가 있을 때만 채우고, 없으면 null로 둬라.
_subject는 "{subject}"이다. game_title_en도 같은 값으로 지정하라.
- slug_en에는 기사 내용을 설명하는 영단어를 하이픈으로 이은 URL 슬러그를 쓴다. 숫자만으로 된 슬러그, 해시 슬러그, 앱 ID 슬러그는 금지한다.
- 출처 링크는 아래 허용 목록의 URL만 그대로 쓴다. 허용 목록에 없는 링크를 만들지 않는다. 인용 매체를 밝힌다.
- 본문은 재료의 흐름에 맞게 구성한다. 표·지표는 비교가 실제로 필요할 때만 넣고, metrics는 기사 판단에 직접 쓰이는 것만 최대 3개까지 넣는다. 날짜·편수·배경 수치를 지표로 도배하지 마라. format은 "{article_format}"로 지정하라.
spec_metrics는 null로 둬라.

[허용 출처 링크]
{chr(10).join(sorted(source_urls))}

{image_candidate_block(image_candidates)}

{common_rules(category, article_format)}

[원자료]
제목: {item['title']}
링크: {item['link']}
발행 정보: {item['pub_date']}
설명: {item['description']}

[스팀 공식 정보 — 배경·맥락 재료]
{json.dumps({k: steam_details.get(k) for k in ("name","short_description","genres","release_date","price_overview","developers","publishers") if steam_details.get(k)}, ensure_ascii=False)}

[원문 본문 — 추출 재료. 이 범위 밖 사실을 만들지 마라]
{article_text[:7000]}
""".strip()

            def prepare(article: Article) -> Article:
                article.category = category
                article.spec_metrics = None
                article.game_title_en = subject
                article.game = subject
                article.format = article_format
                return article

            article = generate_with_gate(
                client, prompt, candidates=image_candidates,
                source_urls=source_urls, cover_image=cover_image, prepare=prepare,
                subject=subject, source_subject_text=primary_text,
            )
            article = edit_article(
                client, article, candidates=image_candidates,
                source_urls=source_urls, cover_image=cover_image,
            )
            article = prepare(article)
            if is_duplicate_topic(item.get("title", ""), article.game_title_en):
                log(f"자동 발행: 같은 주제 기사 존재로 발행하지 않음: {article.title}")
                processed["news_ids"].append(item["id"])
                save_processed(processed)
                continue
            article = fact_check_article(
                client, article, f"제목: {item['title']}\n설명: {item['description']}\n{article_text}",
                candidates=image_candidates, source_urls=source_urls,
                cover_image=cover_image, prepare=prepare,
                subject=subject, source_subject_text=primary_text,
            )
        except QuotaExhausted:
            # 할당량이 찬 상태에서는 다음 후보를 시도해도 전부 실패한다.
            raise
        except (GateBlocked, ArticleFormatError) as exc:
            editorial_failures += 1
            record_candidate_failure(item["title"], str(exc))
            # 탈락 후보를 기록하지 않으면 매 실행 같은 후보만 다시
            # 시도해 새 기사가 영원히 안 나온다.
            processed["news_ids"].append(item["id"]); save_processed(processed)
            log(f"작업 A: 후보 탈락, 다음 후보로 진행: {exc}")
            continue
        except Exception as exc:
            # 한 건이 실패해도 이미 만든 기사와 다음 작업은 살린다.
            # 게이트 차단·생성 실패한 뉴스는 processed에 넣지 않아 다음
            # 실행에서 다시 시도한다.
            systemic_failures.append(str(exc))
            record_candidate_failure(item["title"], f"생성 실패: {exc}")
            processed["news_ids"].append(item["id"]); save_processed(processed)
            log(f"작업 A: 뉴스 1건 생성 실패, 다음 항목으로 진행: {exc}")
            continue
        path = write_article(
            article, unique_english_slug(article.slug_en, article.game_title_en + " " + item.get("title", "")) + ".md",
            source_texts=(item.get("title", ""), item.get("description", "")),
            app_id=app_id, cover_image=cover_image,
            candidates=image_candidates, source_urls=source_urls,
        )
        processed["news_ids"].append(item["id"])
        save_processed(processed)
        created += 1
        log(f"작업 A: {path.relative_to(ROOT)} 생성")

    if created == 0:
        if systemic_failures and not editorial_failures:
            raise RuntimeError(
                "새 뉴스 기사를 한 건도 생성하지 못했습니다: "
                + systemic_failures[-1]
            )
        # 게이트·이미지 부족은 편집상 탈락이지 인프라 장애가 아니다.
        # 워크플로를 실패로 만들면 검증·발행 단계까지 건너뛰게 된다.
        raise GateBlocked(
            f"후보 {len(candidates)}건을 시도했지만 게이트·이미지 기준을 "
            "통과한 뉴스 기사가 없습니다. 탈락 사유: "
            + " | ".join(CANDIDATE_FAILURES[-12:])
        )
    return created

def create_review_articles(
    client: genai.Client, processed: dict, candidates: list[dict]
) -> int:
    if not candidates:
        log("작업 B: 아직 리뷰하지 않은 인기/신작 게임이 없습니다.")
        return 0

    # 첫 후보의 리뷰를 가져오지 못하거나 리뷰가 없으면 다음 후보를 시도한다.
    game = None
    app_id = None
    review_data = None
    last_error: Optional[Exception] = None
    for candidate in candidates[:20]:
        try:
            candidate_reviews = fetch_reviews(candidate["appid"])
        except Exception as exc:
            last_error = exc
            log(f"앱 {candidate['appid']} 리뷰 조회 실패, 다음 후보 확인: {exc}")
            continue
        if candidate_reviews["total_reviews"] < 500:
            log(f"앱 {candidate['appid']}는 리뷰 500개 미만이라 건너뜁니다.")
            continue
        details_check = fetch_game_details(candidate["appid"])
        genres = " ".join(details_check.get("genres") or [])
        if (
            (str(details_check.get("required_age") or "0").isdigit() and int(details_check.get("required_age") or 0) >= 18)
            or set(details_check.get("content_descriptors") or []) & {3, 4}
            or "성인" in genres
            or "Adult" in genres
        ):
            log(f"앱 {candidate['appid']}는 성인 전용이라 건너뜁니다.")
            continue
        game = candidate
        app_id = candidate["appid"]
        review_data = candidate_reviews
        break

    if game is None or app_id is None or review_data is None:
        if last_error is not None:
            raise RuntimeError(f"리뷰를 가져올 수 있는 게임을 찾지 못했습니다: {last_error}")
        log("작업 B: 리뷰가 있는 인기/신작 게임이 없습니다.")
        return 0

    details = fetch_game_details(app_id)
    kr_details = fetch_steam_app_details(app_id)
    positive_rate = review_data["positive_rate_percent"]
    spec_score = f"긍정률 {positive_rate}%" if positive_rate is not None else None

    # 프롬프트 재료 축소: 리뷰는 10건·600자까지, 상점 상세는
    # 판단에 쓰는 필드만 남긴다(스크린샷 URL·카테고리 나열 제외).
    source = {
        "game": {k: game.get(k) for k in ("name", "appid") if game.get(k) is not None},
        "store_details": {
            k: details.get(k)
            for k in ("name", "short_description", "genres", "release_date",
                      "price_overview", "pc_requirements", "developers", "publishers")
            if details.get(k)
        },
        "kr_price_and_specs": {
            k: kr_details.get(k)
            for k in ("price_text", "price_overview", "minimum", "recommended")
            if kr_details.get(k)
        },
        "review_summary": {
            key: value for key, value in review_data.items() if key != "reviews"
        },
        "player_reviews": [
            {**r, "review": str(r.get("review") or "")[:600]}
            for r in review_data["reviews"][:10]
        ],
    }
    cover_image = kr_details.get("header_image") or details.get("header_image") or (
        "https://shared.akamai.steamstatic.com/store_item_assets/"
        f"steam/apps/{app_id}/header.jpg"
    )
    merged_details = {**details, **{k: v for k, v in kr_details.items() if v}}
    image_candidates = collect_image_candidates(
        steam_details=merged_details, cover_image=cover_image, title=game["name"]
    )
    LAST_IMAGE_DIAGNOSTICS["candidateTopic"] = game["name"]
    LAST_IMAGE_DIAGNOSTICS["appId"] = app_id
    image_candidates, cover_image = prepare_image_candidates(
        client, image_candidates, cover_image, game["name"]
    )
    hosts = {urllib.parse.urlparse(c["url"]).netloc for c in image_candidates}
    if len(image_candidates) < MIN_IMAGES["게임 리뷰"]:
        raise GateBlocked(
            f"공식 이미지 후보 부족으로 리뷰를 만들지 않습니다 "
            f"(후보 {len(image_candidates)}장, 필요 대표 1장): {game['name']}. "
            "주제와 맞는 대표 이미지를 보강한 뒤 다시 시도하세요.",
            app_id=app_id,
        )
    source_urls = {f"https://store.steampowered.com/app/{app_id}/"}
    if merged_details.get("website"):
        source_urls.add(merged_details["website"])

    prompt = f"""
너는 전 장르 게임 트렌드·데이터 분석 웹진 '메타스펙(MetaSpec)'의 리뷰어다.
아래 Steam 상점 정보와 실제 플레이어 리뷰 원문을 근거로 한국어 리뷰 기사를 작성하라.
에디터 플레이 메모는 없다. 1인칭 체험 표현을 쓰지 말고 유저 리뷰와 공식 설명을 근거로 쓴다.

category는 반드시 "게임 리뷰"로 지정하라.
game_title은 "{game['name']}"으로 지정하라.
spec_score는 {json.dumps(spec_score, ensure_ascii=False)} 값을 그대로 사용하라.
game_title_en은 "{game['name']}"으로 지정하라.
spec_metrics에는 실제 유저 리뷰 원문을 근거로 다음 4가지 한국어 정량 지표를 채워라.
- approval_rate: 실제 스팀 긍정률 및 평가 등급 (예: "92% (매우 긍정적)")
- optimization_tier: 유저 리뷰 기반 최적화·요구 사양 체감 난이도 (예: "양호 · RTX 3060급 권장")
- playtime_value: 평균 플레이타임 및 가격 대비 가치 (예: "약 30시간 · 가성비 우수")
- target_player: 가장 만족할 핵심 유저 유형 1줄 요약 (예: "전술 빌드를 선호하는 턴제 전략 팬")
원자료에 근거가 없는 수치는 지어내지 말고 리뷰 경향으로 표현하라.
optimization_tier와 playtime_value는 kr_price_and_specs의 실제 GPU/RAM 사양과
한국 원화 가격(price_text)과 모순되지 않게 작성하라.
본문에는 '## 한국 스토어 가격 및 공식 PC 시스템 요구 사양' 섹션을 직접 쓰지 마라.
해당 표는 시스템이 [구매 가이드 및 종합 평가] 직전에 자동으로 삽입한다.


1. 도입: 긍정률, 리뷰 수, 확인 날짜, 가격·할인율을 먼저 쓰고, 플레이타임 근거가 원자료에 있을 때만 시간당 비용을 식과 함께 계산한다. 근거가 없으면 시간당 비용을 지어내지 않는다. 한 줄 판단을 붙인다.
2. 시스템·플레이 장면: 유저 리뷰와 공식 설명 근거로 상황-대응-체감 순서로 쓴다.
3. 긍정 문단: 반복 빈도가 높은 것부터 3~4개, 구체적 상황과 함께 쓴다.
4. 부정 문단: 긍정과 같은 비중으로 쓰고, 의견이 갈리는 조건을 명시한다.
5. 실제 유저 호평/비판 비교표: 수치가 든 표로 만든다(시스템 사양표와 별개다).
6. 성능·사양 해석: 표 수치를 나열하지 말고 어느 급 PC에서 확인할 항목인지 해석한다.
7. [구매 가이드 및 종합 평가]: 추천 플레이어와 종합 평가를 통합하고, 마지막은 조건부 판단 하나로 끝낸다. "추천 플레이어 유형"과 "종합 평가"를 따로 나누지 않는다.
본문 3,000자 이상(상한 없음) 목표. 핵심 주장만 출처 있는 것만 쓰고, 배경·맥락·커뮤니티 반응으로 본문을 채운다.

리뷰 원문을 길게 그대로 복사하지 말고 경향을 요약하라. 긍정 비율과 리뷰 수는
원자료의 수치만 사용하라. 시스템 요구 사양이 원자료에 없으면 없다고 밝히고
추측으로 사양을 만들지 마라.
출처 링크는 아래 허용 목록만 쓴다.

[허용 출처 링크]
{chr(10).join(sorted(source_urls))}

{image_candidate_block(image_candidates)}

{common_rules('게임 리뷰')}

[원자료 JSON]
{json.dumps(source, ensure_ascii=False, indent=2)}
""".strip()

    def prepare(article: Article) -> Article:
        article.category = "게임 리뷰"
        article.game_title = game["name"]
        article.spec_score = spec_score
        article.game_title_en = game["name"]
        if kr_details and "한국 스토어 가격 및 공식 PC 시스템 요구 사양" not in article.body_markdown:
            spec_section = build_spec_section(kr_details)
            body = normalize_body(article.body_markdown)
            marker = re.search(
                r"^##\s*.*(구매 가이드 및 종합 평가|총평).*$", body, flags=re.MULTILINE
            )
            if marker:
                body = body[: marker.start()] + spec_section + "\n\n" + body[marker.start() :]
            else:
                body = body + "\n\n" + spec_section
            article.body_markdown = body
        return article

    time.sleep(2)  # Gemini 무료 티어 RPM 보호
    try:
        article = generate_with_gate(
            client, prompt, candidates=image_candidates,
            source_urls=source_urls, cover_image=cover_image, prepare=prepare,
            subject=game["name"], source_subject_text=game["name"],
        )
    except (GateBlocked, ArticleFormatError) as exc:
        exc.app_id = app_id
        raise
    article = edit_article(
        client, article, candidates=image_candidates,
        source_urls=source_urls, cover_image=cover_image,
    )
    article = prepare(article)
    article = fact_check_article(
        client, article, json.dumps(source, ensure_ascii=False),
        candidates=image_candidates, source_urls=source_urls,
        cover_image=cover_image, prepare=prepare,
        subject=game["name"], source_subject_text=game["name"],
    )
    path = write_article(
        article, unique_english_slug(article.slug_en, article.game_title_en + " review") + ".md",
        app_id=app_id, cover_image=cover_image,
        candidates=image_candidates, source_urls=source_urls,
    )
    processed["reviewed_app_ids"].append(app_id)
    save_processed(processed)
    log(f"작업 B: {path.relative_to(ROOT)} 생성")
    return 1


def update_last_checked_if_needed(processed: dict, created: int) -> None:
    """신규 기사가 없을 때 30일 이상 지났으면 날짜만 갱신한다.

    GitHub Actions 예약 워크플로는 장기간 저장소 활동이 없으면 중지될 수 있어,
    이 날짜 갱신 커밋을 최소한의 활동 기록으로 남긴다.
    """
    today = datetime.now(timezone.utc).date()
    if created:
        processed["last_checked"] = today.isoformat()
        save_processed(processed)
        return

    last_checked = processed.get("last_checked", "")
    should_update = not last_checked
    if last_checked:
        try:
            previous = datetime.strptime(last_checked, "%Y-%m-%d").date()
            should_update = today - previous >= timedelta(days=30)
        except ValueError:
            should_update = True

    if should_update:
        processed["last_checked"] = today.isoformat()
        save_processed(processed)
        log("신규 데이터가 없어 last_checked 날짜만 갱신했습니다.")


def _write_step_summary(created: int, warnings: list[str], errors: list[str]) -> None:
    """GitHub Actions 요약에 결과를 남긴다. 로그를 열지 않아도 원인이 보인다."""
    for warning in warnings:
        print(f"::warning::{warning}", flush=True)
    for error in errors:
        print(f"::error::{error}", flush=True)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary_path:
        return
    lines = ["## 메타스펙 콘텐츠 수집", "", f"- 새 기사: {created}건"]
    for warning in warnings:
        lines.append(f"- 편집 탈락(정상 종료): {warning}")
    for error in errors:
        lines.append(f"- 인프라 오류: {error}")
    try:
        with open(summary_path, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
    except OSError:
        pass


def main() -> int:
    processed = load_processed()
    restore_quota_cooldowns(processed)
    merge_open_draft_processed(processed)
    client: Optional[genai.Client] = None
    created = 0
    errors: list[str] = []
    warnings: list[str] = []
    quota_dead = False

    # 새 데이터가 있는 작업에서만 API 키가 필요하도록 클라이언트를 늦게 만든다.
    def get_client() -> genai.Client:
        nonlocal client
        if client is None:
            client = make_client()
        return client

    # 후보 존재 여부를 먼저 확인하지 않으면 API 키가 없을 때도 뉴스 조회까지는
    # 진행할 수 있다. 각 작업은 독립적으로 실패를 기록한다.
    try:
        known_ids = set(processed["news_ids"])
        # 스팀과 외신을 번갈아 섞어 한쪽 소스만 발행되지 않게 한다.
        try:
            steam_items = [
                item for item in fetch_steam_news() if item["id"] not in known_ids
            ]
        except Exception as exc:
            log(f"스팀 뉴스 수집 실패, 외신만으로 계속: {exc}")
            steam_items = []
        external_items = [
            item for item in fetch_external_news() if item["id"] not in known_ids
        ]
        news_candidates = []
        for index in range(max(len(steam_items), len(external_items))):
            if index < len(external_items):
                news_candidates.append(external_items[index])
            if index < len(steam_items):
                news_candidates.append(steam_items[index])
        if news_candidates:
            created += create_news_articles(
                get_client(), processed, news_candidates
            )
        else:
            log("작업 A: 새 Steam 뉴스가 없습니다.")
    except GateBlocked as exc:
        warnings.append(f"작업 A 편집 탈락: {exc}")
        log(warnings[-1])
    except QuotaExhausted as exc:
        quota_dead = True
        errors.append(f"작업 A 할당량 소진: {exc}")
        log(errors[-1])
    except Exception as exc:
        errors.append(f"작업 A 실패: {exc}")
        log(errors[-1])

    if created:
        log("자동 발행: 이번 실행 1건 발행 완료, 리뷰는 건너뜀")
    if not quota_dead and not created and not run_budget_exceeded():
        try:
            reviewed = set(processed["reviewed_app_ids"])
            tried_app_ids: set[int] = set()
            reviews_created = 0
            attempts = 0
            while (
                reviews_created < MAX_REVIEWS_PER_RUN
                and attempts < MAX_REVIEW_ATTEMPTS_PER_RUN
                and not run_budget_exceeded()
            ):
                game_candidates = [
                    game
                    for game in fetch_featured_games()
                    if game["appid"] not in reviewed
                    and game["appid"] not in tried_app_ids
                ]
                if not game_candidates:
                    log("작업 B: 아직 리뷰하지 않은 인기/신작 게임이 없습니다.")
                    break
                attempts += 1
                try:
                    made = create_review_articles(
                        get_client(), processed, game_candidates
                    )
                except (GateBlocked, ArticleFormatError) as exc:
                    # 막힌 게임만 제외하고 다음 후보로 넘어간다. 예전에는
                    # 첫 후보가 막히면 실행 전체가 중단됐다.
                    if exc.app_id is not None:
                        tried_app_ids.add(exc.app_id)
                        if exc.app_id not in processed["reviewed_app_ids"]:
                            processed["reviewed_app_ids"].append(exc.app_id)
                            save_processed(processed)
                    record_candidate_failure(f"리뷰 후보 app {exc.app_id}", str(exc))
                    log(f"작업 B 후보 탈락, 다음 후보로 진행: {exc}")
                    if exc.app_id is None:
                        break
                    continue
                if made == 0:
                    break
                reviews_created += made
                created += made
                reviewed = set(processed["reviewed_app_ids"])
            if reviews_created == 0 and tried_app_ids:
                warnings.append(
                    f"작업 B 편집 탈락: 후보 {len(tried_app_ids)}건이 "
                    "게이트·이미지·양식 기준을 통과하지 못했습니다."
                )
        except QuotaExhausted as exc:
            errors.append(f"작업 B 할당량 소진: {exc}")
            log(errors[-1])
        except Exception as exc:
            errors.append(f"작업 B 실패: {exc}")
            log(errors[-1])

    # 게임 캘린더 일정은 매일 가볍게만 확인한다(한국시간 오전 9시 실행).
    # 메타스펙 스코어 수집은 매 실행(6시간마다) 50개씩 회전해 주요 500개를
    # 이틀 반이면 한 바퀴 돈다. 결과는 main에 커밋한다.
    # 기사 발행이 먼저다. 캘린더·스코어 수집이 기사 커밋을 늦추지
    # 않게, 기사가 나왔거나 시간 상한을 넘긴 실행에서는 건너뛰고
    # 다음 실행에서 수집한다.
    if created or run_budget_exceeded():
        log(f"캘린더·메타스코어 수집 건너뜀 (기사 {created}건, 경과 {int(run_elapsed_seconds())}초)")
    try:
        if created or run_budget_exceeded():
            raise _SkipCollection
        from datetime import datetime, timedelta, timezone
        kst_hour = datetime.now(timezone(timedelta(hours=9))).hour
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        if os.environ.get("GITHUB_EVENT_NAME") == "schedule" and kst_hour != 9:
            log("캘린더 일정 확인은 하루 한 번만 한다")
        else:
            import crawl_calendar
            crawl_calendar.light_calendar_check()
        import collect_metaspec_scores
        collect_metaspec_scores.main()
        if os.environ.get("GITHUB_ACTIONS"):
            import subprocess
            paths = ["src/data/schedule.json", "src/data/games-db.json"]
            changed = subprocess.run(["git", "status", "--porcelain", "--", *paths],
                                     capture_output=True, text=True).stdout.strip()
            if changed:
                subprocess.run(["git", "config", "user.name", "github-actions[bot]"], check=False)
                subprocess.run(["git", "config", "user.email",
                                "41898282+github-actions[bot]@users.noreply.github.com"], check=False)
                subprocess.run(["git", "add", *paths], check=False)
                subprocess.run(["git", "commit", "-m", "chore: 게임 캘린더 일정과 메타스코어 갱신"], check=False)
                # 실행 중 main이 앞서가면 푸시가 거부돼 수집 결과가 조용히
                # 사라졌다. 최신 main 위로 리베이스해 다시 푸시하고,
                # 끝내 실패하면 오류로 남긴다.
                pushed = False
                for attempt in range(3):
                    result = subprocess.run(["git", "push", "origin", "HEAD:main"],
                                            capture_output=True, text=True)
                    if result.returncode == 0:
                        pushed = True
                        break
                    log(f"메타스코어 커밋 푸시 거부({attempt + 1}/3): {result.stderr.strip()[-300:]}")
                    subprocess.run(["git", "fetch", "origin", "main"], check=False)
                    rebase = subprocess.run(["git", "rebase", "-X", "ours", "origin/main"],
                                            capture_output=True, text=True)
                    if rebase.returncode != 0:
                        subprocess.run(["git", "rebase", "--abort"], check=False)
                        log(f"메타스코어 커밋 리베이스 실패: {rebase.stderr.strip()[-300:]}")
                        break
                if not pushed:
                    errors.append("메타스코어 수집 결과 푸시 실패")
    except _SkipCollection:
        pass
    except Exception as exc:  # 크롤링 실패가 기사 수집을 막지 않는다
        log(f"캘린더·메타스코어 수집 실패(기사 수집은 계속): {exc}")
        errors.append(f"캘린더·메타스코어 수집 실패: {exc}")

    # 탈락 후보 기록(processed.json)이 기사 없는 실행에서도 남아야
    # 다음 실행이 같은 후보를 반복하지 않는다. 워크플로 발행 단계는
    # 기사 파일이 있을 때만 커밋하므로 여기서 직접 커밋한다.
    if os.environ.get("GITHUB_ACTIONS"):
        try:
            import subprocess
            save_processed(processed)
            changed = subprocess.run(
                ["git", "status", "--porcelain", "--", "src/data/processed.json"],
                capture_output=True, text=True).stdout.strip()
            if changed:
                subprocess.run(["git", "config", "user.name", "github-actions[bot]"], check=False)
                subprocess.run(["git", "config", "user.email",
                                "41898282+github-actions[bot]@users.noreply.github.com"], check=False)
                subprocess.run(["git", "add", "src/data/processed.json"], check=False)
                subprocess.run(["git", "commit", "-m", "chore: 기사 후보 처리 기록 갱신"], check=False)
                for attempt in range(3):
                    result = subprocess.run(["git", "push", "origin", "HEAD:main"],
                                            capture_output=True, text=True)
                    if result.returncode == 0:
                        break
                    log(f"처리 기록 푸시 거부({attempt + 1}/3): {result.stderr.strip()[-200:]}")
                    subprocess.run(["git", "fetch", "origin", "main"], check=False)
                    rebase = subprocess.run(["git", "rebase", "-X", "ours", "origin/main"],
                                            capture_output=True, text=True)
                    if rebase.returncode != 0:
                        subprocess.run(["git", "rebase", "--abort"], check=False)
                        break
        except Exception as exc:
            log(f"처리 기록 커밋 실패(계속): {exc}")
    update_last_checked_if_needed(processed, created)
    log(f"완료: 새 기사 {created}건")
    _write_step_summary(created, warnings, errors)

    # 편집 탈락(게이트·이미지 부족)은 정상 종료한다. 워크플로를 실패로
    # 만들면 검증·발행·초안 PR 단계까지 건너뛰어 부분 성과도 버려진다.
    # 할당량·인증·네트워크 같은 인프라 오류만 비정상 종료로 알린다.
    return 1 if errors and created == 0 else 0

if __name__ == "__main__":
    sys.exit(main())

