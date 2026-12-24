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
from pydantic import BaseModel, Field
from article_routing import LEAK_CATEGORY, decide_publication, has_leak_signal, target_dir
from post_rules import EDITORIAL_POLICY, GATE_VERSION, MIN_IMAGES, validate_article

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
    "?appids={appid}&cc=kr&l=korean"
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
MAX_NEWS_PER_RUN = 3
MAX_REVIEWS_PER_RUN = 2
# 앞 후보가 이미지 부족·게이트 차단으로 탈락하면 다음 후보로 넘어간다.
# 예전에는 앞 3건만 시도해 그 3건이 막히면 후보가 수십 건 있어도
# 실행 전체가 실패했고, 같은 후보를 다음 실행에서 또 시도했다.
MAX_NEWS_CANDIDATES_PER_RUN = 12
MAX_REVIEW_ATTEMPTS_PER_RUN = 6
# gemini-2.5-flash는 신규 사용자에게 더 이상 제공되지 않아 후속 모델을 쓴다.
# 기본 모델이 수요 급증(503)이나 할당량(429)에 걸리면 대체 모델로 넘어간다.
# 모델별 할당량이 따로 잡히므로 대체 모델이 많을수록 한 모델의 한도가
# 실행 전체를 막을 가능성이 줄어든다.
GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.1-flash-lite",
)
USER_AGENT = "MetaSpecBot/1.0 (+https://metaspecdaily.com)"

Category = Literal["게임 소식", "게임 리뷰", "트렌드", "유출 검증"]


class Metric(BaseModel):
    label: str = Field(description="핵심 지표 이름")
    value: str = Field(description="핵심 지표 값 (날짜·수치·짧은 상태)")
    source: Optional[str] = Field(default=None, description="확인된 지표 출처. 모르면 null")
    asOf: Optional[str] = Field(default=None, description="확인된 지표 기준일. 모르면 null")

class SpecMetrics(BaseModel):
    """리뷰 기사 정량 스펙 지표."""

    approval_rate: str = Field(description="실제 스팀 긍정률 및 평가 등급")
    optimization_tier: str = Field(description="유저 리뷰 기반 최적화·요구 사양 체감")
    playtime_value: str = Field(description="평균 플레이타임 및 가격 대비 가치")
    target_player: str = Field(description="가장 만족할 핵심 유저 유형 1줄 요약")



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

    title: str = Field(description="게임명·개발사·핵심 사실을 구체적으로 담은 한국어 제목(길이 제한 없음, 상투 꼬리 금지)")
    description: str = Field(description="핵심 수치와 결론을 담은 완결 문장(길이 제한 없음)")
    category: Category = Field(description="기사 카테고리")
    game_title: str = Field(description="기사의 대상 게임명 또는 주제")
    game: str = Field(default="", description="단일 게임 공식 타이틀만. 장르명·개발사명 금지, 특정 게임이 아니면 빈 문자열")
    metrics: list[Metric] = Field(default_factory=list, description="독자 판단에 실제로 쓰이는 핵심 지표만 최대 4개. 출처·기준 시점·연도는 지표가 아니며, 없으면 비워 둔다")
    spec_score: Optional[str] = Field(
        default=None,
        description="예: 긍정률 91%. 근거가 없으면 null",
    )
    slug_en: str = Field(
        default="",
        description=(
            "URL slug made of English words joined by hyphens that describe the article, "
            "e.g. queens-domain-devs-legend-of-melda-free-game. Never use a numeric-only, "
            "hash, or app-id slug. A number that is part of a game title is allowed."
        ),
    )
    game_title_en: str = Field(
        default="",
        description="핵심 게임의 공식 영문 타이틀. 특정 게임이 아닌 업계 전반 뉴스면 빈 문자열",
    )
    spec_metrics: Optional[SpecMetrics] = Field(
        default=None,
        description="게임 리뷰일 때만 채우는 정량 스펙 지표. 그 외에는 null",
    )
    tags: list[str] = Field(description="한국어 태그 3~6개")
    # 유출 검증 전용 (docs/RUMOR_PROMPT.md). 그 외 카테고리는 null.
    evidence_level: Optional[Literal["evidence", "reviewing", "low"]] = Field(default=None)
    verification_status: Optional[Literal["unconfirmed", "confirmed", "debunked"]] = Field(default=None)
    credibility_score: Optional[int] = Field(default=None, description="0~100. 밴드: 80 이상 evidence, 45~79 reviewing, 44 이하 low")
    leaker_name: Optional[str] = Field(default=None)
    claim_summary: Optional[str] = Field(default=None, description="검증할 주장을 한 문장으로")
    body_markdown: str = Field(
        description="프론트매터를 제외한 한국어 본문 마크다운"
    )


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
    if not title:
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
    if not items:
        return None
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
    }


