"""작성 프롬프트(docs/WRITING_PROMPT.md, docs/RUMOR_PROMPT.md) 규칙 검증 게이트.

수집기는 발행 전에 이 모듈로 검증하고, 위반 시 재작성 재시도 후에도
실패하면 발행하지 않는다. validate_posts.py도 같은 규칙을 사용한다.
"""
import re

FORBIDDEN = ["가성비", "꿀잼", "갓겜", "존잼", "핵꿀잼", "레전드", "역대급", "미쳤다", "실화냐", "어그로", "클릭베이트"]
RULES = {
    "게임 리뷰": {"min_chars": 3000, "min_images": 7, "min_headings": 5},
    "게임 소식": {"min_chars": 500, "min_images": 4, "min_headings": 2},
    "트렌드": {"min_chars": 2000, "min_images": 4, "min_headings": 4},
    "유출 검증": {"min_chars": 1200, "min_images": 2, "min_headings": 3},
    "rumor": {"min_chars": 1200, "min_images": 2, "min_headings": 3},
    "루머 & 유출 검증": {"min_chars": 1200, "min_images": 2, "min_headings": 3},
    "rumor-radar": {"min_chars": 1200, "min_images": 2, "min_headings": 3},
}
REVIEW_SECTIONS = ["요약", "장점|호평", "단점|비판", "PC 성능|성능", "구매 가이드|추천", "결론|총평|종합 평가"]
RUMOR_FIELDS = ["evidence_level", "credibility_score", "verification_status", "leaker_name", "claim_summary"]
ESPORTS_WORDS = ["e스포츠", "메이저", "대회", "결승", "리그", "토너먼트", "PGL", "팀 로고"]


def split_frontmatter(text):
    m = re.match(r"^---\n(.*?)\n---\n?(.*)$", text, re.S)
    return (m.group(1), m.group(2)) if m else ("", text)


def field(fm, name):
    m = re.search(rf"^{name}:\s*\"?([^\"\n]+)\"?\s*$", fm, re.M)
    return m.group(1).strip() if m else ""


def body_chars(body):
    t = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", body)
    t = re.sub(r"^#{1,6}\s+.*$", "", t, flags=re.M)
    t = re.sub(r"\s+", "", t)
    return len(t)


def validate_markdown(text):
    fm, body = split_frontmatter(text)
    errors = []
    if not fm:
        return ["frontmatter 없음"]
    category = field(fm, "category")
    rule = RULES.get(category)
    if rule is None:
        errors.append(f"알 수 없는 category: {category!r}")
        rule = {"min_chars": 500, "min_images": 1, "min_headings": 1}
    chars = body_chars(body)
    if chars < rule["min_chars"]:
        errors.append(f"본문 {chars}자 < 최소 {rule['min_chars']}자 ({category})")
    images = re.findall(r"!\[([^\]]*)\]\(([^)]+)\)", body)
    if len(images) < rule["min_images"]:
        errors.append(f"본문 이미지 {len(images)}장 < 최소 {rule['min_images']}장 ({category})")
    if any(not alt.strip() for alt, _ in images):
        errors.append("alt 텍스트 없는 이미지 존재")
    headings = re.findall(r"^##\s+(.+)$", body, re.M)
    if len(headings) < rule["min_headings"]:
        errors.append(f"소제목 {len(headings)}개 < 최소 {rule['min_headings']}개")
    for word in FORBIDDEN:
        if word in body:
            errors.append(f"금지 표현 사용: {word}")
    desc = field(fm, "description")
    if not desc or len(desc) > 80:
        errors.append(f"description {len(desc)}자 (1~80자 필요)")
    tags = re.findall(r"\"([^\"]+)\"", field(fm, "tags"))
    if not 3 <= len(tags) <= 6:
        errors.append(f"tags {len(tags)}개 (3~6개 필요)")
    if category == "게임 리뷰":
        joined = " ".join(headings)
        for section in REVIEW_SECTIONS:
            if not re.search(section, joined):
                errors.append(f"리뷰 필수 섹션 누락: {section}")
    if category in ("유출 검증", "rumor", "루머 & 유출 검증", "rumor-radar"):
        for name in RUMOR_FIELDS:
            if not field(fm, name):
                errors.append(f"유출 검증 필수 필드 누락: {name}")
    title = field(fm, "title")
    if any(w in title or w in " ".join(tags) for w in ESPORTS_WORDS):
        urls = [u for _, u in images] + [field(fm, "coverImage")]
        if urls and all("steamstatic" in u or "steam" in u for u in urls if u):
            errors.append("e스포츠/대회 주제인데 스팀 상점 이미지만 사용 (대회·팀 로고 등 주제 이미지 필요)")
    if images and "출처" not in body and not field(fm, "imageCredit"):
        errors.append("이미지 출처 표기 없음")
    return errors


