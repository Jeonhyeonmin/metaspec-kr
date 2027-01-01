"""기사 이미지 후보 필터, VLM 태그 품질 게이트, 섹션 배정.

Functions 쪽 _image-pipeline.js와 같은 규칙을 Python 자동 발행
경로(scripts/fetch_and_parse.py)에도 적용한다. 순수 표준 라이브러리만
써서 단위 테스트가 외부 의존성 없이 돈다.
"""

from __future__ import annotations

import re
import urllib.parse

SCENE_TYPES = (
    "key_art", "combat", "ui_system", "cutscene",
    "environment", "character", "irrelevant",
)
OFFICIAL_IMAGE_HOSTS = (
    "steamstatic.com", "steampowered.com", "playstation.com", "xbox.com",
    "nintendo.com", "epicgames.com", "ea.com", "ubisoft.com",
    "square-enix.com", "bandainamcoent.com", "capcom.com", "sega.com",
    "bethesda.net", "riotgames.com", "blizzard.com", "activision.com",
    "take2games.com", "rockstargames.com", "cdprojektred.com",
    "krafton.com", "nexon.com", "netmarble.com", "ncsoft.com",
    "smilegate.com", "pearlabyss.com", "shiftup.co.kr", "hoyoverse.com",
    "mihoyo.com",
)
BLOCKED_TOKENS = {"icon", "avatar", "badge", "ad", "ads", "logo", "sprite", "favicon"}
DECODABLE_FORMATS = {"jpg", "jpeg", "png", "gif"}
SCENE_KEYWORDS = {
    "key_art": ("키아트", "대표", "표지", "아트워크", "일러스트"),
    "combat": ("전투", "싸움", "보스", "공격", "액션", "무기", "전장"),
    "ui_system": ("시스템", "UI", "메뉴", "인벤토리", "스킬", "성장", "설정", "화면 구성"),
    "cutscene": ("컷신", "연출", "장면", "스토리", "서사", "대사"),
    "environment": ("환경", "배경", "맵", "지역", "세계", "탐험", "풍경"),
    "character": ("캐릭터", "주인공", "인물", "등장", "외형"),
}


def host_of(url: str) -> str:
    try:
        return (urllib.parse.urlparse(url).hostname or "").lower().removeprefix("www.")
    except ValueError:
        return ""


def is_official_image_host(url: str) -> bool:
    host = host_of(url)
    return any(host == h or host.endswith("." + h) for h in OFFICIAL_IMAGE_HOSTS)


STEAM_NEWS_IMAGE_KINDS = ("steam_news", "steam_news_hero")


def is_steam_news_image_url(url: str) -> bool:
    """Steam 뉴스 공식 이미지 경로만 허용한다. 임의 HTML img는 아니다."""
    host = host_of(url)
    if not (host == "steamstatic.com" or host.endswith(".steamstatic.com")
            or host == "steampowered.com" or host.endswith(".steampowered.com")):
        return False
    path = urllib.parse.urlparse(url).path.lower()
    return bool(re.search(r"/(clan|steam/apps|store_item_assets|news)/", path)
                or re.search(r"\.(jpe?g|png|gif)$", path))


def upgrade_steam_image_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    path = re.sub(r"\.\d{3,4}x\d{3,4}(?=\.\w+$)", "", parsed.path)
    path = re.sub(r"_(small|medium|thumb\w*)(?=\.\w+$)", "", path, flags=re.I)
    path = path.replace("capsule_231x87", "capsule_616x353").replace("capsule_184x69", "capsule_616x353")
    return urllib.parse.urlunparse(parsed._replace(path=path, query=""))