def save_processed(processed: dict) -> None:
    PROCESSED_PATH.parent.mkdir(parents=True, exist_ok=True)
    PROCESSED_PATH.write_text(
        json.dumps(processed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


class QuotaExhausted(RuntimeError):
    """모든 대체 모델에서 할당량(429)에 걸렸다. 후보를 바꿔도 소용없다."""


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
    """RSS 설명 HTML에 든 이미지 URL을 순서대로 뽑는다(공식 뉴스 이미지 후보)."""
    urls = []
    for url in re.findall(r'<img[^>]+src=["\'](https?://[^"\']+)', html_text or ""):
        url = html.unescape(url).split("?")[0]
        if url not in urls:
            urls.append(url)
    return urls[:8]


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
        f"?appids={appid}&cc=kr&l=korean"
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
    return genai.Client(api_key=api_key)


_TRANSIENT_MARKERS = (
    "429", "500", "502", "503", "504",
    "RESOURCE_EXHAUSTED", "UNAVAILABLE", "overloaded", "quota",
)
_QUOTA_MARKERS = ("429", "RESOURCE_EXHAUSTED", "quota")


def _is_quota_error(exc: Exception) -> bool:
    message = str(exc)
    return any(marker in message for marker in _QUOTA_MARKERS)


def generate_article(client: genai.Client, prompt: str, image_parts: Optional[list] = None) -> Article:
    # 수요 급증(503)·할당량(429)은 같은 모델을 오래 붙잡지 않고
    # 대체 모델로 바로 넘어간다. 예전 방식(10초+30초 대기 후 대체 1회)은
    # 할당량이 찬 모델에서 시간만 쓰고 실행 전체를 실패로 만들었다.
    attempts = (
        (GEMINI_MODELS[0], 0),
        (GEMINI_MODELS[0], 10),
        *((model, 0) for model in GEMINI_MODELS[1:]),
    )
    last_error: Optional[Exception] = None
    quota_errors = 0
    for attempt, (model, delay) in enumerate(attempts, start=1):
        if delay:
            log(f"Gemini 일시 오류로 {delay}초 후 재시도합니다 ({attempt}/{len(attempts)}).")
            time.sleep(delay)
        try:
            contents = [prompt, *(image_parts or [])] if image_parts else prompt
            response = client.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=Article,
                    temperature=0.4,
                    max_output_tokens=8192,
                ),
            )
            break
        except Exception as exc:
            last_error = exc
            message = str(exc)
            if _is_quota_error(exc):
                quota_errors += 1
            # 모델 없음(404)도 다음 대체 모델로 넘어가면 살릴 수 있다.
            if not any(marker in message for marker in _TRANSIENT_MARKERS) and "404" not in message:
                raise
            log(f"Gemini {model} 호출 실패, 다음 모델로 시도합니다: {exc}")
    else:
        if quota_errors and quota_errors >= len(attempts) - 1:
            raise QuotaExhausted(
                f"모든 Gemini 모델에서 할당량에 걸렸습니다: {last_error}"
            )
        raise RuntimeError(f"Gemini 호출이 반복 실패했습니다: {last_error}")

    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, Article):
        return parsed
    if parsed is not None:
        return Article.model_validate(parsed)
    return Article.model_validate_json(response.text)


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
    ]
    if article.game.strip():
        lines.append(f"game: {yaml_string(article.game.strip())}")
    if article.metrics:
        lines.append("metrics:")
        for m in article.metrics[:4]:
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
        lines.append('imageCredit: "출처: Steam 공식 스토어"')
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
    tags = [tag.strip().lstrip("#") for tag in article.tags if tag.strip()]
    lines.append(f"tags: {json.dumps(tags, ensure_ascii=False)}")
    lines.extend(["---", "", body, ""])

    path = destination / filename
    print(f"[{status}] {path}")
    path.write_text("\n".join(lines), encoding="utf-8")
    return path


_DOC_CACHE: dict[str, str] = {}


def load_editorial_doc(name: str) -> str:
    """docs/ 문서를 저장소 루트 기준으로 읽는다.

    예전 코드는 임포트하지 않은 pathlib를 쓰고 bare except로 삼켜서
    편집 지침이 한 번도 프롬프트에 들어가지 않았다. 이제는 문서가
    없으면 조용히 넘어가지 않고 실행을 멈춘다.
    """
    if name not in _DOC_CACHE:
        path = ROOT / "docs" / name
        _DOC_CACHE[name] = path.read_text(encoding="utf-8")
    return _DOC_CACHE[name]


