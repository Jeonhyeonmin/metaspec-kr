"""2단계 Instructor 스키마 강제: 후보·기사 메타·이미지 태그·팩트체크 구조 검증.

원본은 src/data/article-schema.json 하나다. Python 수집기는 이 파일의
Pydantic 모델로, 관리자 TypeScript는 같은 JSON을 읽어 만든 Zod 스키마로
검증한다(functions/api/admin/_article-schema.ts). 양쪽은
scripts/fixtures/schema_cases.json 같은 픽스처로 검증해 어긋나지 않게 한다.

모드:
- shadow: 기존 파싱 결과를 그대로 쓰고 스키마 위반만 기록한다.
- enforce(기본): 슬러그·태그처럼 결정적으로 고칠 수 있는 위반은 코드로
  정규화해 발행 전 위반을 0으로 만들고, 고칠 수 없는 구조 오류는
  후보 전체를 죽이지 않고 해당 항목만 버리거나 후보를 다음으로 넘긴다.
그림자 비교(발행 기사 74편 메타 대조)에서 일치율이 확인돼 enforce가
기본이다. 문제가 생기면 METASPEC_SCHEMA_MODE=shadow로 되돌린다.

빌드 환경(validate_posts)에는 pydantic이 없을 수 있어, JSON 스키마
미니 검증기는 표준 라이브러리만으로 돈다. Pydantic 모델은 수집기
환경(requirements.txt)에서 정의되고 테스트가 두 검증기의 일치를 본다.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from pathlib import Path
from typing import Literal, Optional

ROOT = Path(__file__).resolve().parents[1]
SCHEMA_PATH = ROOT / "src" / "data" / "article-schema.json"

# 검증 실패 재시도 상한. 프롬프트를 늘리지 않고 오류 내용만 넣어
# 최대 2회까지만 다시 부른다. 재시도 호출도 AI 사용량에 기록한다
# (fetch_and_parse.generate_article의 record_ai_usage).
MAX_VALIDATION_RETRIES = 2

CATEGORIES = ("게임 소식", "게임 리뷰", "트렌드", "유출 검증")
SCENE_TYPES = (
    "key_art", "combat", "ui_system", "cutscene",
    "environment", "character", "irrelevant",
)
SLUG_RE = re.compile(r"^(?![0-9-]+$)[a-z0-9]+(-[a-z0-9]+)+$")


def schema_mode() -> str:
    mode = os.environ.get("METASPEC_SCHEMA_MODE", "enforce").strip().lower()
    return mode if mode in ("shadow", "enforce") else "enforce"


def load_schema() -> dict:
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


# --- JSON 스키마 미니 검증기 (표준 라이브러리만) -------------------------
# 이 저장소 스키마가 쓰는 부분집합만 지원한다: $ref($defs), type,
# enum, pattern, min/maxLength, minimum/maximum, required, properties,
# items, min/maxItems, uniqueItems. 새 키워드를 스키마에 넣으면 여기와
# TS 변환기(_article-schema.ts)를 함께 늘리고 픽스처로 증명한다.

def _resolve(schema: dict, root: dict) -> dict:
    while "$ref" in schema:
        ref = schema["$ref"]
        assert ref.startswith("#/$defs/"), f"지원하지 않는 $ref: {ref}"
        schema = root["$defs"][ref[len("#/$defs/"):]]
    return schema


def _type_ok(value, type_name: str) -> bool:
    if type_name == "object":
        return isinstance(value, dict)
    if type_name == "array":
        return isinstance(value, list)
    if type_name == "string":
        return isinstance(value, str)
    if type_name == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if type_name == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "null":
        return value is None
    return False


def validate_against(value, schema: dict, root: dict, path: str = "") -> list[str]:
    """위반 목록을 돌려준다. 비어 있으면 통과."""
    schema = _resolve(schema, root)
    errors: list[str] = []
    label = path or "(root)"
    if "not" in schema and not validate_against(value, schema["not"], root, path):
        errors.append(f"{label}: 금지 형식입니다: {value!r}")
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{label}: 허용값 {schema['enum']} 중 하나가 아닙니다: {value!r}")
        return errors
    type_name = schema.get("type")
    if type_name and not _type_ok(value, type_name):
        errors.append(f"{label}: 타입이 {type_name}이 아닙니다: {type(value).__name__}")
        return errors
    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"{label}: {len(value)}자로 최소 {schema['minLength']}자에 못 미칩니다")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            errors.append(f"{label}: {len(value)}자로 최대 {schema['maxLength']}자를 넘습니다")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"{label}: 형식 위반입니다: {value!r}")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            errors.append(f"{label}: {value}가 최소 {schema['minimum']}보다 작습니다")
        if "maximum" in schema and value > schema["maximum"]:
            errors.append(f"{label}: {value}가 최대 {schema['maximum']}보다 큽니다")
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"{label}: 항목 {len(value)}개로 최소 {schema['minItems']}개에 못 미칩니다")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            errors.append(f"{label}: 항목 {len(value)}개로 최대 {schema['maxItems']}개를 넘습니다")
        if schema.get("uniqueItems"):
            seen = [json.dumps(v, ensure_ascii=False, sort_keys=True) for v in value]
            if len(seen) != len(set(seen)):
                errors.append(f"{label}: 중복 항목이 있습니다")
        if "items" in schema:
            for i, item in enumerate(value):
                errors.extend(validate_against(item, schema["items"], root, f"{label}[{i}]"))
    if isinstance(value, dict):
        for field in schema.get("required", []):
            if field not in value or value[field] is None:
                errors.append(f"{label}.{field}: 필수 필드가 없습니다")
        for field, sub in (schema.get("properties") or {}).items():
            if field in value and value[field] is not None:
                errors.extend(validate_against(value[field], sub, root, f"{label}.{field}"))
    return errors


def validate_kind(kind: str, value) -> list[str]:
    """kind(candidate/articleMeta/imageTag/factCheckVerdict) 위반 목록."""
    root = load_schema()
    return validate_against(value, root["$defs"][kind], root, kind)


# --- Pydantic 모델 (수집기 환경) -----------------------------------------
# JSON 스키마 원본과 같은 규칙을 타입으로 선언한다. 규칙이 바뀌면
# 원본 JSON과 이 모델을 함께 고치고 픽스처 테스트로 일치를 증명한다.
try:
    from pydantic import BaseModel, Field, field_validator, model_validator

    Category = Literal["게임 소식", "게임 리뷰", "트렌드", "유출 검증"]

    class SourceRef(BaseModel):
        name: str = Field(min_length=1, max_length=80)
        url: str = Field(pattern=r"^https?://[^\s]+$", max_length=500)

    class Candidate(BaseModel):
        id: str = Field(min_length=1, max_length=64)
        title: str = Field(min_length=1, max_length=300)
        link: str = Field(pattern=r"^https?://[^\s]+$", max_length=1000)
        description: str = Field(default="", max_length=20000)
        image_urls: list[str] = Field(default_factory=list, max_length=16)
        pub_date: str = Field(default="", max_length=80)
        guid: str = Field(default="", max_length=500)
        source: Optional[str] = Field(default=None, min_length=1, max_length=80)

        @field_validator("image_urls")
        @classmethod
        def _image_urls_are_http(cls, urls: list[str]) -> list[str]:
            for url in urls:
                if not re.fullmatch(r"https?://[^\s]+", url or ""):
                    raise ValueError(f"이미지 URL 형식이 아닙니다: {url!r}")
            return urls

    class ArticleMeta(BaseModel):
        title: str = Field(min_length=5, max_length=140)
        description: str = Field(min_length=10, max_length=300)
        category: Category
        slug: str = Field(
            pattern=r"^[a-z0-9]+(-[a-z0-9]+)+$",
            min_length=5, max_length=90,
        )
        tags: list[str] = Field(min_length=3, max_length=6)
        game_title: str = Field(default="", max_length=120)
        format: Literal["brief", "longform"] = "longform"
        sources: list[SourceRef] = Field(default_factory=list, max_length=12)

        @field_validator("slug")
        @classmethod
        def _slug_not_numeric(cls, slug: str) -> str:
            # JSON 스키마 원본의 not 패턴과 동일. Pydantic 정규식은
            # lookahead를 지원하지 않아 검증기로 나눈다.
            if re.fullmatch(r"[0-9-]+", slug):
                raise ValueError(f"숫자만으로 된 슬러그는 금지합니다: {slug!r}")
            return slug

        @field_validator("tags")
        @classmethod
        def _tags_shape(cls, tags: list[str]) -> list[str]:
            for tag in tags:
                if not (1 <= len(tag) <= 40) or tag.startswith("#") or "\n" in tag:
                    raise ValueError(f"태그 형식 위반입니다: {tag!r}")
            if len(tags) != len(set(tags)):
                raise ValueError("태그가 중복됩니다")
            return tags

    class ImageSuitabilitySchema(BaseModel):
        article: int = Field(default=5, ge=1, le=10)
        hero: int = Field(default=5, ge=1, le=10)
        carousel: int = Field(default=5, ge=1, le=10)
        reels: int = Field(default=5, ge=1, le=10)

    class ImageTagSchema(BaseModel):
        index: int = Field(ge=0, le=63)
        scene_type: Literal[
            "key_art", "combat", "ui_system", "cutscene",
            "environment", "character", "irrelevant",
        ]
        caption_ko: str = Field(min_length=4, max_length=160)
        alt_ko: str = Field(min_length=4, max_length=160)
        quality_score: int = Field(ge=1, le=10)
        text_overlay: Literal["none", "low", "high"] = "none"
        watermark: bool = False
        suitability: ImageSuitabilitySchema = Field(
            default_factory=ImageSuitabilitySchema)
        source_name: Optional[str] = Field(default=None, min_length=1, max_length=80)
        url: Optional[str] = Field(
            default=None, pattern=r"^https?://[^\s]+$", max_length=1000)

    class FactCheckVerdict(BaseModel):
        verdict: Literal[
            "pass", "repaired", "kept_original", "skipped_no_risk", "blocked"]
        risks: list[str] = Field(default_factory=list, max_length=20)
        unsupported_claims: list[str] = Field(default_factory=list, max_length=20)
        checked_claims: int = Field(default=0, ge=0, le=10000)

        @model_validator(mode="after")
        def _risk_items_shape(self):
            for item in [*self.risks, *self.unsupported_claims]:
                if not (1 <= len(item) <= 300):
                    raise ValueError(f"위험 신호 형식 위반입니다: {item!r}")
            return self

    PYDANTIC_MODELS = {
        "candidate": Candidate,
        "articleMeta": ArticleMeta,
        "imageTag": ImageTagSchema,
        "factCheckVerdict": FactCheckVerdict,
    }
except ImportError:  # 빌드 환경: JSON 스키마 미니 검증기만 쓴다
    PYDANTIC_MODELS = {}


def validate_kind_pydantic(kind: str, value) -> list[str]:
    """Pydantic 모델 위반 목록. 모델이 없는 환경에서는 빈 목록이 아니라
    건너뜀을 알 수 있게 None을 돌려준다."""
    model = PYDANTIC_MODELS.get(kind)
    if model is None:
        return None
    try:
        model.model_validate(value)
        return []
    except Exception as exc:  # ValidationError 포함
        return [str(exc)]


# --- 결정적 정규화 (AI 재호출 없이 발행 전 위반 0) ----------------------

def normalize_slug(raw: str, fallback: str = "game-news-update") -> str:
    """영단어 슬러그로 정규화한다. fetch_and_parse.slugify_words와 같은 규칙."""
    def words(text: str) -> list[str]:
        ascii_text = unicodedata.normalize("NFKD", text or "")
        ascii_text = ascii_text.encode("ascii", "ignore").decode("ascii").lower()
        found = re.findall(r"[a-z0-9]+", ascii_text)
        return [w for w in found if not (len(w) >= 12 and any(c.isdigit() for c in w))]

    slug = "-".join(words(raw)[:9]).strip("-")
    if not slug or slug.replace("-", "").isdigit():
        slug = "-".join(words(fallback)[:9]).strip("-") or "game-news-update"
    if "-" not in slug:
        slug += "-update"
    return slug[:90].strip("-")


def normalize_tags(tags, fallbacks=()) -> list[str]:
    """태그를 3~6개·중복 없음·# 없음으로 정규화한다(공백은 허용)."""
    cleaned: list[str] = []
    for tag in list(tags or []) + list(fallbacks or []):
        value = re.sub(r"\s+", " ", str(tag or "")).strip().lstrip("#").strip()
        # 40자 넘는 태그는 중간을 자르지 않고 버린다. 부족분은 아래
        # 폴백 태그로 채운다.
        if value and len(value) <= 40 and value not in cleaned:
            cleaned.append(value)
        if len(cleaned) >= 6:
            break
    for filler in ("게임 데이터", "메타스펙"):
        if len(cleaned) >= 3:
            break
        if filler not in cleaned:
            cleaned.append(filler)
    return cleaned[:6]