def parse_steam_news_images(contents: str, app_id: int = 0) -> list[dict]:
    """Steam 뉴스 contents(BBCode·공식 본문 HTML)에서 공지 이미지만 뽑는다.

    첫 장이 공지 대표 이미지다. 다른 호스트 이미지는 버린다.
    """
    urls = re.findall(r"\[img\](https?://[^\[\]\s]+)\[/img\]", contents or "", re.I)
    urls += re.findall(r'<img\b[^>]*\bsrc=["\']([^"\']+)["\']', contents or "", re.I)
    out: list[dict] = []
    seen: set[str] = set()
    for raw in urls:
        url = upgrade_steam_image_url(raw.replace("&amp;", "&"))
        if not is_steam_news_image_url(url) or BLOCKED_TOKENS & set(url_path_tokens(url)):
            continue
        key = re.sub(r"\.\d+x\d+(?=\.\w+$)", "", url.lower())
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "url": url, "source_name": "Steam 공식 뉴스",
            "kind": "steam_news_hero" if not out else "steam_news",
            "appId": app_id, "noticeHero": not out,
        })
    return out


def image_format(url: str) -> str:
    match = re.search(r"\.([a-z0-9]+)$", urllib.parse.urlparse(url).path.lower())
    return match.group(1) if match else ""