ANALYSIS_DESIGN = """
[분석 설계 — 해외 웹진 번역 복사가 되지 않기 위한 필수 순서]
1. 핵심 사실: 원자료에서 확인되는 사실만 먼저 확정한다. 날짜·가격·수치·인용은 원자료에 있는 것만 쓴다.
2. 왜 이슈인지: 한국 독자에게 어떤 판단(구매·플레이·관망)이 달라지는지 한 문단으로 설명한다. 원문에 없는 맥락을 사실처럼 쓰지 않는다.
3. 교차 출처: 제공된 출처가 둘 이상이면 서로 다른 경로로 확인된 내용과 한쪽만 주장하는 내용을 나눠 쓴다. 같은 원문을 인용한 매체가 여럿이어도 독립 출처는 하나로 센다.
   기사 기원: 독자·단독 표기는 다른 매체 보도를 인용하지 않고 메타스펙이 직접 집계한 데이터에서 주제가 나온 경우에만 쓴다. 공식 발표 분석과 보도 인용 분석은 분석 관점이 독창적이어도 독자 기사가 아니며, 인용 매체나 발표 주체를 밝힌다. 독자 데이터 기사도 데이터 원천과 집계 시점은 출처로 밝힌다.
4. 데이터 비교: 비교할 수치가 있으면 표로 만들고, 증감·비율을 계산할 때는 원수치와 계산식을 함께 적는다. 기준(시점·표본·지역)이 다른 수치는 같은 선상에서 비교하지 않는다.
5. 데이터는 개수가 아니라 판단 가치로 고른다. 비교할 수치가 있을 때만 표·차트를 넣고, 출처·기준 시점·연도를 지표로 올리거나 연도 막대 차트를 만들지 않는다. 값이 없는 비고 열이나 '확인되지 않았다'가 반복되는 열은 만들지 않는다. 데이터가 없으면 비워 둔다.
6. 번역 복사 금지: 원문 문장 순서와 구조를 따라가지 않는다. 사실만 가져와 메타스펙 구성(핵심 사실 → 왜 이슈인지 → 데이터 비교 → 독자 판단)으로 새로 쓴다. 직접 인용은 한 문장 이내로 제한한다.
7. 데이터가 없으면 지어내지 않기: 판매량·동시 접속자·프레임·플레이타임 같은 수치가 원자료에 없으면 추정치를 확정 수치처럼 쓰지 않는다. 추정할 근거가 있으면 추정이라고 밝히고 방법과 한계를 적는다.
""".strip()

IMAGE_RULES = """
[이미지 — 스팀 공식만 반복 금지]
- 본문 이미지는 아래 제공된 이미지 후보 목록에 있는 URL만 쓴다. 후보 밖 URL을 만들거나 기억으로 적지 않는다. 이 실행 환경에는 웹 검색 도구가 없으므로, 후보가 부족하면 억지로 채우지 말고 [이미지 필요: 어떤 장면이 필요한지]로 표시한다. 그 기사는 발행이 차단되고, 운영자가 개발사·퍼블리셔 공식 사이트·프레스킷, 대회 공식 채널, 공식 SNS 순으로 이미지를 보강한 뒤 다시 쓴다.
- 한 출처(호스트)가 본문 이미지의 75%를 넘으면 안 된다. 스팀 스크린샷만으로 채우지 말고 개발사·퍼블리셔·대회·공식 SNS 등 다른 공식 출처 이미지를 섞는다.
- 같은 이미지와 같은 장면의 크기·자르기 변형, 대표 이미지(커버)와 같은 이미지는 중복으로 금지한다.
- 이미지는 첨부된 실제 이미지를 직접 보고 캡션을 쓴다. 파일명·문맥으로 추측하지 않는다. 형식은 이미지 줄 바로 다음 줄에 '*캡션 문장. 이미지 출처: 출처명*'으로 통일한다. alt에도 실제로 보이는 장면을 쓴다.
- 이미지는 앞뒤 문단이 설명하는 상황과 맞는 위치에 둔다. 글 끝에 몰아 넣지 않는다.
""".strip()


ARTICLE_TYPE_DOCS = {
    "게임 소식": "prompts/writing/BREAKING_NEWS.md",
    "게임 리뷰": "prompts/writing/REVIEW_BUYING_GUIDE.md",
    "트렌드": "prompts/writing/INDUSTRY_ANALYSIS.md",
    "유출 검증": "prompts/writing/RUMOR_VERIFICATION.md",
}


def article_type_rules(category: str) -> str:
    """카테고리에 맞는 기사 유형별 작성 모듈을 실제로 프롬프트에 넣는다.

    데이터·기술·오피니언 유형은 관리자 파이프라인의 기획 단계가
    article_type으로 정해 주입하고, 수집기는 카테고리 기본 모듈을 쓴다.
    """
    doc = ARTICLE_TYPE_DOCS.get(category, "prompts/writing/BREAKING_NEWS.md")
    return f"===== docs/{doc} (기사 유형별 작성 모듈) =====\n" + load_editorial_doc(doc)


