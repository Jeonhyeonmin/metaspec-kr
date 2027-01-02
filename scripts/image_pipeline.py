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
# 공식 출처 허용 목록. 플랫폼 스토어(스팀, 에픽, 플레이스테이션,
# 엑스박스, 닌텐도, GOG), 퍼블리셔 공식 사이트, 공식 프레스킷
# 배포처만 넣는다. 해외 웹진과 임의 CDN은 넣지 않는다.
OFFICIAL_IMAGE_HOSTS = (
    "steamstatic.com", "steampowered.com", "playstation.com", "xbox.com",
    "nintendo.com", "nintendo.co.jp", "epicgames.com", "ea.com", "ubisoft.com",
    "square-enix.com", "square-enix-games.com", "bandainamcoent.com",
    "bandainamco.co.jp", "capcom.com", "capcom-games.com", "sega.com",
    "bethesda.net", "riotgames.com", "blizzard.com", "activision.com",
    "take2games.com", "rockstargames.com", "cdprojektred.com",
    "krafton.com", "nexon.com", "netmarble.com", "ncsoft.com",
    "smilegate.com", "pearlabyss.com", "shiftup.co.kr", "hoyoverse.com",
    "mihoyo.com", "gog.com", "gog-statics.com", "microsoft.com",
    "s-microsoft.com", "xboxlive.com", "gamespress.com", "2k.com",
    "warnerbrosgames.com", "focus-entmt.com", "paradoxinteractive.com",
    "koeitecmo.co.jp", "fromsoftware.jp", "atlus.com", "pokemon.com",
    "minecraft.net", "mojang.com", "sonyinteractiveentertainment.com",
    "playstation.net", "valvesoftware.com", "gearboxsoftware.com",
    "devolverdigital.com", "annapurnainteractive.com", "supergiantgames.com",
    "larian.com", "warhorse-studios.com", "hellogames.co.uk",
    "bungie.net", "unity.com", "unrealengine.com",
)
# 공용 CDN은 호스트만으로 허용하지 않고 공식 자산 경로일 때만 허용한다.
# 유튜브 공식 트레일러 썸네일, 앱스토어와 구글플레이 공식 스크린샷이 여기다.
OFFICIAL_CDN_PATHS = (
    ("ytimg.com", re.compile(r"^/vi/[A-Za-z0-9_-]{6,}/")),
    ("mzstatic.com", re.compile(r"^/image/thumb/")),
    ("googleusercontent.com", re.compile(r"^/play-lh/")),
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
    if any(host == h or host.endswith("." + h) for h in OFFICIAL_IMAGE_HOSTS):
        return True
    path = urllib.parse.urlparse(url or "").path
    return any(
        (host == h or host.endswith("." + h)) and pattern.search(path)
        for h, pattern in OFFICIAL_CDN_PATHS
    )


def upgrade_official_image_url(url: str) -> str:
    """공식 스토어 썸네일 주소를 고해상도 원본 주소로 올린다."""
    parsed = urllib.parse.urlparse(url or "")
    host = (parsed.hostname or "").lower()
    path = parsed.path
    if host.endswith("nintendo.com"):
        path = re.sub(r"_image\d+w(?=\.(?:jpe?g|png)$)", "_image1600w", path)
    if host.endswith("ytimg.com"):
        path = re.sub(r"/(hqdefault|mqdefault|sddefault|default)\.jpg$", "/maxresdefault.jpg", path)
    return urllib.parse.urlunparse(parsed._replace(path=path, query=""))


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


def normalized_image_key(url: str) -> str:
    """같은 이미지의 크기 변형을 하나로 본다.

    대표 이미지가 ss_x.jpg이고 본문 후보가 ss_x.1920x1080.jpg이면
    문자열은 다르지만 화면에서는 같은 이미지가 두 번 뜬다. 쿼리와
    크기 접미사를 걷어낸 키로 중복을 판정한다.
    """
    parsed = urllib.parse.urlparse(str(url or ""))
    path = re.sub(r"\.\d+x\d+(?=\.\w+$)", "", parsed.path.lower())
    path = re.sub(r"_(small|medium|large|thumb\w*)(?=\.\w+$)", "", path)
    return parsed.netloc.lower() + path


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
    url = cand.get("url", "")
    match = re.search(r"[._/-](\d{3,4})x(\d{3,4})(?:[-_./]|$)", url)
    if match:
        return int(match.group(1))
    match = re.search(r"_image(\d{3,4})w\.", url)
    if match:
        return int(match.group(1))
    if "maxresdefault" in url:
        return 1280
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
        url = upgrade_official_image_url(str(cand.get("url") or ""))
        item = {**cand, "url": url}

        def reject(reason: str) -> None:
            rejected.append({"url": url, "reason": reason})

        if not url.startswith("http"):
            reject("invalid_url")
            continue
        if item.get("kind") in STEAM_NEWS_IMAGE_KINDS:
            official = is_steam_news_image_url(url)
        else:
            # kind 표기만으로 임의 호스트를 허용하지 않는다. 이미지
            # 자체가 공식 호스트이거나, 공식 페이지(공식 블로그,
            # 공식 스토어, 프레스킷)의 og:image와 본문 이미지처럼
            # 출처 페이지가 공식 허용 목록일 때만 허용한다.
            official = is_official_image_host(url) or is_official_image_host(
                str(item.get("page_url") or item.get("pageUrl") or "")
            )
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
    """출처별로 번갈아 뽑아 스팀과 공식 프레스킷이 섞이게 한다.

    한 출처 안에서는 순서 전체에 걸쳐 고르게 뽑는다.
    """
    if len(candidates) <= limit:
        return list(candidates)
    groups: dict[str, list[dict]] = {}
    for cand in candidates:
        key = str(cand.get("source_name") or cand.get("source") or cand.get("kind") or "")
        groups.setdefault(key, []).append(cand)
    if len(groups) == 1:
        picks = []
        seen = set()
        for i in range(limit):
            index = round(i * (len(candidates) - 1) / (limit - 1))
            if index not in seen:
                seen.add(index)
                picks.append(candidates[index])
        return picks
    # 출처마다 몫을 나눠 각 출처 안에서 고르게 뽑은 뒤 번갈아 섞는다.
    quotas = {key: 0 for key in groups}
    keys = list(groups)
    turn = 0
    while sum(quotas.values()) < limit:
        key = keys[turn % len(keys)]
        if quotas[key] < len(groups[key]):
            quotas[key] += 1
        turn += 1
        if turn > limit * len(keys) + len(candidates):
            break
    per_group: dict[str, list[dict]] = {}
    for key, group in groups.items():
        quota = quotas[key]
        if quota >= len(group):
            per_group[key] = list(group)
        elif quota == 1:
            per_group[key] = [group[0]]
        else:
            per_group[key] = [
                group[round(i * (len(group) - 1) / (quota - 1))] for i in range(quota)
            ]
    picks = []
    while len(picks) < limit and any(per_group.values()):
        for key in keys:
            if per_group[key] and len(picks) < limit:
                picks.append(per_group[key].pop(0))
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


def _image_block(cand: dict) -> str:
    caption = str(cand.get("caption_ko") or cand.get("alt_ko") or "공식 스토어 스크린샷").strip()
    if not caption.endswith((".", "다")):
        caption += "."
    alt = str(cand.get("alt_ko") or caption).strip()
    if caption.rstrip(".") not in alt:
        alt = caption.rstrip(".")
    source = cand.get("source_name") or cand.get("source") or "공식 출처"
    return f"![{alt}]({cand['url']})\n*{caption} 이미지 출처: {source}*"


def _pick_record(cand: dict, heading: str = "", score: float = 0) -> dict:
    return {
        "heading": heading,
        "url": cand["url"],
        "scene_type": cand.get("scene_type"),
        "quality_score": cand.get("quality_score"),
        "caption_ko": cand.get("caption_ko"),
        "alt_ko": cand.get("alt_ko"),
        "source_name": cand.get("source_name") or cand.get("source"),
        "score": score,
        "inserted": True,
    }


def assign_images(
    body: str,
    candidates: list[dict],
    *,
    hero_url: str = "",
    max_images: int = 4,
) -> tuple[str, list[dict]]:
    """통과 후보가 있으면 어떤 본문 구조에서도 본문 이미지를 넣는다.

    근본 규칙(2027-01-02): 소제목 유무, 섹션 점수 임계값, 표와
    리스트만 있는 섹션, 중복 소제목, 단신처럼 짧은 본문 중 어느
    것도 본문 이미지 0장의 이유가 될 수 없다. 섹션 배정은 품질
    최적화일 뿐이고, 배정이 비면 문단 사이 삽입으로 떨어진다.
    최종 출력에 이미지 마크다운이 실제로 있는지 마지막에 다시
    확인해, 없으면 출처 섹션 앞에 1장을 강제 삽입한다.
    """
    # 중복 URL과 대표 이미지, 무관 판정과 워터마크를 풀에서 뺀다.
    pool: list[dict] = []
    seen_urls: set[str] = set()
    hero_key = normalized_image_key(hero_url)
    for cand in candidates or []:
        url = str(cand.get("url") or "")
        key = normalized_image_key(url)
        if not url or key == hero_key or key in seen_urls:
            continue
        if cand.get("scene_type") == "irrelevant" or cand.get("watermark"):
            continue
        seen_urls.add(key)
        pool.append(cand)

    lines = []
    for line in str(body or "").splitlines():
        if re.search(r"!\[[^\]]*\]\(https?://[^)\s]+\)", line):
            continue
        if re.match(r"^\*[^*]*이미지 출처:.*\*$", line.strip()):
            continue
        lines.append(line)
    clean_body = "\n".join(lines).strip()
    if not pool:
        return clean_body, []
    max_images = max(1, int(max_images or 1))
    if len({host_of(c["url"]) for c in pool}) == 1:
        max_images = min(max_images, 3)

    ranked = sorted(
        pool,
        key=lambda c: int(c.get("quality_score") or 0)
        + int((c.get("suitability") or {}).get("article") or 0),
        reverse=True,
    )

    # 출처 섹션은 삽입 대상에서 분리해 보존한다.
    source_match = re.search(
        r"(?m)^#{1,6}\s*(?:출처|원본 출처|참고 자료)\s*$", clean_body
    )
    main_body = clean_body[: source_match.start()].rstrip() if source_match else clean_body
    source_body = clean_body[source_match.start():].strip() if source_match else ""

    # 섹션 단위 전역 배정. 삽입은 소제목 이름이 아니라 섹션
    # 순서로 하므로 같은 소제목이 반복돼도 어긋나지 않는다.
    parts = re.split(r"(?m)^(#{2,3}\s+.+)$", main_body)
    intro = parts[0].strip() if parts else ""
    chunks: list[dict] = []
    for index in range(1, len(parts) - 1, 2):
        heading_line = parts[index].strip()
        heading = re.sub(r"^#{2,3}\s+", "", heading_line).strip()
        chunks.append({"heading": heading, "heading_line": heading_line, "text": parts[index + 1].strip()})

    picks: list[dict] = []
    if chunks:
        scores = [
            [_section_score(f"{c['heading']}\n{c['text']}", cand) for cand in pool]
            for c in chunks
        ]
        best: dict = {"total": -1e9, "picks": []}

        def search(section_idx: int, used: set[int], chosen: list[dict], total: float, prev_scene: str) -> None:
            if section_idx >= len(chunks):
                if total > best["total"]:
                    best["total"] = total
                    best["picks"] = list(chosen)
                return
            search(section_idx + 1, used, chosen, total, prev_scene)
            if len(chosen) >= max_images:
                return
            for i, cand in enumerate(pool):
                if i in used or scores[section_idx][i] < 3:
                    continue
                penalty = 4 if prev_scene and cand.get("scene_type") == prev_scene else 0
                chosen.append({"sectionIndex": section_idx, "image": cand, "score": round(scores[section_idx][i] - penalty, 2)})
                search(section_idx + 1, used | {i}, chosen, total + scores[section_idx][i] - penalty, cand.get("scene_type") or "")
                chosen.pop()

        search(0, set(), [], 0.0, "")
        picks = best["picks"]
        if not picks:
            # 임계값을 넘는 섹션이 없어도 본문 이미지 1장은 확보한다.
            picks = [{"sectionIndex": 0, "image": ranked[0], "score": 0, "fallback": True}]

        by_section = {pick["sectionIndex"]: pick for pick in picks}
        out_blocks: list[str] = []
        if intro:
            out_blocks.append(intro)
        records: list[dict] = []
        for idx, chunk in enumerate(chunks):
            out_blocks.append(chunk["heading_line"])
            pick = by_section.get(idx)
            paragraphs = [para.strip() for para in chunk["text"].split("\n\n") if para.strip()]
            if not pick:
                out_blocks.extend(paragraphs)
                continue
            cand = pick["image"]
            if not paragraphs:
                # 빈 섹션, 표와 리스트만 있는 섹션도 소제목 바로
                # 아래에 넣어 삽입 자체가 사라지지 않게 한다.
                out_blocks.append(_image_block(cand))
            else:
                out_blocks.append(paragraphs[0])
                out_blocks.append(_image_block(cand))
                out_blocks.extend(paragraphs[1:])
            records.append(_pick_record(cand, chunk["heading"], pick["score"]))
        output = "\n\n".join(block for block in out_blocks if block.strip())
    else:
        # 소제목이 없는 본문, 단신, 문단이 적은 본문은 문단
        # 사이에 넣는다. 본문이 비어 있어도 이미지 블록을 남겨
        # 게이트가 분량 부족으로 따로 막게 한다.
        paragraphs = [para.strip() for para in main_body.split("\n\n") if para.strip()]
        picks_pool: list[dict] = []
        seen_scenes: set[str] = set()
        for cand in ranked:
            scene = cand.get("scene_type") or ""
            if scene in seen_scenes and len(ranked) > max_images:
                continue
            picks_pool.append(cand)
            seen_scenes.add(scene)
            if len(picks_pool) >= min(max_images, 3):
                break
        if not picks_pool:
            picks_pool = ranked[:1]
        if not paragraphs:
            output = "\n\n".join(_image_block(cand) for cand in picks_pool[:1])
            records = [_pick_record(picks_pool[0])]
        else:
            slots = sorted({
                min(len(paragraphs), max(1, round((i + 1) * len(paragraphs) / (len(picks_pool) + 1))))
                for i in range(len(picks_pool))
            })
            out_paras: list[str] = []
            records = []
            pick_idx = 0
            for idx, para in enumerate(paragraphs):
                out_paras.append(para)
                if pick_idx < len(picks_pool) and idx + 1 in slots:
                    cand = picks_pool[pick_idx]
                    pick_idx += 1
                    out_paras.append(_image_block(cand))
                    records.append(_pick_record(cand))
            output = "\n\n".join(out_paras)

    # 최종 보장: 기사 화면은 본문 첫 장을 대표 이미지로 올리고
    # 본문 쪽 복사본을 지우므로, 본문에 1장만 있으면 화면에서
    # 본문 이미지가 0장이 된다. 후보가 2장 이상이면 본문에
    # 최소 2장을 실제로 넣는다. picks 기록만 있고 실제 삽입이
    # 없는 상태로 반환하지 않는다.
    inserted_keys = {
        normalized_image_key(u)
        for u in re.findall(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", output)
    }
    target = min(2, len(ranked))
    for cand in ranked:
        if len(inserted_keys) >= target:
            break
        key = normalized_image_key(cand["url"])
        if key in inserted_keys:
            continue
        output = (output.rstrip() + "\n\n" + _image_block(cand)).strip()
        records.append(_pick_record(cand))
        inserted_keys.add(key)
    if source_body:
        output = output.rstrip() + "\n\n" + source_body
    return output, records
