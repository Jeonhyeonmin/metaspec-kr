"""메타스펙 기사 기계 검증 게이트 (post-rules-v2).

docs/EDITORIAL_GUIDELINES.md(최상위), WRITING_PROMPT.md, EDITING_PROMPT.md,
RUMOR_PROMPT.md 중 기계로 판정할 수 있는 항목만 강제한다. 판정할 수 없는
항목(분석의 독창성, 캡션이 실제 이미지와 맞는가, 번역 복사 여부 등)은
여기서 통과로 간주하지 않으며, 프롬프트 지시와 사람 검수 영역으로 남긴다.
그 구분은 각 검사 함수의 docstring과 docs/WRITING_PROMPT.md 말미
"기계 검증 게이트" 절에 적어 둔다.

이 모듈은 표준 라이브러리만 쓴다. fetch_and_parse.py(생성·재작성 루프)와
validate_posts.py(발행 전 검사)가 같은 규칙을 공유하고,
functions/api/admin/_post-rules.ts가 같은 상수를 TypeScript로 옮긴 것이다.
상수를 바꿀 때는 양쪽과 테스트를 함께 바꾼다.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from urllib.parse import urlparse

GATE_VERSION = "post-rules-v2"

# 관리자·수집기 공통 정책 단일 파일. 분량·품질·승인·자료 부족 보류
# 기준은 여기서만 바꾸고 양쪽 파이프라인이 같은 파일을 읽는다.
_POLICY_PATH = __file__.rsplit("/scripts/", 1)[0] + "/src/data/editorial-policy.json"
try:
    with open(_POLICY_PATH, encoding="utf-8") as _fh:
        EDITORIAL_POLICY = json.load(_fh)
except Exception:
    EDITORIAL_POLICY = {}
_POLICY_BODY = EDITORIAL_POLICY.get("body_chars") or {}
BODY_MIN = int(_POLICY_BODY.get("min") or 3000)
BODY_MAX = _POLICY_BODY.get("max")  # None이면 상한 없음 (2026-12-25 지시)

CATEGORIES = ("게임 소식", "게임 리뷰", "트렌드", "유출 검증")

# 본문(산문) 글자수 목표. docs/ARTICLE_LENGTH_DENSITY.md 기준.
# 제목·태그·출처 목록·SEO 메타데이터는 제외한다.
BODY_CHARS = {name: (BODY_MIN, BODY_MAX) for name in ("게임 리뷰", "게임 소식", "트렌드", "유출 검증")}
# 단신: 원문 150단어 미만 짧은 공지는 400~700자 (2026-12-30 체크리스트)
_BRIEF = (_POLICY_BODY.get("brief") or {})
BRIEF_BODY_CHARS = (int(_BRIEF.get("min") or 400), int(_BRIEF.get("max") or 700))
BRIEF_SOURCE_WORD_LIMIT = int(_BRIEF.get("source_word_limit") or 150)
TEMPLATE_CAPTION_RE = re.compile(r"(관련\s*(자료|보도)\s*사진|자료 사진|보도 사진|함께 공개된 자료|관련해 공개된 자료|맥락의 자료|공식 자료 사진)")
OPINION_QUESTION_RE = re.compile(r"(보는가|보나요|보십니까|보시는지|생각|판단|기대|참여하겠|참여할|구매하겠|구매할|결정하겠|살 만|가치가 있|도움이 되|긍정적|찬성|반대|선호|선택하겠|바꿀 수 있을까|바꿀 것으로|영향을 미칠 것으로|성공할 것으로|돌아올 것으로|필요하다고|적절하다고|적당하다고|만족|어땠을까|어땠을까요|어떨까|마음에 드|나은가|나을까|유리할까|유리할까요|바람직|괜찮|좋을까|좋겠|될 수 있을 것인가|대안이 될 수)")

# 이미지 장수는 강제하지 않는다(2026-12-19). 장수 채우기가 추천
# 썸네일·메뉴 아이콘·무관한 게임 사진을 본문에 넣었다. 대표 1장만 요구.
MIN_IMAGES = {"게임 리뷰": 1, "게임 소식": 1, "트렌드": 1, "유출 검증": 1}

# WRITING_PROMPT: 리뷰 소제목 5개 이상. 나머지 카테고리는 구조 확인용 최소치.
MIN_HEADINGS = {"게임 리뷰": 0, "게임 소식": 0, "트렌드": 0, "유출 검증": 0}

# 한 호스트가 본문 이미지의 75%를 넘으면 "한 출처만 반복"으로 차단한다.
# WRITING_PROMPT의 "가능하면 두 곳 이상을 섞는다 / 한 출처에 치우치지
# 않는다"를 기계 기준으로 옮긴 값이며 문서에 적힌 숫자는 아니다.
MAX_SINGLE_HOST_SHARE = 0.75

# 소제목만 있고 이미지·표로 채운 빈 섹션 차단 (TS 게이트와 동일).
MIN_SECTION_PROSE = {"게임 리뷰": 1, "게임 소식": 1, "트렌드": 1, "유출 검증": 1}
AVATAR_IMAGE_RE = re.compile(r"(avatar|author[-_ ]?(photo|image|portrait)|profile[-_ ]?(photo|image|picture)|기자\s*(사진|프로필)|작성자\s*(사진|프로필))", re.I)

# WRITING_PROMPT 6절 + EDITING_PROMPT 삭제·교체 목록 + GUIDELINES 8절.
# 부분 문자열로 검사하므로 "~라고 할 수 있다"는 "라고 할 수 있다"로 둔다.
FORBIDDEN_PHRASES = (
    "결론적으로",
    "종합하면",
    "요약하자면",
    "한마디로",
    "마무리하며",
    "중요한 것은",
    "주목할 만한",
    "눈여겨볼",
    "라고 할 수 있다",
    "의 시대",
    "새로운 지평",
    "게임 팬이라면",
    "하기 좋은 시점이다",
    "을 선사한다",
    "를 자아낸다",
    "가 돋보인다",
    "의 소식을 전합니다",
    "에 대해 알아보겠습니다",
    "한눈에 살펴보겠습니다",
    "압도적인",
    "혁신적인",
    "다채로운",
    "손쉽게",
    "몰입감을 높인다",
    "단단히",
    "다양한",  # GUIDELINES 8절 상투 표현. 오탐이 잦으면 운영자가 뺀다.
    # 2026-12-19 007 후속작 기사(id=26)에서 확인된 상투 수식 (TS 게이트와 동일).
    "전례 없는",
    "성공적으로 이끌",
    "본격적으로 예고",
    "한층 더 확장",
    "긴밀하게 협력",
    "완전히 안착",
    "강력한 동력",
)

# 제목 금지 틀 (WRITING_PROMPT 제목과 요약, EDITING_PROMPT 소제목과 제목).
FORBIDDEN_TITLE_PATTERNS = (
    "의 실체",
    "보다 먼저 봐야 할",
    "분석 기준",
    "총정리",
    "완벽 가이드",
    "메타 분석",
    "스펙 분석",
    "에서 갈린다",
)

# 플레이 메모가 없을 때 금지되는 1인칭 체험 표현
# (WRITING_PROMPT 3절, EDITING_PROMPT 절대 건드리지 않는 것).
FIRST_PERSON_PATTERNS = (
    r"직접\s*플레이",
    r"플레이해\s*보니",
    r"플레이해\s*봤",
    r"해\s*보니",
    r"해\s*봤다",
    r"내\s*PC에서는",
    r"제\s*PC에서는",
    r"내가\s*(직접\s*)?플레이",
    r"저는\s*(직접\s*)?플레이",
    r"필자가\s*(직접\s*)?플레이",
    r"플레이하면서\s*(느꼈|확인했|겪었)",
)

# 에디터 의견 표지 합계 3회 초과 금지 (WRITING_PROMPT 6절).
OPINION_MARKERS = ("라고 느꼈다", "라고 본다", "로 보인다")
MAX_OPINION_MARKERS = 3

# 남아 있으면 발행 불가인 자리표시자.
PLACEHOLDERS = (
    "[이미지 필요",
    "[이미지 확인 필요]",
    "[사용 조건 확인 필요]",
    "[내용 입력]",
    "TODO",
    "TBD",
    "작성 중",
    "lorem ipsum",
)

IMAGE_RE = re.compile(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)")
LINK_RE = re.compile(r"(?<!!)\[([^\]]*)\]\((https?://[^)\s]+)\)")
BARE_URL_RE = re.compile(r"https?://[^\s)\"'<>]+")
HEADING_RE = re.compile(r"^#{1,6}\s+.*$", re.MULTILINE)
TABLE_SEPARATOR_RE = re.compile(r"^\|?[\s:|-]+\|[\s:|-]*$", re.MULTILINE)


@dataclass
class Violation:
    code: str
    message: str
    severity: str = "revise"  # revise(재작성) | block(발행 중단)


# 단순화(2026-12-26): 발행을 막는 규칙은 필수만. 나머지는 경고.
# _post-rules.ts ESSENTIAL_GATE_CODES와 같은 목록을 유지한다.
ESSENTIAL_GATE_CODES = {
    "body_too_short", "body_too_long_brief", "unsupported_reward", "time_not_kst", "reader_question_fact", "caption_filler", "image_count", "image_off_topic", "image_non_scene",
    "image_caption_source", "image_alt", "image_invalid_url", "image_avatar",
    "image_banner", "image_duplicate", "image_cover_duplicate",
    "image_not_in_candidates", "source_not_in_candidates", "placeholder",
    "nullish_in_body", "first_person", "exclusive_claim_mismatch",
    "description_missing", "internal_label_in_body",
    "rumor_field", "rumor_title",
    "image_source_mismatch", "unsupported_data_claim", "subject_missing_in_body",
    "meta_sentence", "title_category_suffix",
    "image_subject_mismatch", "subject_not_in_source",
}


@dataclass
class GateResult:
    violations: list[Violation] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    stats: dict = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return not self.violations

    def describe(self) -> str:
        return "\n".join(f"- [{v.code}] {v.message}" for v in self.violations)


def _strip_frontmatter(text: str) -> str:
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) == 3:
            return parts[2]
    return text


def prose_text(body: str) -> str:
    """분량 계산용 산문만 남긴다.

    WRITING_PROMPT 리뷰 분량 규칙: 제목, 소제목, 스펙 카드, 사양표,
    가격 표, 이미지 캡션·출처, 태그, 에디터 메모는 본문에 포함하지 않는다.
    """
    text = re.sub(r"```[\s\S]*?```", "", _strip_frontmatter(body or ""))
    lines: list[str] = []
    in_sources = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):  # 소제목
            heading = line.lstrip("#").strip()
            in_sources = heading in ("출처", "원본 출처", "참고 자료")
            continue
        if in_sources:  # 출처 목록은 분량에서 제외
            continue
        if line.startswith("|"):  # 표
            continue
        if IMAGE_RE.search(line):  # 이미지 줄
            continue
        if "이미지 출처" in line or line.startswith(("출처:", "*출처", "이미지:")):
            continue  # 캡션·출처 줄
        if line.startswith("현재 한국 스토어 가격:"):  # 시스템 삽입 가격 줄
            continue
        if line.startswith((">", "---")):
            continue
        # 링크는 표시 문구만 남기고 URL 길이는 분량에서 뺀다.
        line = LINK_RE.sub(lambda m: m.group(1), line)
        line = BARE_URL_RE.sub("", line)
        line = re.sub(r"[*_`]", "", line)
        lines.append(line)
    return "\n".join(lines)


def prose_chars(body: str) -> int:
    """공백 포함 산문 글자수 (WRITING_PROMPT가 공백 포함 기준이다)."""
    return len(prose_text(body))


def _normalize_image_url(url: str) -> str:
    """같은 장면의 크기·쿼리 변형을 중복으로 잡기 위한 정규화."""
    parsed = urlparse(url)
    path = re.sub(r"-\d{3,4}-\d{1,3}(?=\.(?:jpe?g|png|webp|avif)$)", "", parsed.path, flags=re.I)
    path = re.sub(r"\.\d+x\d+(?=\.\w+$)", "", path)
    path = re.sub(r"_(small|medium|large|thumb\w*|capsule\w*|header\w*)(?=\.\w+$)", "", path)
    return f"{parsed.netloc.lower()}{path.lower()}"


def _host(url: str) -> str:
    return urlparse(url).netloc.lower()


def extract_images(body: str) -> list[tuple[str, str]]:
    return IMAGE_RE.findall(body or "")


def extract_links(body: str) -> list[str]:
    links = [url for _text, url in LINK_RE.findall(body or "")]
    # 캡션 출처 표기처럼 맨 URL로 적힌 출처도 링크로 센다.
    for url in BARE_URL_RE.findall(body or ""):
        if url not in links and not IMAGE_RE.search(f"![]({url})"):
            links.append(url.rstrip(".,"))
    image_urls = {url for _alt, url in extract_images(body)}
    return [url for url in links if url not in image_urls]


def has_data_table(body: str) -> bool:
    """숫자가 든 마크다운 표가 있는가 (표·지표 필수 규칙의 기계 판정).

    표의 내용이 실제로 비교·지표인지는 기계로 판정할 수 없다.
    여기서는 표 존재와 수치 포함 여부까지만 본다.
    """
    lines = (body or "").splitlines()
    for i, line in enumerate(lines):
        if TABLE_SEPARATOR_RE.match(line.strip()) and "-" in line:
            rows = []
            for follow in lines[i + 1 :]:
                if follow.strip().startswith("|"):
                    rows.append(follow)
                else:
                    break
            if len(rows) >= 2 and any(re.search(r"\d", r) for r in rows):
                return True
    return False



# 이미지 호스트 -> 출처 표기에 있어야 할 이름 (2027-01-02: GameRant 이미지에
# "Steam 공식 뉴스" 캡션이 붙은 사례 차단). 표기가 실제 출처와 다르면 막는다.
IMAGE_SOURCE_NAMES = (
    (("steamstatic", "steampowered"), ("steam", "스팀")),
    (("gog-statics", "gog.com"), ("gog",)),
    (("nintendo",), ("닌텐도", "nintendo")),
    (("epicgames", "unrealengine"), ("에픽", "epic")),
    (("playstation",), ("플레이스테이션", "playstation")),
    (("xbox", "microsoft"), ("엑스박스", "xbox", "마이크로소프트")),
    (("gamerant",), ("gamerant", "게임랜트")),
    (("gamespot",), ("gamespot", "게임스팟")),
    (("ign.com", "ignimgs"), ("ign",)),
    (("youtube", "ytimg"), ("유튜브", "youtube")),
)
GENERIC_SUBJECTS = {"steam", "스팀", "valve", "밸브", "epic games", "에픽게임즈", "gog", "nintendo", "닌텐도", "playstation", "플레이스테이션", "xbox", "엑스박스"}

# 대상 고정(2027-01-02 Steam Frame 사건): 후보 식별 결과가 플랫폼명
# 이거나 원자료 제목·설명에 없는 대상이면 다른 대상의 재료·이미지가
# 한 기사에 합쳐진다. 프롬프트가 아니라 이 대조로 코드가 막는다.
_EDITION_SUFFIX_TOKENS = {"deluxe", "edition", "ultimate", "complete", "gold", "goty", "definitive", "enhanced", "bundle", "pack"}

def _title_tokens(value: str) -> list[str]:
    return [t for t in re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).split() if t]

def subject_title_matches(subject: str, name: str) -> bool:
    """고정 대상과 상품·이미지 대상명이 같은 작품인지 판정한다.

    접두 일치만으로는 통과시키지 않는다. 'Steam'으로 'Steam Prison'을,
    'Steam Frame'으로 다른 Steam 게임을 잡는 것이 이번 사건의 원인이다.
    에디션 접미사만 붙은 경우는 같은 작품으로 본다.
    """
    q, n = _title_tokens(subject), _title_tokens(name)
    if not q or not n:
        return False
    if " ".join(q) in GENERIC_SUBJECTS or " ".join(n) in GENERIC_SUBJECTS:
        return False
    if q == n:
        return True
    if n[: len(q)] == q and all(t in _EDITION_SUFFIX_TOKENS for t in n[len(q):]):
        return True
    if q[: len(n)] == n and all(t in _EDITION_SUFFIX_TOKENS for t in q[len(n):]):
        return True
    return False

def subject_in_text(subject: str, text: str) -> bool:
    """고정 대상이 원자료(후보 제목·설명)에 실제로 등장하는지 본다."""
    subj = str(subject or "").strip()
    if not subj or subj.lower() in GENERIC_SUBJECTS:
        return False
    norm = lambda x: re.sub(r"[\s&'’‘\"“”()\-]", "", str(x or "")).lower()
    if norm(subj) and norm(subj) in norm(text):
        return True
    qt = [t for t in _title_tokens(subj) if len(t) > 1]
    nt = set(_title_tokens(text))
    return bool(qt) and sum(1 for t in qt if t in nt) / len(qt) >= 0.8
META_SENTENCE_RE = re.compile(r"((첫|두|세|네|다섯|여섯)\s*번째\s*)?소제목(으로|은|에서는|에서)?\s*(살펴볼|다룰|소개할|살펴보|다루)|이번 기사에서는[^.]{0,80}(살펴봅니다|살펴보겠습니다|분석합니다|다룹니다|소개합니다)|본 기사에서는[^.]{0,80}(살펴봅니다|분석합니다|다룹니다)")
TITLE_CATEGORY_SUFFIX_RE = re.compile(r"[:：\-–—]\s*(게임\s*소식|게임소식|게임\s*리뷰|게임리뷰|트렌드|유출\s*검증|뉴스|기사)\s*$")
DATA_CLAIM_RE = re.compile(r"(메타스펙[^.]{0,30}(데이터\s*분석|집계|분석\s*결과)|데이터\s*분석\s*결과|집계\s*결과|잔존율|리텐션|유저\s*이탈률)")

def _subject_candidates(title: str, subject: str) -> list[str]:
    out = []
    if subject and subject.strip():
        out.append(subject.strip())
    for m in re.finditer(r"\(([A-Za-z][A-Za-z0-9 :\-']{2,})\)", title or ""):
        out.append(m.group(1).strip())
    for m in re.finditer(r"['‘’\"]([^'‘’\"]{2,40})['‘’\"]", title or ""):
        out.append(m.group(1).strip())
    seen, uniq = set(), []
    for c in out:
        if c.lower() not in seen:
            seen.add(c.lower()); uniq.append(c)
    return uniq

def validate_article(
    *,
    category: str,
    title: str,
    body: str,
    description: str = "",
    tags: list[str] | None = None,
    cover_image: str | None = None,
    play_memo: bool = False,
    allowed_image_urls: set[str] | None = None,
    allowed_source_urls: set[str] | None = None,
    rumor: dict | None = None,
    article_format: str | None = None,
    source_text: str = "",
    subject: str = "",
    image_subjects: dict[str, str] | None = None,
    source_subject_text: str = "",
) -> GateResult:
    """기사 한 편을 검사한다.

    allowed_image_urls / allowed_source_urls를 주면 후보·원자료에 없는
    URL(모델이 지어낸 링크)을 차단한다. 주지 않으면 그 검사는 건너뛰고
    경고로 남긴다. 캡션-이미지 일치, 분석 독창성, 번역 복사 여부는
    기계 판정 불가라 검사하지 않는다.
    """
    result = GateResult()
    v = result.violations
    body = body or ""
    title = title or ""

    if category not in CATEGORIES:
        v.append(Violation("category", f"카테고리가 {CATEGORIES} 중 하나가 아닙니다: {category!r}"))
        category = "게임 소식"

    # --- 분량 ---
    chars = prose_chars(body)
    result.stats["prose_chars"] = chars
    result.stats["format"] = article_format or "longform"
    if article_format == "brief":
        low, high = BRIEF_BODY_CHARS
        if chars < low:
            v.append(Violation("body_too_short", f"단신 본문 산문이 {chars}자로 최소 {low}자에 못 미칩니다. 원문 사실(게임명·개발사·이벤트명·KST 기간·참여 방법)로 채우세요."))
        if high is not None and chars > high:
            v.append(Violation("body_too_long_brief", f"단신 본문 산문이 {chars}자로 {high}자를 넘습니다. 짧은 공지를 장문으로 부풀리지 말고 배경·감상·동어반복을 지우세요."))
    else:
        low, high = BODY_CHARS[category]
        if chars < low:
            v.append(Violation("body_too_short", f"본문 산문이 {chars}자로 최소 {low:,}자에 못 미칩니다(제목·태그·출처 목록·SEO 메타데이터·표·캡션·소제목 제외). 반복·수식어로 채우지 말고 확인된 사실로 채우세요. 핵심 주장만 출처 있는 것만 쓰세요."))
    # GMT/UTC 미변환과 원문에 없는 보상 암시
    if re.search(r"\b(GMT|UTC)\b", body) and not re.search(r"(KST|한국\s*시간)", body):
        v.append(Violation("time_not_kst", "GMT/UTC 시각이 KST(한국 시간)와 연도로 변환되지 않았습니다."))
    if source_text and re.search(r"(보상|지급|획득할 수|받을 수 있|얻을 수 있)", body) and not re.search(r"(reward|receive|claim|earn|obtain|보상|지급|획득|받을 수|얻을 수)", source_text, re.I):
        v.append(Violation("unsupported_reward", "원문에 없는 보상·지급·획득 표현이 본문에 있습니다. 원문 범위만 전하세요.", "block"))

    # --- 구조 ---
    headings = HEADING_RE.findall(body)
    result.stats["headings"] = len(headings)
    if len(headings) < MIN_HEADINGS[category]:
        v.append(Violation("headings", f"소제목이 {len(headings)}개로 {category} 최소 {MIN_HEADINGS[category]}개에 못 미칩니다."))
    for part in re.split(r"^#{1,6}\s+", body, flags=re.MULTILINE)[1:]:
        heading = part.splitlines()[0].strip() if part.splitlines() else ""
        if heading in ("출처", "원본 출처", "참고 자료"):
            continue
        section_prose = prose_chars("\n".join(part.splitlines()[1:]))
        if section_prose < MIN_SECTION_PROSE[category]:
            v.append(Violation("empty_section", f"소제목 '{heading}' 아래 산문이 {section_prose}자뿐입니다. 이미지·표만으로 섹션을 채우지 말고 실제 문장으로 쓰세요."))
    # 표는 강제하지 않는다(TS 게이트와 동일). 비교할 수치가 없는
    # 기사에 표를 요구하면 출처·기준 시점 열까지 붙은 빈 표가 생긴다.

    # --- 금지 표현·제목 틀·자리표시자 ---
    for phrase in FORBIDDEN_PHRASES:
        if phrase in body or phrase in title:
            v.append(Violation("forbidden_phrase", f"금지 표현이 남아 있습니다: {phrase!r}"))
    for pattern in FORBIDDEN_TITLE_PATTERNS:
        if pattern in title:
            v.append(Violation("forbidden_title", f"제목 금지 틀이 남아 있습니다: {pattern!r}"))
    for placeholder in PLACEHOLDERS:
        if placeholder in body:
            v.append(Violation("placeholder", f"자리표시자가 남아 있습니다: {placeholder!r}", "block"))

    # --- 1인칭 체험 (플레이 메모 없을 때) ---
    if not play_memo:
        for pattern in FIRST_PERSON_PATTERNS:
            match = re.search(pattern, body)
            if match:
                v.append(Violation("first_person", f"플레이 메모가 없는데 1인칭 체험 표현이 있습니다: {match.group(0)!r}. '플레이어는 ~한다' 시점으로 바꿉니다.", "block"))
                break
    opinion_count = sum(body.count(marker) for marker in OPINION_MARKERS)
    if opinion_count > MAX_OPINION_MARKERS:
        v.append(Violation("opinion_markers", f"에디터 의견 표지(~라고 느꼈다/~라고 본다/~로 보인다)가 {opinion_count}회로 상한 {MAX_OPINION_MARKERS}회를 넘습니다."))

    # --- 이미지 ---
    images = extract_images(body)
    result.stats["images"] = len(images)
    # 본문 이미지 2장 이상 필수(2027-01-02 근본 수정). 기사
    # 화면은 본문 첫 장을 대표로 올리고 본문 복사본을 지우므로
    # 본문 1장이면 화면에서 본문 이미지가 0장이 된다. 수리
    # 단계가 통과 후보를 넣고, 그래도 모자라면 여기서 막아
    # 후보 탈락 사유로 남긴다.
    min_body_images = 1 if article_format == "brief" else 2
    if len(images) < min_body_images:
        v.append(Violation("image_count", f"본문 이미지가 {len(images)}장입니다. 대표 이미지로 빠지는 첫 장을 빼고도 본문에 남도록 공식 이미지를 {min_body_images}장 이상 넣으세요(짧은 공지 단신은 1장).", "block"))
    lines = body.splitlines()
    seen: dict[str, str] = {}
    hosts: dict[str, int] = {}
    for alt, url in images:
        if re.search(r"(images\.purexbox\.com|scorecardresearch|doubleclick|googlesyndication|analytics|tracking|pixel|beacon|sponsored_image_url|placeholder|image_url|signup|newsletter|smart[-_]?slot|hamburger|menu[-_]?icon|[-_/]icon[-_.]|[-_/]pattern[-_.]|[-_/]sprite|social[-_]?share|share[-_]?button)", url, re.I) or not (re.search(r"\.(jpe?g|png|webp|avif)(\?|$)", url, re.I) or re.search(r"(steamstatic|futurecdn|gnwcdn|wp-content|gmedia|playstation|/is/image/|images?\.|cdn\.)", url, re.I)):
            v.append(Violation("image_invalid_url", f"추적 픽셀·자리표시자 등 실제 이미지가 아닌 URL입니다: {url}", "block"))
        # 파일명 형태 alt(Starfield-Shattered-Space-hero-...)는 장면 설명이
        # 아니다. JS 게이트(_post-rules)와 같은 판정을 미러링한다.
        filename_alt = (not alt.strip() or re.search(r"\.(jpe?g|png|webp|avif|gif|svg)$", alt.strip(), re.I)
                        or (" " not in alt.strip() and re.search(r"[-_]", alt.strip()) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", alt.strip())))
        if len(alt.strip()) < 8 or filename_alt:
            v.append(Violation("image_alt", f"이미지 alt가 비었거나 파일명 형태입니다: {alt or url}. 실제 장면 설명으로 바꾸세요."))
        if AVATAR_IMAGE_RE.search(alt) or AVATAR_IMAGE_RE.search(url):
            v.append(Violation("image_avatar", f"기자·작성자 프로필 사진은 본문 이미지가 아닙니다: {alt or url}", "block"))
        normalized = _normalize_image_url(url)
        if normalized in seen:
            v.append(Violation("image_duplicate", f"같은 이미지(크기·쿼리 변형 포함)가 중복됩니다: {url}", "block"))
        seen[normalized] = url
        if cover_image and _normalize_image_url(cover_image) == normalized:
            v.append(Violation("image_cover_duplicate", "대표 이미지(커버)와 같은 이미지를 본문에 다시 썼습니다.", "block"))
        hosts[_host(url)] = hosts.get(_host(url), 0) + 1
        if allowed_image_urls is not None and url not in allowed_image_urls:
            v.append(Violation("image_not_in_candidates", f"제공된 이미지 후보에 없는 URL입니다(지어낸 링크 차단): {url}", "block"))
        # 캡션·출처: 이미지 줄 다음 두 줄 안에 '출처' 표기가 있어야 한다.
        idx = next((i for i, line in enumerate(lines) if url in line), None)
        following = "\n".join(lines[idx + 1 : idx + 3]) if idx is not None else ""
        if "출처" not in following:
            v.append(Violation("image_caption_source", f"이미지 바로 아래 캡션·출처 표기가 없습니다: {url}"))
    if images:
        top_host, top_count = max(hosts.items(), key=lambda kv: kv[1])
        result.stats["image_hosts"] = hosts
        if len(images) >= 4 and top_count / len(images) > MAX_SINGLE_HOST_SHARE:
            v.append(Violation("image_single_source", f"이미지 {len(images)}장 중 {top_count}장이 한 출처({top_host})입니다. 다른 출처로 채우지 말고 같은 출처 surplus 이미지를 걷어내세요."))
    if allowed_image_urls is None:
        result.warnings.append("이미지 후보 목록이 없어 지어낸 이미지 URL 검사를 건너뛰었습니다.")

    # --- 출처 링크 ---
    links = extract_links(body)
    result.stats["source_links"] = len(links)
    if allowed_source_urls is not None:
        for url in links:
            if url not in allowed_source_urls:
                v.append(Violation("source_not_in_candidates", f"원자료에 없는 출처 링크입니다(지어낸 링크 차단): {url}", "block"))
        allowed_hosts = {_host(u) for u in allowed_source_urls}
        cited_hosts = {_host(u) for u in links}
    else:
        result.warnings.append("원자료 링크 목록이 없어 지어낸 출처 링크 검사를 건너뛰었습니다.")

    # --- 가격 표·출처 중복 ---
    table_lines = [l for l in body.splitlines() if l.strip().startswith("|")]
    header = next((l for l in table_lines if "정가" in l and "할인가" in l), None)
    if header and ("할인율" in header or "비고" in header):
        rows = [l for l in table_lines if "정가" not in l and not re.match(r"^[|\s:-]+$", l.strip())]
        notes = [([c.strip() for c in l.split("|") if c.strip()] or [""])[-1] for l in rows]
        if len(rows) >= 3 and any(not re.search(r"\d+%", n) for n in notes):
            v.append(Violation("table_discount", "가격 표 비고에 계산된 할인율(%)이 없습니다. 정가와 할인가로 할인율·절약액을 채우세요."))
        if len(rows) >= 3 and len(set(notes)) == 1:
            v.append(Violation("table_note_repeat", "가격 표 비고가 전 행 같은 문구입니다. 행마다 할인율·절약액·구간을 다르게 쓰세요."))
    source_section = next((part for part in re.split(r"^#{1,6}\s+", body, flags=re.MULTILINE) if re.match(r"^(출처|원본 출처|참고 자료)\s*\n", part)), "")
    labels = [(m.group(1) or m.group(2) or "").strip().lower() for m in re.finditer(r"^\s*[-*]\s+(?:\[([^\]]+)\]\([^)]+\)|(.+?))\s*$", source_section, re.MULTILINE)]
    if len(labels) != len(set(labels)):
        v.append(Violation("source_duplicate", "출처 목록에 같은 매체가 중복됩니다. 링크 있는 항목만 남기세요."))

    # --- 메타·태그 ---
    if not description:
        v.append(Violation("description_missing", "description이 없습니다. 검색 결과에 보일 완결 문장으로 쓰세요.", "block"))
    if re.search(r"\d[\d,]*(?:\.\d+)?\s*(파운드|달러|유로|엔|위안)|[£$€¥]\s*\d", title) or re.search(r"\d[\d,]*(?:\.\d+)?\s*(파운드|달러|유로|엔|위안)\s*(이하|미만|이내)|[£$€¥]\s*\d[\d,]*(?:\.\d+)?\s*(이하|미만|이내)", body):
        v.append(Violation("foreign_currency", "해외 통화 기준이 남아 있습니다. 한국 독자 기준 원화 구간으로 바꿔 쓰세요(예: 10파운드 이하 -> 2만 원 이하)."))
    reader = re.search(r"^#{1,6}\s*독자\s*판단(?:\s*[:：\-–—(].*)?\s*$(.*?)(?=^#{1,6}\s|\Z)", body, re.MULTILINE|re.DOTALL)
    reader_lines=[l.strip() for l in reader.group(1).splitlines() if l.strip() and not l.strip().startswith(("![","|")) and "*이미지 출처" not in l] if reader else []
    last_reader=re.sub(r"(\*\*|__|\*|_|`|“|”|\"|')+$", "", reader_lines[-1].replace("？", "?")) if reader_lines else ""


    # 독자·단독 표기는 메타스펙이 직접 집계한 데이터에서 주제가
    # 나온 경우에만 허용한다 (TS 게이트와 동일).
    claim_text = title + "\n" + description + "\n" + body
    exclusive_claim = bool(re.search(r"(\[단독\]|메타스펙\s*(단독|독자)|단독\s*(보도|기사|취재)|독자\s*(보도|기사|취재|데이터)|독립\s*분석)", claim_text)) and not re.search(r"(독자|단독|독립)\s*(기사|보도)?\s*(가|는|이)?\s*아니", claim_text)
    cites_media = bool(re.search(r"(보도에 따르면|인용해|인용한|매체 보도|(IGN|Eurogamer|유로게이머|Polygon|폴리곤|GameSpot|게임스팟|PC Gamer|GamesRadar|인벤|디스이즈게임)[^\n]{0,24}(보도|인용|전했|밝혔))", body))
    own_aggregation = bool(re.search(r"메타스펙(이|은|에서)[^\n]{0,40}(직접\s*)?(집계|측정|조사|수집)", body))
    if exclusive_claim and (cites_media or not own_aggregation):
        v.append(Violation("exclusive_claim_mismatch", "독자·단독 표기는 다른 매체 보도를 인용하지 않고 메타스펙이 직접 집계한 데이터에서 주제가 나온 경우에만 쓸 수 있습니다. 인용 기반 기사면 표기를 지우고 인용 매체나 발표 주체를 밝히세요."))

    # --- 내용 검사 (TS 게이트와 동일): 형식만 맞는 AI 글 차단 ---
    if re.search(r"(핵심 발표와 데이터 비교|발표 내용과 확인된 수치|핵심 내용과 독자 판단 기준|핵심 발표 내용과 확인된 데이터 비교|핵심 발표|데이터 비교)\s*$", title.strip()):
        v.append(Violation("title_filler", "제목이 상투 꼬리로 끝나 글자수를 채운 형태입니다. 수치·규모 또는 대비·인용구 훅으로 다시 쓰세요."))
    if description:
        sentences=[x.strip() for x in re.split(r"(?<=[.!?。])\s+", description) if x.strip()]
        last=sentences[-1] if sentences else ""
        if not re.search(r"[.!?。][\"\'”’)]?$", description.strip()) or not re.search(r"(했다|한다|이다|됐다|되었다|있다|없다|였다|겠다|는다|진다|온다|간다|된다|난다|본다|준다|받는다|넘는다|보인다|달라진다|시작된다|공개된다|예정이다|전망이다|수준이다|상태다|것이다|점이다|때문이다|중이다|셈이다|편이다|쪽이다|기준이다|이상이다|이하이다|가능하다|필요하다|어렵다|쉽다|많다|적다|높다|낮다|같다|다르다|크다|작다|빠르다|느리다|강하다|약하다|새롭다|합리적이다|타당하다|유리하다|불리하다|중요하다|분명하다|확실하다|변수다|과제다|핵심이다|쟁점이다|봤다|썼다|다뤘다|모았다|담았다|높였다|낮췄다|늘렸다|줄였다|바꿨다|지켰다|이어갔다|넘어섰다|미뤘다|앞당겼다|밝혔다|전했다|나왔다|시작됐다|공개됐다|넘었다|기록했다|이어진다|나타났다|확인됐다|알려졌다|(?:었|았|였|졌|쳤|켰|냈|렸|섰|혔|뤘)다)\.?[\"\'”’)]?$", last):
            v.append(Violation("description_incomplete", "description 마지막 문장이 술어로 끝나지 않아 문장 중간이 잘린 형태입니다. 완결 문장으로 다시 쓰세요."))
    chart_at=body.find("```chart")
    source_heading=re.search(r"^#{1,6}\s+(출처|원본 출처|참고 자료)\s*$", body, re.MULTILINE)
    if chart_at>=0 and source_heading and chart_at>source_heading.start():
        v.append(Violation("chart_after_sources", "차트가 출처 섹션 뒤에 떨어져 있습니다. 표 바로 아래, 데이터로 본 차이 섹션 안에 넣으세요."))
    sections={}
    for part in re.split(r"^#{1,6}\s+", body, flags=re.MULTILINE)[1:]:
        heading=part.split("\n",1)[0].strip(); sections[heading]=part
    data_key = next((k for k in sections if re.match(r"^데이터로 본 차이(?:\s*[:：\-–—(].*)?$", k)), None)
    if data_key and "독자 판단" in sections:
        if not re.search(r"^\|", sections[data_key], re.MULTILINE) and re.search(r"^\|", sections["독자 판단"], re.MULTILINE):
            v.append(Violation("table_misplaced", "수치 표가 데이터로 본 차이가 아니라 독자 판단에 들어가 있습니다."))
        if not re.search(r"^\|", sections[data_key], re.MULTILINE) and "```chart" not in sections[data_key] and re.search(r"^\|", body, re.MULTILINE):
            v.append(Violation("data_section_empty", "데이터로 본 차이 섹션에 표도 차트도 없습니다."))
    for hm in re.finditer(r"^#{3,6}\s+(.*)$", body, re.MULTILINE):
        if re.match(r"^(핵심 사실|왜 이슈인가|데이터로 본 차이|독자 판단|출처|남은 확인 사항)", hm.group(1).strip()):
            v.append(Violation("heading_level", f"주요 섹션 '{hm.group(1).strip()}'이 ###로 내려가 있습니다. 본문 섹션 소제목은 ##로 쓰세요."))
            break
    question_lines=[q for q in (re.sub(r"(\*\*|__|\*|_|`|“|”|\"|')+$", "", l.strip().replace("？", "?")) for l in reader_lines) if q.endswith("?") and 10<=len(q)<=200 and not q.startswith(("|", "!["))]
    if len(question_lines)>1:
        v.append(Violation("duplicate_question", f"독자 질문이 {len(question_lines)}개입니다. 독자 판단 마지막 줄 질문 하나만 남기세요."))
    # 주어·보어가 빠진 질문 차단 (TS 게이트 question_incomplete와 동일, id=43)
    for q in question_lines:
        if not OPINION_QUESTION_RE.search(q):
            v.append(Violation("reader_question_fact", f"독자 질문이 사실 확인형입니다. 찬반·의견형으로 바꾸거나 지우세요: {q}"))
            break
    for q in question_lines:
        if re.search(r"(가|이|은|는|을|를)\s+(라고|이라고)\s*(생각|보)|\s(가|이|은|는|을|를|에|의)\s*\?$", q):
            v.append(Violation("question_incomplete", f"독자 질문 문장이 완성되지 않았습니다: {q}. 주어와 보어를 채워 예/아니오로 답할 수 있는 질문으로 다시 쓰세요."))
            break
    # 출처만 있는 캡션도 캡션이다. 같은 이미지에 캡션·출처 줄이 두 개면
    # 중복이고, 이미지 없이 홀로 있으면 고아 캡션이다 (TS 게이트와 동일, id=43).
    _lines = body.splitlines()
    for _i, _line in enumerate(_lines):
        if not re.match(r"^\*[^*]*이미지 출처:.*\*$", _line.strip()):
            continue
        _p = _i - 1
        while _p >= 0 and not _lines[_p].strip():
            _p -= 1
        _prev = _lines[_p].strip() if _p >= 0 else ""
        if re.match(r"^\*[^*]*이미지 출처:", _prev):
            v.append(Violation("caption_source_duplicate", f"같은 이미지에 캡션·출처 줄이 두 개입니다: {_prev} / {_line.strip()}. 실제 출처 하나로 합치세요."))
        elif "![" not in _prev:
            v.append(Violation("orphan_caption", f"이미지 없이 캡션만 홀로 남아 있습니다: {_line.strip()}. 붙을 이미지가 없으면 캡션 줄을 지우세요."))
    blocks=[b.strip() for b in re.split(r"\n\s*\n", body) if b.strip()]
    run=max_run=0
    for b in blocks:
        run=run+1 if b.startswith("![") else 0
        max_run=max(max_run,run)
    if max_run>=3:
        v.append(Violation("image_cluster", f"이미지가 산문 없이 {max_run}장 연속으로 몰려 있습니다. 섹션 산문 뒤에 나눠 배치하세요."))
    body_lines=body.splitlines()
    for m in re.finditer(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", body):
        alt=m.group(1).strip()
        if re.search(r"(spoiler[-_ ]?warning|warning[-_ ]?banner|spoiler[-_ ]?banner|스포일러\s*경고)", alt + " " + m.group(2), re.I):
            v.append(Violation("image_banner", f"스포일러 경고 배너는 본문 장면 이미지가 아닙니다: {alt or m.group(2)}. 실제 장면 이미지로 교체하세요.", "block"))
        if re.search(r"(관련\s*(공식\s*)?이미지|공식 이미지|기기 모습|홍보 이미지|게임 화면|플랫폼에서 구동|콘솔 관련|관련 하드웨어|제품 이미지|대표 이미지|핵심 아트워크|인게임 장면|인터뷰 장면|게임 로고|공식 아트워크)\s*\.?$", alt):
            v.append(Violation("caption_generic", f"이미지 캡션이 장면을 말하지 않는 상투 문구입니다: {m.group(1)}. 실제 장면으로 다시 쓰세요."))
        idx=next((i for i,l in enumerate(body_lines) if m.group(2) in l), -1)
        caption=""
        if idx>=0:
            for l in body_lines[idx+1:idx+3]:
                if "이미지 출처" in l: caption=l.lstrip("*").split(". 이미지 출처")[0].strip(); break
        credit_m = re.search(r"이미지 출처:\s*([^\s*]+)", body_lines[idx+1] if 0 <= idx < len(body_lines)-1 else "")
        if credit_m and re.search(r"\.(com|net|org|co\.kr|io)$", credit_m.group(1), re.I):
            v.append(Violation("caption_source_domain", f"이미지 출처가 도메인 그대로입니다: {credit_m.group(1)}. CDN 호스트가 아니라 보도 매체명으로 적으세요."))
        if caption and re.search(r"(핵심 아트워크|인게임 장면|인터뷰 장면|게임 로고|공식 아트워크)\s*\.?$", caption):
            v.append(Violation("caption_generic", f"이미지 캡션이 장면을 말하지 않는 상투 문구입니다: {caption}. 실제 장면으로 다시 쓰세요."))
        caption_line = body_lines[idx+1] if 0 <= idx < len(body_lines)-1 else ""
        if caption and (re.search(r"(기사에서 다룬 발표와 함께 공개된 자료|함께 공개된 자료다|보도와 연계된 미디어 자료|관련된 초기 시각 자료|메인 메뉴 탐색 화면|가이드라인 안내 화면|토론 플랫폼 인터페이스 화면|미디어 기사 아카이브 화면|정책 변경 소식 화면)", caption) or TEMPLATE_CAPTION_RE.search(caption) or TEMPLATE_CAPTION_RE.search(alt)) or caption_line.count("이미지 출처") > 1:
            v.append(Violation("caption_filler", f"캡션에 장면과 무관한 채우기 문구나 중복 출처가 있습니다: {caption_line.strip()}. 실제 장면 설명과 출처 한 번만 남기세요."))
        for part in ["아날로그 스틱","방향 패드","터치패드","트리거","범퍼","측면 패널","디스크 슬롯","로고","버튼","조명","화면","키보드","마우스","헤드셋","본체"]:
            if caption and part in caption.split(".")[0] and part not in alt:
                v.append(Violation("caption_alt_mismatch", f"캡션이 alt에 없는 '{part}'을 말합니다. 이미지를 직접 확인해 alt와 캡션을 실제 장면으로 맞추세요."))
                break
    for line in body.splitlines():
        if line.strip().startswith("|"):
            cells=[c.strip() for c in line.split("|") if c.strip()]
            if any(re.match(r"^(연구 조사 데이터|조사 데이터|자료|보도|언론 보도|해외 보도|공식 발표|업계 자료|통계 자료|리서치 데이터)$", c) for c in cells):
                v.append(Violation("table_source_vague", "표 출처가 모호합니다. 매체명이나 발표 주체와 기준 시점을 적으세요."))
                break

    # 연도·날짜 막대 차트와 항목 2개짜리 차트는 비교 정보가 없다
    # (TS 게이트 chart_useless와 동일, 젤다 영화 기사).
    import json as _json
    for cm in re.finditer(r"```chart\s*\n(.*?)```", body, re.DOTALL):
        try: _chart=_json.loads(cm.group(1).strip())
        except Exception: continue
        _items=_chart.get("items", []) if isinstance(_chart, dict) else []
        _values=[i.get("value") for i in _items if isinstance(i, dict)]
        _year_chart = bool(_values) and all(isinstance(x,(int,float)) and float(x).is_integer() and 1900 <= x <= 2100 for x in _values) and all(re.search(r"(연도|년|일정|개봉|방송|출시)", str(i.get("label",""))) for i in _items if isinstance(i, dict))
        if len(_items) < 3 or _year_chart or re.match(r"^(년|연도|날짜)$", str(_chart.get("unit","")) if isinstance(_chart, dict) else ""):
            v.append(Violation("chart_useless", "차트가 연도·날짜를 막대로 그리거나 항목이 2개뿐이라 비교 정보가 없습니다. 차트를 지우고 표·산문으로 전하거나, 같은 단위 수치 3개 이상이 비교될 때만 차트를 쓰세요."))
            break
    # 열이 5개 이상인데 수치 셀이 절반도 안 되는 표는 모바일에서
    # 글자가 끊긴다(TS 게이트 table_bloated와 동일).
    _blocks, _cur = [], []
    for _line in body.splitlines():
        if _line.strip().startswith("|"):
            _cur.append(_line)
        elif _cur:
            _blocks.append(_cur); _cur = []
    if _cur:
        _blocks.append(_cur)
    for _block in _blocks:
        _rows = [[c.strip() for c in l.split("|")[1:-1]] for l in _block if not re.match(r"^\|?[\s:|-]+\|?$", l.strip())]
        if len(_rows) < 2:
            continue
        _cols = max(len(r) for r in _rows)
        _cells = [c for r in _rows[1:] for c in r]
        _numeric = sum(1 for c in _cells if re.search(r"\d", c))
        if _cols >= 5 and _cells and _numeric / len(_cells) < 0.5:
            v.append(Violation("table_bloated", f"표가 {_cols}열인데 수치 셀이 절반도 안 돼 모바일에서 글자가 끊깁니다. 출처·기준 시점·비고 열을 걷어내 핵심 열만 남기거나 산문으로 푸세요."))
            break
    for cm in re.finditer(r"```chart\s*\n(.*?)```", body, re.DOTALL):
        try: chart=_json.loads(cm.group(1).strip())
        except Exception: continue
        if isinstance(chart, dict) and (re.match(r"^(표 수치 비교|수치 비교|데이터 비교|표 비교)$", str(chart.get("title","")).strip()) or "본문 표의 수치 그대로" in str(chart.get("source",""))):
            v.append(Violation("chart_generic", "차트 제목·출처가 '표 수치 비교' 같은 상투 문구입니다. 비교 대상과 수치 출처를 적으세요."))
        for item in chart.get("items", []) if isinstance(chart, dict) else []:
            label=str(item.get("label","")); core=re.sub(r"\s+","",label)
            # 한정어는 수치 바로 뒤에 붙은 경우만 인정한다. 같은 줄의
            # 무관한 '이상'(예: 절반 이상 할인)을 잡으면 오탐이다.
            val=item.get("value")
            qm=None
            if isinstance(val,(int,float)):
                qm=re.search(rf"{val:g}\s*(?:%|대|명|개|종|달러|원)?\s*(돌파|이상|초과|미만|이하)", body)
            if not qm:
                qline=next((l for l in body.splitlines() if core and core in re.sub(r"\s+","",l) and "```" not in l), "")
                qm=re.search(r"(?:대|명|개)\s*(돌파|이상|초과|미만|이하)", qline) if qline else None
            if qm and qm.group(1) not in str(item.get("display") or item.get("qualifier") or ""):
                v.append(Violation("chart_qualifier", f"차트 {label} 수치에 '{qm.group(1)}' 한정어가 빠져 확정값처럼 보입니다. display에 붙이세요."))

    # 내부 표기·빈 값 노출, 날짜 반복, 빈 표, 상투 소제목, 제목 날짜 (TS 게이트와 동일, id=26)
    internal_hit = re.search(r"(핵심 지표|data_features|metric_not_in_body|data_metrics|품질 게이트|차단 사유)", title + "\n" + description + "\n" + body)
    if internal_hit:
        v.append(Violation("internal_label_in_body", f"내부 시스템 표기 '{internal_hit.group(1)}'가 기사에 들어 있습니다. 차단 사유 문구를 본문에 옮기지 말고 사건을 설명하는 문장으로 다시 쓰세요."))
    nullish_hit = re.search(r"\b(None|null|undefined|NaN)\b", title + "\n" + description + "\n" + body)
    if nullish_hit:
        v.append(Violation("nullish_in_body", f"빈 값 표기 '{nullish_hit.group(1)}'가 기사에 노출됩니다. 확인되지 않은 값은 필드 자체를 비우고 본문에서도 빼세요.", "block"))
    date_counts = {}
    for dm in re.finditer(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일|(\d{4})-(\d{1,2})-(\d{1,2})", re.sub(r"https?://[^\s)]+", "", body)):  # URL 속 날짜 제외 (TS 게이트와 동일)
        key = f"{dm.group(1) or dm.group(4)}-{int(dm.group(2) or dm.group(5))}-{int(dm.group(3) or dm.group(6))}"
        date_counts[key] = date_counts.get(key, 0) + 1
    for key, count in date_counts.items():
        if count >= 3:
            v.append(Violation("date_repeat", f"같은 날짜({key})가 본문에 {count}회 반복됩니다. 날짜는 처음 한 번만 쓰고 나머지는 사건 서술로 바꾸세요."))
            break
    table_blocks, current_block = [], []
    for line in body.splitlines():
        if line.strip().startswith("|"):
            current_block.append(line)
        elif current_block:
            table_blocks.append(current_block); current_block = []
    if current_block:
        table_blocks.append(current_block)
    for block in table_blocks:
        rows = [[c.strip() for c in l.split("|") if c.strip()] for l in block if not re.match(r"^\|?[\s:|-]+\|?$", l.strip())]
        if len(rows) < 4:
            continue
        width = max(len(r) for r in rows)
        for col in range(1, width):
            cells = [r[col] if col < len(r) else "" for r in rows[1:]]
            if len(cells) >= 3 and all(re.match(r"^(확인되지 않았다|미공개|미정|알 수 없다|해당 없음|없다|-)$", c) for c in cells):
                v.append(Violation("table_unknown_column", f"표의 '{rows[0][col] if col < len(rows[0]) else col + 1}' 열이 전부 미확인 값입니다. 확인된 수치와 기준을 보여주는 표로 바꾸거나, 미공개 항목은 산문에서 한 번만 밝히세요."))
                break
    for heading in sections:
        if re.search(r"(교차 출처|추가 발언|프랜차이즈의 미래|시장의 기대와 성과|개발 공식 발표와|왜 이슈인가:)", heading):
            v.append(Violation("generic_heading", f"소제목 '{heading}'이 상투 틀입니다. 그 섹션에서 확인된 사실이나 수치를 소제목으로 쓰세요."))
            break
    if re.search(r"\d{4}년\s*\d{1,2}월\s*\d{1,2}일", title):
        v.append(Violation("title_date", "제목에 전체 날짜가 들어 있습니다. 날짜는 본문에 쓰고 제목은 수치·규모 또는 대비 훅으로 채우세요."))


    # --- 2027-01-02 결함 재발 방지 게이트 ---
    if TITLE_CATEGORY_SUFFIX_RE.search(title.strip()):
        v.append(Violation("title_category_suffix", "제목 끝에 카테고리 접미사가 붙어 있습니다. 카테고리는 메타데이터로 두고 제목에서 지우세요.", "block"))
    meta_hit = META_SENTENCE_RE.search(body)
    if meta_hit:
        v.append(Violation("meta_sentence", f"작성 과정을 말하는 메타 문장이 있습니다: {meta_hit.group(0)!r}. 소제목 안내 없이 내용 문장으로 바꾸세요.", "block"))
    for sentence in re.split(r"(?<=[.!?。])\s+", prose_text(body)):
        if DATA_CLAIM_RE.search(sentence) and not re.search(r"\d", sentence):
            v.append(Violation("unsupported_data_claim", f"근거 수치 없는 데이터 주장이 있습니다: {sentence.strip()[:120]!r}. 실제 집계 수치와 기준을 넣거나 문장을 지우세요.", "block"))
            break
    def _norm_subject(x: str) -> str:
        x = re.sub(r"\([^)]*\)", "", x)
        return re.sub(r"[\s&'’‘\"“”]", "", x).lower()
    body_norm = re.sub(r"[\s&'’‘\"“”()]", "", body).lower()
    for cand in _subject_candidates(title, subject):
        if cand.lower() in GENERIC_SUBJECTS:
            v.append(Violation("subject_missing_in_body", f"핵심 대상이 플랫폼명({cand})뿐입니다. 실제 게임·작품명을 제목과 본문에 명시하세요.", "block"))
        elif _norm_subject(cand) not in body_norm:
            v.append(Violation("subject_missing_in_body", f"제목이 가리키는 핵심 대상 '{cand}'이 본문에 등장하지 않습니다. 대상을 본문에 명시하거나 제목을 고치세요.", "block"))
    for alt, url in images:
        idx = next((i for i, line in enumerate(lines) if url in line), None)
        following = "\n".join(lines[idx + 1 : idx + 3]) if idx is not None else ""
        credit = following.split("이미지 출처:")[-1].lower() if "이미지 출처:" in following else ""
        if not credit:
            continue
        host = _host(url)
        for host_keys, names in IMAGE_SOURCE_NAMES:
            if any(k in host for k in host_keys):
                if not any(n in credit for n in names):
                    v.append(Violation("image_source_mismatch", f"이미지 출처 표기가 실제 출처와 다릅니다: {url} / 표기 {credit.strip()[:60]!r}. 실제 출처명으로 고치거나 이미지를 교체하세요.", "block"))
                break
        else:
            for host_keys, names in IMAGE_SOURCE_NAMES:
                if any(n in credit for n in names) and not any(k in host for k in host_keys):
                    v.append(Violation("image_source_mismatch", f"이미지 출처 표기가 실제 출처와 다릅니다: {url} / 표기 {credit.strip()[:60]!r}. 실제 출처명으로 고치거나 이미지를 교체하세요.", "block"))
                    break

    # 대상 고정: 고정 대상이 후보 원자료에 없으면 다른 대상의
    # 재료가 합쳐진 기사다. 이미지 대상이 기사 대상과 달라도 막는다.
    fixed_subject = (subject or "").strip()
    if source_subject_text and fixed_subject and not subject_in_text(fixed_subject, source_subject_text):
        v.append(Violation("subject_not_in_source", f"고정 대상 '{fixed_subject}'이 후보 원자료 제목·설명에 없습니다. 서로 다른 대상이 한 후보로 합쳐졌을 수 있어 발행을 막습니다.", "block"))
    if image_subjects and fixed_subject:
        for _alt, url in images:
            img_subject = str(image_subjects.get(url) or "").strip()
            if img_subject and not subject_title_matches(fixed_subject, img_subject):
                v.append(Violation("image_subject_mismatch", f"이미지 대상 '{img_subject}'이 기사 대상 '{fixed_subject}'과 다릅니다: {url}. 대상과 맞는 공식 이미지로 교체하세요.", "block"))
        if cover_image:
            cover_subject = str(image_subjects.get(cover_image) or "").strip()
            if cover_subject and not subject_title_matches(fixed_subject, cover_subject):
                v.append(Violation("image_subject_mismatch", f"대표 이미지 대상 '{cover_subject}'이 기사 대상 '{fixed_subject}'과 다릅니다: {cover_image}.", "block"))

    # --- 유출 검증 전용 (RUMOR_PROMPT) ---
    if category == "유출 검증":
        rumor = rumor or {}
        for field_name in ("evidence_level", "verification_status", "credibility_score", "leaker_name", "claim_summary"):
            if rumor.get(field_name) in (None, ""):
                v.append(Violation("rumor_field", f"유출 검증 필수 필드가 없습니다: {field_name}", "block"))
        if not any(word in title for word in ("루머", "유출", "미확인")):
            v.append(Violation("rumor_title", "유출 검증 제목에 루머·유출·미확인 중 하나가 없습니다. 확정 사실처럼 읽히는 제목을 쓰지 않습니다.", "block"))
        score = rumor.get("credibility_score")
        level = rumor.get("evidence_level")
        if isinstance(score, (int, float)) and level in ("evidence", "reviewing", "low"):
            # RUMOR_PROMPT 점수 밴드: 80 이상 물증 확보, 45~79 검증 중, 44 이하 신빙성 낮음.
            expected = "evidence" if score >= 80 else "reviewing" if score >= 45 else "low"
            if level != expected:
                v.append(Violation("rumor_score_band", f"credibility_score {score}는 {expected} 밴드인데 evidence_level이 {level}입니다."))

    # 필수 규칙만 위반으로 남기고 나머지는 경고로 내린다.
    essential = [x for x in result.violations if x.code in ESSENTIAL_GATE_CODES]
    result.warnings.extend(f"[{x.code}] {x.message}" for x in result.violations if x.code not in ESSENTIAL_GATE_CODES)
    result.violations = essential
    return result