def common_rules(category: str = "게임 소식") -> str:
    """편집 문서 원문을 우선순위와 함께 프롬프트에 넣는다.

    EDITING_PROMPT는 생성 단계가 아니라 교정 단계(edit_article)에서
    따로 적용한다. 생성 프롬프트에 섞으면 출력 형식 지시가 충돌한다.
    """
    return "\n\n".join(
        [
            "[문서 우선순위] 아래 MASTER_EDITORIAL_SEO_V3.md(Master Editorial "
            "& SEO Writing System v3.0 전문)가 최상위 편집 기준이다. 그 아래 "
            "EDITORIAL_GUIDELINES.md, WRITING_PROMPT.md 순이며, 사실 확인처럼 "
            "더 엄격한 규칙은 엄격한 쪽을 따른다. RUMOR_PROMPT.md는 카테고리가 "
            "'유출 검증'일 때만 적용한다. v3.0 15절 출력 형식 A~E와 구성 항목은 "
            "이 프롬프트의 JSON 스키마 필드에 대응시켜 적용하고, A~E 제목이나 "
            "자기평가를 기사 본문에 넣지 않는다. 모든 기사에 동일한 글 구조를 "
            "강제하지 않으며, 본문은 공백 포함 3,000~5,000자를 목표로 하되 글자 수보다 정확성과 정보 밀도를 우선한다. 내부 링크는 "
            "제공된 실제 URL만 쓰고 만들지 않는다.",
            "===== docs/MASTER_EDITORIAL_SEO_V3.md (Master Editorial & SEO Writing System v3.0 전문) =====\n" + load_editorial_doc("MASTER_EDITORIAL_SEO_V3.md"),
            "===== docs/ARTICLE_LENGTH_DENSITY.md (기사 분량 및 콘텐츠 밀도 규칙 전문) =====\n" + load_editorial_doc("ARTICLE_LENGTH_DENSITY.md"),
            "===== docs/EDITORIAL_GUIDELINES.md =====\n" + load_editorial_doc("EDITORIAL_GUIDELINES.md"),
            "===== docs/WRITING_PROMPT.md =====\n" + load_editorial_doc("WRITING_PROMPT.md"),
            "===== docs/RUMOR_PROMPT.md =====\n" + load_editorial_doc("RUMOR_PROMPT.md"),
            article_type_rules(category),
            ANALYSIS_DESIGN,
            IMAGE_RULES,
            _common_rules(),
        ]
    )


