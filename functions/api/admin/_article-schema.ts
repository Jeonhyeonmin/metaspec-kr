/* 2단계 Instructor 스키마 강제: 관리자 TypeScript 경로.
   원본은 src/data/article-schema.json 하나다. Python 수집기는 같은
   원본을 Pydantic으로(scripts/article_schema.py), 여기는 그 JSON을
   읽어 만든 Zod 스키마로 검증한다. 양쪽은
   scripts/fixtures/schema_cases.json 같은 픽스처로 검증한다
   (scripts/test_article_schema.py / .mjs).
   규칙을 바꿀 때는 JSON 원본만 고치고 픽스처 테스트를 통과시킨다. */
import { z } from "zod";
/* 원본: src/data/article-schema.json (생성 모듈, check_prompt_sync 검사).
   JSON import 속성 구문은 Pages 번들러가 파싱하지 못해 생성 모듈을 읽는다. */
import schemaJson from "./_article-schema-data.js";

const root: any = schemaJson as any;

/* 이 저장소 스키마가 쓰는 JSON 스키마 부분집합만 Zod로 바꾼다:
   $ref($defs), type, enum, pattern, not, min/maxLength,
   minimum/maximum, required, properties, items, min/maxItems,
   uniqueItems. 새 키워드를 원본에 넣으면 여기와 Python 미니
   검증기(scripts/article_schema.py)를 함께 늘린다. */
function toZod(schema: any): z.ZodTypeAny {
  if (schema?.$ref) {
    const name = String(schema.$ref).replace("#/$defs/", "");
    return toZod(root.$defs[name]);
  }
  if (Array.isArray(schema?.enum)) {
    return z.enum(schema.enum as [string, ...string[]]);
  }
  let base: z.ZodTypeAny;
  /* type 없이 pattern만 있는 스키마(not 패턴)는 문자열로 본다. */
  const typeName = schema?.type || (schema?.pattern ? "string" : undefined);
  switch (typeName) {
    case "string": {
      let s = z.string();
      if (schema.minLength != null) s = s.min(schema.minLength);
      if (schema.maxLength != null) s = s.max(schema.maxLength);
      if (schema.pattern) s = s.regex(new RegExp(schema.pattern));
      base = s;
      break;
    }
    case "integer": {
      let n = z.number().int();
      if (schema.minimum != null) n = n.min(schema.minimum);
      if (schema.maximum != null) n = n.max(schema.maximum);
      base = n;
      break;
    }
    case "number": {
      let n = z.number();
      if (schema.minimum != null) n = n.min(schema.minimum);
      if (schema.maximum != null) n = n.max(schema.maximum);
      base = n;
      break;
    }
    case "boolean":
      base = z.boolean();
      break;
    case "array": {
      let a = z.array(schema.items ? toZod(schema.items) : z.unknown());
      if (schema.minItems != null) a = a.min(schema.minItems);
      if (schema.maxItems != null) a = a.max(schema.maxItems);
      base = a;
      if (schema.uniqueItems) {
        base = (base as z.ZodArray<any>).refine(
          (items: unknown[]) => new Set(items.map((v) => JSON.stringify(v))).size === items.length,
          { message: "중복 항목이 있습니다" },
        );
      }
      break;
    }
    case "object": {
      const shape: Record<string, z.ZodTypeAny> = {};
      const required = new Set<string>(schema.required || []);
      for (const [field, sub] of Object.entries<any>(schema.properties || {})) {
        const fieldSchema = toZod(sub);
        shape[field] = required.has(field) ? fieldSchema : fieldSchema.optional();
      }
      /* additionalProperties: true 원본 그대로, 모르는 필드는 통과시킨다.
         기존 초안·후보 객체에 필드가 많아 여기서 막으면 후보가 죽는다. */
      base = z.object(shape).passthrough();
      break;
    }
    default:
      base = z.unknown();
  }
  if (schema?.not) {
    const forbidden = toZod(schema.not);
    base = base.refine((value: unknown) => !forbidden.safeParse(value).success, {
      message: "금지 형식입니다",
    });
  }
  return base;
}

export const candidateSchema = toZod(root.$defs.candidate);
export const articleMetaSchema = toZod(root.$defs.articleMeta);
export const imageTagSchema = toZod(root.$defs.imageTag);
export const factCheckVerdictSchema = toZod(root.$defs.factCheckVerdict);

export type SchemaKind = "candidate" | "articleMeta" | "imageTag" | "factCheckVerdict";

const SCHEMAS: Record<SchemaKind, z.ZodTypeAny> = {
  candidate: candidateSchema,
  articleMeta: articleMetaSchema,
  imageTag: imageTagSchema,
  factCheckVerdict: factCheckVerdictSchema,
};

/* 위반 목록을 돌려준다. 비어 있으면 통과. Python validate_kind와 같은 계약. */
export function validateKind(kind: SchemaKind, value: unknown): string[] {
  const result = SCHEMAS[kind].safeParse(value);
  if (result.success) return [];
  return result.error.issues.map(
    (issue) => `${kind}${issue.path.length ? "." + issue.path.join(".") : ""}: ${issue.message}`,
  );
}

export function schemaMode(env: any): "shadow" | "enforce" {
  const mode = String(env?.METASPEC_SCHEMA_MODE || "enforce").trim().toLowerCase();
  return mode === "shadow" ? "shadow" : "enforce";
}

/* 결정적 정규화. Python article_schema.normalize_slug/normalize_tags와
   같은 규칙이다. AI 재호출 없이 슬러그·태그 위반을 발행 전에 0으로 만든다. */
export function normalizeSlug(raw: string, fallback = "game-news-update"): string {
  const words = (text: string) =>
    (String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z0-9]+/g) || [])
      .filter((w) => !(w.length >= 12 && /\d/.test(w)));
  let slug = words(raw).slice(0, 9).join("-");
  if (!slug || /^\d+$/.test(slug.replace(/-/g, ""))) {
    slug = words(fallback).slice(0, 9).join("-") || "game-news-update";
  }
  if (!slug.includes("-")) slug += "-update";
  return slug.slice(0, 90).replace(/^-+|-+$/g, "");
}

export function normalizeTags(tags: unknown, fallbacks: unknown[] = []): string[] {
  const cleaned: string[] = [];
  for (const tag of [...(Array.isArray(tags) ? tags : []), ...fallbacks]) {
    const value = String(tag || "").replace(/\s+/g, " ").trim().replace(/^#+/, "").trim();
    /* 40자 넘는 태그는 중간을 자르지 않고 버린다. */
    if (value && value.length <= 40 && !cleaned.includes(value)) cleaned.push(value);
    if (cleaned.length >= 6) break;
  }
  for (const filler of ["게임 데이터", "메타스펙"]) {
    if (cleaned.length >= 3) break;
    if (!cleaned.includes(filler)) cleaned.push(filler);
  }
  return cleaned.slice(0, 6);
}

/* 메타를 정규화하고 정규화 전 위반을 함께 돌려준다.
   shadow 모드에서는 호출자가 정규화본을 버리고 위반만 기록한다. */
export function enforceArticleMeta(meta: any): { fixed: any; before: string[] } {
  const before = validateKind("articleMeta", meta);
  const fixed = { ...(meta || {}) };
  fixed.slug = normalizeSlug(String(fixed.slug || ""), String(fixed.game_title || "game-news-update"));
  fixed.tags = normalizeTags(fixed.tags, [fixed.game_title, fixed.category]);
  if (typeof fixed.title === "string") fixed.title = fixed.title.trim();
  if (typeof fixed.description === "string") fixed.description = fixed.description.trim();
  return { fixed, before };
}