def ensure_valid(text):
    errors = validate_markdown(text)
    if errors:
        raise ValueError("프롬프트 규칙 위반으로 발행 차단: " + "; ".join(errors))
    return text


def validate_article(article):
    tags = ", ".join(f'"{t}"' for t in getattr(article, "tags", []) or [])
    fm = "\n".join([
        f'title: "{article.title}"',
        f'description: "{article.description}"',
        f'category: "{article.category}"',
        f"tags: [{tags}]",
        'imageCredit: "출처: 수집기"',
    ])
    errors = validate_markdown(f"---\n{fm}\n---\n{article.body_markdown}")
    # 이미지 장수는 수집기가 스팀 스크린샷으로 채우고, PC 성능 섹션은 자동 삽입된다.
    return [e for e in errors if "본문 이미지" not in e and "PC 성능" not in e]


def with_gate(generate_fn, client, prompt, attempts=3):
    last = []
    for attempt in range(attempts):
        article = generate_fn(client, prompt)
        last = validate_article(article)
        if not last:
            return article
        print(f"규칙 위반 {len(last)}건, 재작성 재시도 {attempt + 1}/{attempts}: {last}")
        prompt = prompt + "\n\n[재작성 지시] 이전 원고가 다음 규칙을 위반했다. 전부 고쳐 다시 써라: " + "; ".join(last)
    raise ValueError("재작성 재시도 후에도 규칙 위반으로 발행하지 않음: " + "; ".join(last))


def finalize_images(text, app_id, game_title):
    """본문 이미지가 최소 장수에 못 미치면 스팀 공식 스크린샷으로 채운다.

    e스포츠/대회 주제는 스팀 이미지만으로 채우지 않는다(로고 필요, 게이트 차단).
    """
    fm, body = split_frontmatter(text)
    category = field(fm, "category")
    needed = RULES.get(category, {}).get("min_images", 0)
    have = len(re.findall(r"!\[[^\]]*\]\([^)]+\)", body))
    if have >= needed or not app_id:
        return text
    title = field(fm, "title")
    if any(w in title for w in ESPORTS_WORDS):
        return text
    import json
    import urllib.request
    try:
        url = f"https://store.steampowered.com/api/appdetails?appids={app_id}&cc=kr&l=koreana&filters=screenshots"
        with urllib.request.urlopen(url, timeout=15) as resp:
            data = json.load(resp)[str(app_id)]["data"]
        shots = [s["path_full"] for s in data.get("screenshots", [])]
    except Exception:
        shots = []
    missing = shots[: needed - have]
    if not missing:
        return text
    blocks = [f"![{game_title} 스크린샷]({u})" for u in missing]
    parts = re.split(r"(?=^##\s)", body, flags=re.M)
    for i, block in enumerate(blocks):
        idx = min(i + 1, len(parts) - 1)
        parts[idx] = block + "\n\n" + parts[idx]
    body = "".join(parts)
    if "출처" not in body:
        body += "\n\n*이미지 출처: Steam 공식 스토어 스크린샷*\n"
    return f"---\n{fm}\n---\n{body}"