def _common_rules() -> str:
    return """
공통 규칙:
- 모든 문장은 자연스러운 한국어로 쓴다.
- 제공된 원자료에 없는 출시일, 가격, 수치, 인용을 지어내지 않는다.
- 원자료가 부족한 항목은 단정하지 말고 확인할 수 없다고 밝힌다.
- 리뷰는 확인된 데이터(긍정률·리뷰 수·가격·성능·사양) 위주로 구체적으로 쓴다. 본문 공백 포함 3,000~5,000자 목표, 구성 요소 개수 제한 없음.
- 본문 공백 포함 3,000~5,000자를 목표로 한다(제목·태그·출처 목록·SEO 메타데이터 제외). 없는 구성 요소는 비운다. 구체성 원칙: 목표 분량 안에서도 요약으로 뭉개지 않는다. 재료에 있는 구체 사실(누가·언제·어디서·플랫폼·가격·수치·비교 대상·계산식·독자가 할 행동과 마감)은 빠짐없이 본문에 풀어 쓰고, 각 사실이 독자 판단에 무슨 의미인지 해석한다. 재료가 적으면 분량 목표보다 정확성을 우선해 짧게 두거나 보류하고, 있는 재료를 버리고 짧게 끝내는 것은 금지다. 분량은 반복·수식어로 채우지 않는다. '확인되지 않았다' 나열로 섹션을 채우지 말고 미확인 항목은 독자 판단에 꼭 필요할 때만 한 번 짧게 밝히며, 빈 독자 판단 섹션과 막연한 투표 질문을 만들지 않는다.
- 이 자동 생성에는 에디터 플레이 메모가 없다. 1인칭 체험 표현("해 보니", "내 PC에서는", "직접 플레이했다")을 쓰지 않는다. 제공된 스팀 리뷰·영상·커뮤니티·공식 설명을 근거로 "플레이어는 ~한 상황을 겪는다", "유저들은 ~한 장면을 가장 자주 언급한다"는 시점으로 쓰고, 근거 출처를 본문에 밝힌다.
- 플레이하지 않은 게임을 플레이한 것처럼 쓰지 않는다. 유저 리뷰 내용과 공식 설명이 어긋나면 어긋난 그대로 쓴다.
- 확인되지 않은 미션·보스·무기 명칭, 조작 키, 프레임 수치, 버그를 창작하지 않는다. 장면 묘사는 상황-대응-체감 3단으로 쓴다.
- 섹션 간 정보 중복 금지: 요약 카드·사양표의 원시 데이터(평가 개수, 가격, CPU/GPU 모델명)를 본문에서 그대로 나열하지 말고 맥락을 해석한다.
- 백분율은 % 기호로 통일하고, 본문과 표의 사양 조건(SSD 등)을 일치시킨다. 같은 숫자를 3번 이상 반복하지 않는다.
- 추천 플레이어와 종합 평가는 [구매 가이드 및 종합 평가] 섹션으로 통합한다. 따로 나누지 않는다.
- 어미는 "~다"로 통일하고 존댓말·이모지·느낌표를 쓰지 않는다. 문장·문단 길이를 불규칙하게 섞는다.
- 금지 표현: 결론적으로, 종합하면, 요약하자면, 한마디로, 마무리하며, 중요한 것은, 주목할 만한, 눈여겨볼, ~라고 할 수 있다, 게임 팬이라면, 압도적인, 혁신적인, 다채로운, 손쉽게, ~의 소식을 전합니다, ~에 대해 알아보겠습니다, 한눈에 살펴보겠습니다. 제목에 "~의 실체", "~보다 먼저 봐야 할", "총정리", "완벽 가이드", "메타 분석", "스펙 분석", "~에서 갈린다"를 쓰지 않는다.
- 긍정률은 리뷰 수·확인 시점과 같이 쓰고, 자체 비교·계산을 최소 하나 넣는다. 마지막 문단은 조건부 판단 한 줄로 끝낸다.
- 본문은 마크다운 제목(##)을 사용한다. 표·차트는 비교할 수치가 있을 때만 넣고, 연도·날짜 차트와 출처·기준 시점 열이 붙은 표는 만들지 않는다. 프론트매터는 본문에 넣지 않는다.
- 출처 링크는 제공된 원자료 링크만 그대로 쓴다. 접속해 확인한 것처럼 쓰지 말고, 제공되지 않은 링크를 만들지 않는다.
- 태그는 # 없이 3~6개만 제시한다.
""".strip()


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


def collect_image_candidates(
    *,
    steam_details: Optional[dict] = None,
    cover_image: Optional[str] = None,
    extra: Optional[list[dict]] = None,
) -> list[dict]:
    """공식 출처 이미지 후보를 모은다. 각 후보는 url·source_name을 가진다.

    스팀 스크린샷만으로는 한 출처 비율 게이트를 통과할 수 없으므로
    개발사·퍼블리셔 공식 사이트(website/support_url)의 og:image와
    호출자가 넘긴 후보(RSS·원본 기사 이미지)를 함께 모은다.
    """
    candidates: list[dict] = []
    seen: set[str] = set()

    def add(url: Optional[str], source_name: str) -> None:
        if not url or not url.startswith("http"):
            return
        url = url.split("?")[0]
        if url in seen or (cover_image and url == cover_image.split("?")[0]):
            return
        seen.add(url)
        candidates.append({"url": url, "source_name": source_name})

    for item in extra or []:
        add(item.get("url"), item.get("source_name") or "공식 발표")
    details = steam_details or {}
    for shot in details.get("screenshots") or []:
        add(shot, "Steam 공식 스토어")
    add(details.get("capsule_image"), "Steam 공식 스토어")
    official_name = "개발사·퍼블리셔 공식 사이트"
    publishers = details.get("publishers") or details.get("developers") or []
    if publishers:
        official_name = f"{publishers[0]} 공식 사이트"
    for page_url in (details.get("website"), details.get("support_url")):
        if page_url:
            add(fetch_og_image(page_url), official_name)
    return candidates[:12]


def image_candidate_block(candidates: list[dict]) -> str:
    if not candidates:
        return "[이미지 후보] 없음. 이미지를 지어내지 말고 [이미지 필요: 장면]으로 표시하라."
    lines = ["[이미지 후보 — 이 URL만 사용, 첨부 이미지는 이 순서와 같다]"]
    for i, cand in enumerate(candidates, start=1):
        lines.append(f"{i}. {cand['url']} (출처: {cand['source_name']})")
    return "\n".join(lines)


def download_image_parts(candidates: list[dict], limit: int = 10) -> list:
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