def enforce_article_meta(meta: dict) -> tuple[dict, list[str]]:
    """메타를 정규화하고 (정규화본, 정규화 전 위반 목록)을 돌려준다.

    shadow 모드에서는 호출자가 정규화본을 버리고 위반만 기록한다.
    enforce 모드에서는 정규화본을 써서 슬러그·태그 위반이 발행 전에
    남지 않게 한다. 제목·설명·카테고리처럼 사실을 만들 수 없는 위반은
    정규화하지 않고 위반 목록에 그대로 남긴다.
    """
    before = validate_kind("articleMeta", meta)
    fixed = dict(meta or {})
    fixed["slug"] = normalize_slug(
        str(fixed.get("slug") or ""), str(fixed.get("game_title") or "game-news-update"))
    fixed["tags"] = normalize_tags(
        fixed.get("tags"), (fixed.get("game_title"), fixed.get("category")))
    if isinstance(fixed.get("title"), str):
        fixed["title"] = fixed["title"].strip()
    if isinstance(fixed.get("description"), str):
        fixed["description"] = fixed["description"].strip()
    return fixed, before


def shadow_compare(kind: str, values: list) -> dict:
    """기존 파싱 결과 목록과 스키마를 비교한 그림자 수치."""
    total = len(values)
    passed = sum(1 for v in values if not validate_kind(kind, v))
    return {
        "kind": kind, "total": total, "passed": passed,
        "agreement_rate": round(passed / total, 4) if total else 1.0,
    }
