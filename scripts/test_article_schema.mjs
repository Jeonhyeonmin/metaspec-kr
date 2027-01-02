/* 2단계 스키마 픽스처 테스트 (관리자 TypeScript/Zod 쪽).
   Python 쪽 scripts/test_article_schema.py와 같은 픽스처를 쓴다.
   양쪽이 같은 JSON 스키마 원본(src/data/article-schema.json)을
   읽으므로, 한쪽만 규칙이 바뀌면 여기서 깨진다. */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { enforceArticleMeta, normalizeSlug, normalizeTags, validateKind } from "../functions/api/admin/_article-schema.ts";

const data = JSON.parse(readFileSync(new URL("./fixtures/schema_cases.json", import.meta.url), "utf-8"));
assert.ok(data.cases.length >= 15, "픽스처가 15건 이상이어야 한다");
for (const testCase of data.cases) {
  const errors = validateKind(testCase.kind, testCase.value);
  assert.equal(errors.length === 0, testCase.expect, `${testCase.name}: expect=${testCase.expect} errors=${errors.join(" | ")}`);
}

/* 결정적 정규화 뒤에는 슬러그·태그 위반이 남지 않는다 (Python과 동일). */
const meta = {
  title: "데드락 신규 모드 공개 소식",
  description: "데드락 신규 모드가 공개됐다. 일정을 정리한다.",
  category: "게임 소식",
  slug: "데드락 신규 모드!!",
  tags: ["#데드락", "데드락", "Deadlock", "Valve", "a", "b", "c", "d"],
  game_title: "Deadlock",
};
const { fixed, before } = enforceArticleMeta(meta);
assert.ok(before.length > 0, "정규화 전 위반이 기록돼야 한다");
assert.deepEqual(validateKind("articleMeta", fixed), []);
assert.equal(normalizeSlug("12345 67890", "Deadlock update"), "deadlock-update");
assert.deepEqual(normalizeTags(["#a", "a", "b"], ["c"]), ["a", "b", "c"]);

console.log(`article schema ok (${data.cases.length} cases)`);