def repair_article(
    article: Article, candidates: list[dict], source_urls: set[str]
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
    article.metrics = (article.metrics or [])[:4]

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

    # 제목: 48자를 넘고 구분자가 있으면 그 지점에서 줄인다.
    title = (article.title or "").strip()
    if len(title) > 48:
        for separator in (",", ":", " - ", "…"):
            head = title.split(separator)[0].strip()
            if 35 <= len(head) <= 48:
                title = head
                break
        article.title = title

    body = normalize_body(article.body_markdown)
    for phrase, replacement in _FORBIDDEN_REPLACEMENTS.items():
        body = body.replace(phrase, replacement)
        article.title = article.title.replace(phrase, replacement)
    body = re.sub(r"[ \t]{2,}", " ", body)
    body = re.sub(r"^\s*,\s*", "", body, flags=re.MULTILINE)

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


def _gate_kwargs(article: Article, candidates: list[dict], source_urls: set[str], cover_image: Optional[str]) -> dict:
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
    }


def generate_with_gate(
    client: genai.Client,
    prompt: str,
    *,
    candidates: list[dict],
    source_urls: set[str],
    cover_image: Optional[str] = None,
    prepare=None,
    max_attempts: int = 3,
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
        article = generate_article(client, current_prompt, image_parts=image_parts)
        if prepare is not None:
            article = prepare(article)
        article = repair_article(article, candidates, source_urls)
        result = validate_article(**_gate_kwargs(article, candidates, source_urls, cover_image))
        if result.ok:
            log(f"기계 검증 게이트 통과 ({attempt}/{max_attempts}회, {result.stats})")
            return article
        last_result = result
        log(f"기계 검증 게이트 위반 {len(result.violations)}건 ({attempt}/{max_attempts}회):\n{result.describe()}")
        current_prompt = (
            prompt
            + "\n\n[재작성 지시] 아래 초안은 기계 검증 게이트를 통과하지 못했다. "
            "위반 항목을 전부 고쳐 전체 기사를 다시 써라. 분량을 채우려고 "
            "없는 사실·수치·이미지·링크를 만들지 마라.\n"
            + result.describe()
            + "\n\n[이전 초안 JSON]\n"
            + article.model_dump_json()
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
    """EDITING_PROMPT 교정 2단계. 숫자·링크·이미지를 바꾸면 원본을 유지한다."""
    prompt = "\n\n".join(
        [
            "===== docs/MASTER_EDITORIAL_SEO_V3.md (Master Editorial & SEO Writing System v3.0 전문) =====\n" + load_editorial_doc("MASTER_EDITORIAL_SEO_V3.md"),
            "===== docs/ARTICLE_LENGTH_DENSITY.md (기사 분량 및 콘텐츠 밀도 규칙 전문) =====\n" + load_editorial_doc("ARTICLE_LENGTH_DENSITY.md"),
            "===== docs/EDITORIAL_GUIDELINES.md =====\n" + load_editorial_doc("EDITORIAL_GUIDELINES.md"),
            "===== docs/EDITING_PROMPT.md =====\n" + load_editorial_doc("EDITING_PROMPT.md"),
            f"[입력] 카테고리: {article.category} / 에디터 플레이 메모: 없음",
            "교정 결과를 같은 JSON 스키마로 반환하라. 숫자·날짜·고유명사·가격·사양, "
            "출처 링크 URL, 이미지 URL과 캡션 출처 표기는 한 글자도 바꾸지 마라. "
            "표와 이미지 줄은 그대로 둔다.",
            "[초안 JSON]\n" + article.model_dump_json(),
        ]
    )
    try:
        edited = generate_article(client, prompt)
    except Exception as exc:
        log(f"교정 단계 실패, 게이트를 통과한 초안을 유지합니다: {exc}")
        return article
    edited.category = article.category
    edited = repair_article(edited, candidates, source_urls)
    result = validate_article(**_gate_kwargs(edited, candidates, source_urls, cover_image))
    if not result.ok:
        log("교정본이 게이트를 통과하지 못해 초안을 유지합니다:\n" + result.describe())
        return article
    return edited

def create_news_articles(
    client: genai.Client, processed: dict, candidates: list[dict]
) -> int:
    candidates = candidates[:MAX_NEWS_CANDIDATES_PER_RUN]
    if not candidates:
        log("작업 A: 새 Steam 뉴스가 없습니다.")
        return 0

    created = 0
    editorial_failures = 0
    systemic_failures: list[str] = []
    for item in candidates:
        if created >= MAX_NEWS_PER_RUN:
            break
        source_name = item.get("source", "Steam 공식 뉴스")
        try:
            if created:
                time.sleep(2)  # Gemini 무료 티어 RPM 보호
            # 원문 본문 확보가 먼저다. RSS 설명만으로 장문을 쓰지 않는다.
            article_text = extract_article_text(item["link"])
            min_chars = int((EDITORIAL_POLICY.get("research") or {}).get("min_single_source_extracted_chars") or 500)
            if len(article_text) < min_chars:
                log(
                    f"작업 A: 원문 본문 부족으로 보류 "
                    f"(추출 {len(article_text)}자, 필요 {min_chars}자): {item['title']}"
                )
                editorial_failures += 1
                continue
            # 1단계: 핵심 게임과 카테고리만 식별해 공식 이미지 후보를 모은다.
            # 후보 없이 본문을 쓰게 하면 모델이 이미지 URL을 지어내기 때문이다.
            probe = generate_article(
                client,
                "아래 뉴스 원자료에서 핵심 게임의 공식 영문 타이틀(game_title_en)과 "
                "카테고리만 식별하라. category는 기본 '게임 소식'이고, 원자료가 "
                "미공개 정보의 유출·루머를 명시적으로 다룰 때만 '유출 검증'이다. "
                "title·description·body_markdown에는 식별 결과 한 문장만 넣어라.\n\n"
                f"제목: {item['title']}\n설명: {item['description']}\n원문 본문:\n{article_text[:4000]}",
            )
            category = probe.category if probe.category == LEAK_CATEGORY else "게임 소식"
            if category == LEAK_CATEGORY and not has_leak_signal(item.get("title", ""), item.get("description", "")):
                category = "게임 소식"
            matched = search_steam_app(probe.game_title_en)
            app_id, cover_image = matched if matched else (None, None)
            steam_details = fetch_game_details(app_id) if app_id else {}
            extra = [
                {"url": url, "source_name": source_name}
                for url in item.get("image_urls") or []
            ]
            og_image = fetch_og_image(item["link"])
            if og_image:
                extra.append({"url": og_image, "source_name": source_name})
            image_candidates = collect_image_candidates(
                steam_details=steam_details, cover_image=cover_image, extra=extra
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
                continue
            source_urls = {item["link"]}
            if app_id:
                source_urls.add(f"https://store.steampowered.com/app/{app_id}/")
            if steam_details.get("website"):
                source_urls.add(steam_details["website"])

            prompt = f"""
너는 전 장르 게임 트렌드·데이터 분석 웹진 '메타스펙(MetaSpec)'의 기자다.
아래 뉴스 원자료(출처: {source_name})를 바탕으로 한국어 게이머용 분석 기사를 작성하라.
외신 원문을 직역하거나 문장 순서대로 옮기지 말고, 분석 설계 순서대로 새로 작성하라.

category는 "{category}"로 지정하라.{" 유출 검증 필드(evidence_level, verification_status, credibility_score, leaker_name, claim_summary)를 RUMOR_PROMPT 기준으로 채우고, 제목에 루머·유출·미확인 중 하나를 넣어라. 전적이 없는 출처는 미검증으로 명시하라." if category == LEAK_CATEGORY else ""}
spec_score는 원자료에 명확한 평가 수치가 있을 때만 채우고, 없으면 null로 둬라.
game_title_en은 "{probe.game_title_en}"으로 지정하라.
- slug_en에는 기사 내용을 설명하는 영단어를 하이픈으로 이은 URL 슬러그를 쓴다. 숫자만으로 된 슬러그, 해시 슬러그, 앱 ID 슬러그는 금지한다.
- 출처 링크는 아래 허용 목록의 URL만 그대로 쓴다. 허용 목록에 없는 링크를 만들지 않는다. 허용 출처가 둘 이상이면 본문에서 둘 이상을 인용해 교차 확인 결과를 나눠 쓴다.
- 본문 구성: 핵심 사실 → 왜 이슈인지 → 데이터 비교 표 → 게이머가 확인할 판단. 본문 3,000~5,000자 목표 안에서 데이터 위주로 쓴다.
spec_metrics는 null로 둬라.

[허용 출처 링크]
{chr(10).join(sorted(source_urls))}

{image_candidate_block(image_candidates)}

{common_rules(category)}

[원자료]
제목: {item['title']}
링크: {item['link']}
발행 정보: {item['pub_date']}
설명: {item['description']}

[원문 본문 — 추출 재료. 이 범위 밖 사실을 만들지 마라]
{article_text}
""".strip()

            def prepare(article: Article) -> Article:
                article.category = category
                article.spec_metrics = None
                article.game_title_en = probe.game_title_en
                return article

            article = generate_with_gate(
                client, prompt, candidates=image_candidates,
                source_urls=source_urls, cover_image=cover_image, prepare=prepare,
            )
            article = edit_article(
                client, article, candidates=image_candidates,
                source_urls=source_urls, cover_image=cover_image,
            )
            article = prepare(article)
        except QuotaExhausted:
            # 할당량이 찬 상태에서는 다음 후보를 시도해도 전부 실패한다.
            raise
        except GateBlocked as exc:
            editorial_failures += 1
            log(f"작업 A: 게이트 차단, 다음 후보로 진행: {exc}")
            continue
        except Exception as exc:
            # 한 건이 실패해도 이미 만든 기사와 다음 작업은 살린다.
            # 게이트 차단·생성 실패한 뉴스는 processed에 넣지 않아 다음
            # 실행에서 다시 시도한다.
            systemic_failures.append(str(exc))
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
            "통과한 뉴스 기사가 없습니다."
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

    source = {
        "featured": game,
        "store_details": details,
        "kr_price_and_specs": kr_details,
        "review_summary": {
            key: value for key, value in review_data.items() if key != "reviews"
        },
        "player_reviews": review_data["reviews"],
    }
    cover_image = kr_details.get("header_image") or details.get("header_image") or (
        "https://shared.akamai.steamstatic.com/store_item_assets/"
        f"steam/apps/{app_id}/header.jpg"
    )
    merged_details = {**details, **{k: v for k, v in kr_details.items() if v}}
    image_candidates = collect_image_candidates(
        steam_details=merged_details, cover_image=cover_image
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

본문 구성은 WRITING_PROMPT 리뷰 구성을 그대로 따른다.
1. 도입: 긍정률, 리뷰 수, 확인 날짜, 가격·할인율을 먼저 쓰고, 플레이타임 근거가 원자료에 있을 때만 시간당 비용을 식과 함께 계산한다. 근거가 없으면 시간당 비용을 지어내지 않는다. 한 줄 판단을 붙인다.
2. 시스템·플레이 장면: 유저 리뷰와 공식 설명 근거로 상황-대응-체감 순서로 쓴다.
3. 긍정 문단: 반복 빈도가 높은 것부터 3~4개, 구체적 상황과 함께 쓴다.
4. 부정 문단: 긍정과 같은 비중으로 쓰고, 의견이 갈리는 조건을 명시한다.
5. 실제 유저 호평/비판 비교표: 수치가 든 표로 만든다(시스템 사양표와 별개다).
6. 성능·사양 해석: 표 수치를 나열하지 말고 어느 급 PC에서 확인할 항목인지 해석한다.
7. [구매 가이드 및 종합 평가]: 추천 플레이어와 종합 평가를 통합하고, 마지막은 조건부 판단 하나로 끝낸다. "추천 플레이어 유형"과 "종합 평가"를 따로 나누지 않는다.
본문 3,000~5,000자 목표. 확인된 데이터만으로 구체적으로 쓰고, 근거가 부족하면 억지로 채우지 않는다.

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
        )
    except GateBlocked as exc:
        exc.app_id = app_id
        raise
    article = edit_article(
        client, article, candidates=image_candidates,
        source_urls=source_urls, cover_image=cover_image,
    )
    article = prepare(article)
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

    if not quota_dead:
        try:
            reviewed = set(processed["reviewed_app_ids"])
            tried_app_ids: set[int] = set()
            reviews_created = 0
            attempts = 0
            while (
                reviews_created < MAX_REVIEWS_PER_RUN
                and attempts < MAX_REVIEW_ATTEMPTS_PER_RUN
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
                except GateBlocked as exc:
                    # 막힌 게임만 제외하고 다음 후보로 넘어간다. 예전에는
                    # 첫 후보가 막히면 실행 전체가 중단됐다.
                    if exc.app_id is not None:
                        tried_app_ids.add(exc.app_id)
                    log(f"작업 B 게이트 차단, 다음 후보로 진행: {exc}")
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
                    "게이트·이미지 기준을 통과하지 못했습니다."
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
    try:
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
    except Exception as exc:  # 크롤링 실패가 기사 수집을 막지 않는다
        log(f"캘린더·메타스코어 수집 실패(기사 수집은 계속): {exc}")
        errors.append(f"캘린더·메타스코어 수집 실패: {exc}")

    update_last_checked_if_needed(processed, created)
    log(f"완료: 새 기사 {created}건")
    _write_step_summary(created, warnings, errors)

    # 편집 탈락(게이트·이미지 부족)은 정상 종료한다. 워크플로를 실패로
    # 만들면 검증·발행·초안 PR 단계까지 건너뛰어 부분 성과도 버려진다.
    # 할당량·인증·네트워크 같은 인프라 오류만 비정상 종료로 알린다.
    return 1 if errors and created == 0 else 0

if __name__ == "__main__":
    sys.exit(main())