def url_path_tokens(url: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", urllib.parse.urlparse(url).path.lower()) if t]


def candidate_width(cand: dict) -> int | None:
    if cand.get("width"):
        return int(cand["width"])
    match = re.search(r"[._/-](\d{3,4})x(\d{3,4})(?:[-_./]|$)", cand.get("url", ""))
    if match:
        return int(match.group(1))
    if cand.get("kind") == "steam_header":
        return 460
    if cand.get("kind") == "steam_screenshot":
        return 1920
    if cand.get("kind") == "steam_capsule":
        return 616
    return None


def filter_candidates(candidates: list[dict], min_width: int = 800) -> tuple[list[dict], list[dict]]:
    """공식 출처, 형식, 차단 토큰, 크기, 중복을 검사한다.

    banner는 키아트일 수 있어 버리지 않고 VLM 판정에 맡긴다.
    ad는 부분 문자열이 아니라 경로 토큰이 정확히 일치할 때만 막는다.
    """
    kept: list[dict] = []
    rejected: list[dict] = []
    seen: set[str] = set()
    for cand in candidates or []:
        url = str(cand.get("url") or "").split("?")[0]
        item = {**cand, "url": url}

        def reject(reason: str) -> None:
            rejected.append({"url": url, "reason": reason})

        if not url.startswith("http"):
            reject("invalid_url")
            continue
        if item.get("kind") in STEAM_NEWS_IMAGE_KINDS:
            official = is_steam_news_image_url(url)
        else:
            # kind 표기만으로 임의 호스트를 허용하지 않는다.
            official = is_official_image_host(url)
        if not official:
            reject("not_official_source")
            continue
        if BLOCKED_TOKENS & set(url_path_tokens(url)):
            reject("blocked_token")
            continue
        fmt = image_format(url)
        if fmt not in DECODABLE_FORMATS:
            reject(f"undecodable_format:{fmt or 'unknown'}")
            continue
        width = candidate_width(item)
        if item.get("kind") != "steam_header" and width and width < min_width:
            reject(f"too_small:{width}")
            continue
        key = re.sub(r"\.\d+x\d+(?=\.\w+$)", "", url.lower())
        if key in seen:
            reject("duplicate")
            continue
        seen.add(key)
        kept.append({**item, "format": fmt, "width": width})
    return kept, rejected


def select_vlm_candidates(candidates: list[dict], limit: int = 8) -> list[dict]:
    """후보가 많으면 앞부분만 보지 않고 순서 전체에 걸쳐 고르게 뽑는다."""
    if len(candidates) <= limit:
        return list(candidates)
    picks = []
    seen = set()
    for i in range(limit):
        index = round(i * (len(candidates) - 1) / (limit - 1))
        if index not in seen:
            seen.add(index)
            picks.append(candidates[index])
    return picks


def apply_quality_gate(tagged: list[dict]) -> tuple[list[dict], list[dict]]:
    """irrelevant, 워터마크, 품질 6 이하를 제외한다.

    전부 탈락하면 가장 나은 1장만 폴백으로 남겨 이미지 0장 발행을 막는다.
    """
    usable = [
        c for c in tagged
        if c.get("scene_type") != "irrelevant" and not c.get("watermark")
    ]
    passed = [c for c in usable if int(c.get("quality_score") or 0) > 6]
    rejected = [c for c in tagged if c not in passed]
    if passed:
        return passed, rejected
    if not usable:
        return [], rejected
    ranked = sorted(
        usable,
        key=lambda c: int(c.get("quality_score") or 0)
        + int((c.get("suitability") or {}).get("article") or 0),
        reverse=True,
    )
    fallback = {**ranked[0], "qualityFallback": True}
    return [fallback], [c for c in tagged if c.get("url") != fallback.get("url")]


def pick_hero(tagged: list[dict]) -> dict | None:
    """key_art이면서 대표 적합도가 높은 이미지만 대표로 승격한다."""
    ranked = []
    for cand in tagged:
        suitability = cand.get("suitability") or {}
        score = int(suitability.get("hero") or 0) * 3 + int(cand.get("quality_score") or 0)
        if cand.get("kind") == "steam_news_hero" or cand.get("noticeHero"):
            score += 60
        elif cand.get("kind") == "steam_news":
            score += 40
        if (cand.get("width") or 0) >= 1600:
            score += 10
        if cand.get("scene_type") == "key_art":
            score += 30
        if cand.get("text_overlay") == "high":
            score -= 10
        ranked.append((score, cand))
    if not ranked:
        return None
    score, best = max(ranked, key=lambda pair: pair[0])
    if best.get("kind") in STEAM_NEWS_IMAGE_KINDS:
        return best
    if best.get("scene_type") == "key_art" and int((best.get("suitability") or {}).get("hero") or 0) >= 7:
        return best
    return None


def _section_score(section_text: str, cand: dict) -> float:
    text = section_text.lower()
    score = 0.0
    caption = str(cand.get("caption_ko") or "")
    tokens = [t for t in re.findall(r"[가-힣a-z0-9]{2,}", caption.lower())]
    score += sum(2 for token in set(tokens) if token in text)
    for keyword in SCENE_KEYWORDS.get(cand.get("scene_type"), ()):
        if keyword.lower() in text:
            score += 3
    suitability = cand.get("suitability") or {}
    score += int(suitability.get("article") or cand.get("quality_score") or 0) / 5
    if cand.get("text_overlay") == "high":
        score -= 1
    return score


def parse_sections(body: str) -> list[dict]:
    parts = re.split(r"(?m)^(#{2,3}\s+.+)$", body)
    sections = []
    # parts[0]은 첫 H2 앞 도입부다. 도입부에는 이미지를 넣지 않는다.
    for index in range(1, len(parts) - 1, 2):
        heading = parts[index].strip()
        text = parts[index + 1]
        title = re.sub(r"^#{2,3}\s+", "", heading).strip()
        sections.append({"heading": title, "heading_line": heading, "text": text})
    return sections


def assign_images(
    body: str,
    candidates: list[dict],
    *,
    hero_url: str = "",
    max_images: int = 4,
) -> tuple[str, list[dict]]:
    """섹션마다 최대 1장, 장면 종류가 연속 중복되지 않게 전역 배정한다.

    기존 본문 이미지와 캡션 줄은 걷어내고 VLM 캡션과 출처로 다시 넣는다.
    한 호스트 이미지가 4장 이상이면 단일 출처 게이트에 걸리므로 3장으로 제한한다.
    """
    pool = [c for c in candidates if c.get("url") and c["url"] != hero_url]
    hosts = {host_of(c["url"]) for c in pool}
    if len(hosts) == 1:
        max_images = min(max_images, 3)

    lines = []
    for line in body.splitlines():
        if re.search(r"!\[[^\]]*\]\(https?://[^)\s]+\)", line):
            continue
        if re.match(r"^\*[^*]*이미지 출처:.*\*$", line.strip()):
            continue
        lines.append(line)
    clean_body = "\n".join(lines)

    sections = [
        s for s in parse_sections(clean_body)
        if s["heading"] not in ("출처", "원본 출처", "참고 자료")
    ]
    if not sections or not pool:
        return clean_body, []

    scores = [
        [_section_score(f"{s['heading']}\n{s['text']}", cand) for cand in pool]
        for s in sections
    ]
    best: dict = {"total": -1e9, "picks": []}

    def search(section_idx: int, used: set[int], picks: list[dict], total: float, prev_scene: str) -> None:
        if section_idx >= len(sections):
            if total > best["total"]:
                best["total"] = total
                best["picks"] = list(picks)
            return
        # 맞는 이미지가 없는 섹션은 비워 둔다.
        search(section_idx + 1, used, picks, total, prev_scene)
        if len(picks) >= max_images:
            return
        for i, cand in enumerate(pool):
            if i in used:
                continue
            raw = scores[section_idx][i]
            if raw < 3:
                continue
            penalty = 4 if prev_scene and cand.get("scene_type") == prev_scene else 0
            picks.append({
                "sectionIndex": section_idx,
                "heading": sections[section_idx]["heading"],
                "image": cand,
                "score": round(raw - penalty, 2),
            })
            search(section_idx + 1, used | {i}, picks, total + raw - penalty, cand.get("scene_type") or "")
            picks.pop()

    search(0, set(), [], 0.0, "")
    picks = best["picks"]
    if not picks:
        # 임계값을 넘는 섹션이 없어도 본문 이미지 1장은 확보한다.
        cand = max(pool, key=lambda c: int(c.get("quality_score") or 0))
        picks = [{
            "sectionIndex": 0,
            "heading": sections[0]["heading"],
            "image": cand,
            "score": 0,
            "fallback": True,
        }]

    by_heading = {pick["heading"]: pick for pick in picks}
    output: list[str] = []
    current_heading = None
    inserted: set[str] = set()
    paragraphs_in_section = 0
    for line in clean_body.splitlines():
        heading_match = re.match(r"^#{2,3}\s+(.+)$", line.strip())
        if heading_match:
            current_heading = heading_match.group(1).strip()
            paragraphs_in_section = 0
            output.append(line)
            continue
        output.append(line)
        if (
            current_heading in by_heading
            and current_heading not in inserted
            and line.strip()
            and not line.strip().startswith(("|", "-", "#", ">"))
        ):
            paragraphs_in_section += 1
            if paragraphs_in_section >= 1:
                pick = by_heading[current_heading]
                cand = pick["image"]
                caption = str(cand.get("caption_ko") or cand.get("alt_ko") or "게임 장면").strip()
                if not caption.endswith((".", "다")):
                    caption += "."
                alt = str(cand.get("alt_ko") or caption).strip()
                # 캡션 핵심어가 alt에 있어야 게이트의 캡션 일치 검사를 통과한다.
                if caption.rstrip(".") not in alt:
                    alt = caption.rstrip(".")
                source = cand.get("source_name") or cand.get("source") or "공식 출처"
                output.extend([
                    "",
                    f"![{alt}]({cand['url']})",
                    f"*{caption} 이미지 출처: {source}*",
                ])
                inserted.add(current_heading)

    result_picks = []
    for pick in picks:
        cand = pick["image"]
        result_picks.append({
            "heading": pick["heading"],
            "url": cand["url"],
            "scene_type": cand.get("scene_type"),
            "quality_score": cand.get("quality_score"),
            "caption_ko": cand.get("caption_ko"),
            "alt_ko": cand.get("alt_ko"),
            "source_name": cand.get("source_name") or cand.get("source"),
            "score": pick["score"],
            "inserted": pick["heading"] in inserted,
        })
    return "\n".join(output), result_picks
