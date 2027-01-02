/* 생성 파일 — 직접 고치지 마세요.
   원본은 src/data/article-schema.json 하나입니다. 스키마를 바꿀 때는
   JSON을 고치고 이 파일을 다시 생성하세요. scripts/check_prompt_sync.py가
   JSON과 이 파일이 같은지 검사합니다.
   JSON import 속성 구문은 Cloudflare Pages의 wrangler/esbuild가
   파싱하지 못해 배포가 실패하므로, Functions는 이 생성 모듈을 읽습니다. */
const ARTICLE_SCHEMA = {
  "$defs": {
    "articleMeta": {
      "additionalProperties": true,
      "description": "발행 전 기사 메타데이터. 제목·슬러그·태그·카테고리·출처를 구조로 받는다. 본문 분량·이미지 같은 게이트 규칙은 post_rules가 담당하고 여기서 중복 강제하지 않는다.",
      "properties": {
        "category": {
          "$ref": "#/$defs/category"
        },
        "description": {
          "maxLength": 300,
          "minLength": 10,
          "type": "string"
        },
        "format": {
          "enum": [
            "brief",
            "longform"
          ],
          "type": "string"
        },
        "game_title": {
          "maxLength": 120,
          "type": "string"
        },
        "slug": {
          "$ref": "#/$defs/slug"
        },
        "sources": {
          "items": {
            "$ref": "#/$defs/sourceRef"
          },
          "maxItems": 12,
          "type": "array"
        },
        "tags": {
          "items": {
            "$ref": "#/$defs/tag"
          },
          "maxItems": 6,
          "minItems": 3,
          "type": "array",
          "uniqueItems": true
        },
        "title": {
          "maxLength": 140,
          "minLength": 5,
          "type": "string"
        }
      },
      "required": [
        "title",
        "description",
        "category",
        "slug",
        "tags"
      ],
      "type": "object"
    },
    "candidate": {
      "additionalProperties": true,
      "description": "수집 후보(RSS 항목). 구조가 깨진 후보는 AI 호출 전에 걸러 후보 전체가 죽지 않게 한다.",
      "properties": {
        "description": {
          "maxLength": 20000,
          "type": "string"
        },
        "guid": {
          "maxLength": 500,
          "type": "string"
        },
        "id": {
          "maxLength": 64,
          "minLength": 1,
          "type": "string"
        },
        "image_urls": {
          "items": {
            "pattern": "^https?://[^\\s]+$",
            "type": "string"
          },
          "maxItems": 16,
          "type": "array"
        },
        "link": {
          "maxLength": 1000,
          "pattern": "^https?://[^\\s]+$",
          "type": "string"
        },
        "pub_date": {
          "maxLength": 80,
          "type": "string"
        },
        "source": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        },
        "title": {
          "maxLength": 300,
          "minLength": 1,
          "type": "string"
        }
      },
      "required": [
        "id",
        "title",
        "link"
      ],
      "type": "object"
    },
    "category": {
      "enum": [
        "게임 소식",
        "게임 리뷰",
        "트렌드",
        "유출 검증"
      ],
      "type": "string"
    },
    "factCheckVerdict": {
      "additionalProperties": true,
      "description": "팩트체크 판정 기록. AI 호출 여부와 결과, 위험 신호를 구조로 남긴다.",
      "properties": {
        "checked_claims": {
          "maximum": 10000,
          "minimum": 0,
          "type": "integer"
        },
        "risks": {
          "items": {
            "maxLength": 300,
            "minLength": 1,
            "type": "string"
          },
          "maxItems": 20,
          "type": "array"
        },
        "unsupported_claims": {
          "items": {
            "maxLength": 300,
            "minLength": 1,
            "type": "string"
          },
          "maxItems": 20,
          "type": "array"
        },
        "verdict": {
          "enum": [
            "pass",
            "repaired",
            "kept_original",
            "skipped_no_risk",
            "blocked"
          ],
          "type": "string"
        }
      },
      "required": [
        "verdict",
        "risks"
      ],
      "type": "object"
    },
    "imageSuitability": {
      "additionalProperties": true,
      "properties": {
        "article": {
          "maximum": 10,
          "minimum": 1,
          "type": "integer"
        },
        "carousel": {
          "maximum": 10,
          "minimum": 1,
          "type": "integer"
        },
        "hero": {
          "maximum": 10,
          "minimum": 1,
          "type": "integer"
        },
        "reels": {
          "maximum": 10,
          "minimum": 1,
          "type": "integer"
        }
      },
      "type": "object"
    },
    "imageTag": {
      "additionalProperties": true,
      "description": "VLM 이미지 태그 하나. 캡션·alt·출처가 비면 그 이미지만 버리고 후보 전체를 죽이지 않는다.",
      "properties": {
        "alt_ko": {
          "maxLength": 160,
          "minLength": 4,
          "type": "string"
        },
        "caption_ko": {
          "maxLength": 160,
          "minLength": 4,
          "type": "string"
        },
        "index": {
          "maximum": 63,
          "minimum": 0,
          "type": "integer"
        },
        "quality_score": {
          "maximum": 10,
          "minimum": 1,
          "type": "integer"
        },
        "scene_type": {
          "enum": [
            "key_art",
            "combat",
            "ui_system",
            "cutscene",
            "environment",
            "character",
            "irrelevant"
          ],
          "type": "string"
        },
        "source_name": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        },
        "suitability": {
          "$ref": "#/$defs/imageSuitability"
        },
        "text_overlay": {
          "enum": [
            "none",
            "low",
            "high"
          ],
          "type": "string"
        },
        "url": {
          "maxLength": 1000,
          "pattern": "^https?://[^\\s]+$",
          "type": "string"
        },
        "watermark": {
          "type": "boolean"
        }
      },
      "required": [
        "index",
        "scene_type",
        "caption_ko",
        "alt_ko",
        "quality_score"
      ],
      "type": "object"
    },
    "slug": {
      "type": "string",
      "description": "영단어를 하이픈으로 이은 URL 슬러그. 숫자만·해시·앱 ID 슬러그 금지(unique_english_slug와 동일 규칙).",
      "pattern": "^[a-z0-9]+(-[a-z0-9]+)+$",
      "not": {
        "pattern": "^[0-9-]+$"
      },
      "minLength": 5,
      "maxLength": 90
    },
    "sourceRef": {
      "additionalProperties": true,
      "description": "출처 하나. 이름과 실제 URL을 함께 구조로 받는다.",
      "properties": {
        "name": {
          "maxLength": 80,
          "minLength": 1,
          "type": "string"
        },
        "url": {
          "maxLength": 500,
          "pattern": "^https?://[^\\s]+$",
          "type": "string"
        }
      },
      "required": [
        "name",
        "url"
      ],
      "type": "object"
    },
    "tag": {
      "description": "태그 하나. 공백은 허용한다(기존 발행 기사 태그 다수가 공백 포함). 앞 #과 줄바꿈은 금지.",
      "maxLength": 40,
      "minLength": 1,
      "pattern": "^[^#\\r\\n][^\\r\\n]*$",
      "type": "string"
    }
  },
  "$id": "metaspec/article-schema",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "description": "Python 수집기(Pydantic, scripts/article_schema.py)와 관리자 TypeScript(Zod, functions/api/admin/_article-schema.ts)가 함께 읽는 단일 원본이다. 규칙을 바꿀 때는 이 파일만 고치고 양쪽 픽스처 테스트(scripts/fixtures/schema_cases.json)를 통과시킨다. 프롬프트로 부탁하지 않고 구조로 강제하기 위한 스키마다.",
  "title": "메타스펙 기사 구조 스키마 원본"
};
export default ARTICLE_SCHEMA;
