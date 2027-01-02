"""2단계 스키마 픽스처 테스트.

같은 픽스처(scripts/fixtures/schema_cases.json)를 JSON 스키마 미니
검증기와 Pydantic 모델 양쪽으로 검증한다. 관리자 TypeScript 쪽은
scripts/test_article_schema.mjs가 같은 픽스처를 Zod로 검증한다.
validate_posts.py 경유로 빌드에서도 돈다(pydantic 없으면 미니
검증기만으로 돌고, 수집기 환경에서는 양쪽 일치를 함께 본다).
"""
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import article_schema as s  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]


class SchemaFixtureTest(unittest.TestCase):
    def test_fixtures_json_schema(self):
        data = json.loads(
            (ROOT / "scripts/fixtures/schema_cases.json").read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(data["cases"]), 15)
        for case in data["cases"]:
            errors = s.validate_kind(case["kind"], case["value"])
            self.assertEqual(
                not errors, case["expect"],
                f"{case['name']}: expect={case['expect']} errors={errors}")

    def test_fixtures_pydantic_agrees(self):
        if not s.PYDANTIC_MODELS:
            self.skipTest("pydantic 없는 환경(빌드)에서는 미니 검증기만 검증")
        data = json.loads(
            (ROOT / "scripts/fixtures/schema_cases.json").read_text(encoding="utf-8"))
        for case in data["cases"]:
            errors = s.validate_kind_pydantic(case["kind"], case["value"])
            self.assertEqual(
                not errors, case["expect"],
                f"{case['name']}: pydantic expect={case['expect']} errors={errors}")

    def test_enforce_normalizes_slug_and_tags_to_zero_violations(self):
        meta = {
            "title": "데드락 신규 모드 공개 소식",
            "description": "데드락 신규 모드가 공개됐다. 일정을 정리한다.",
            "category": "게임 소식",
            "slug": "데드락 신규 모드!!",
            "tags": ["#데드락", "데드락", "Deadlock", "Valve", "a", "b", "c", "d"],
            "game_title": "Deadlock",
        }
        fixed, before = s.enforce_article_meta(meta)
        self.assertTrue(before, "정규화 전 위반이 기록돼야 한다")
        self.assertEqual(s.validate_kind("articleMeta", fixed), [])
        self.assertRegex(fixed["slug"], s.SLUG_RE)
        self.assertTrue(3 <= len(fixed["tags"]) <= 6)
        self.assertEqual(len(fixed["tags"]), len(set(fixed["tags"])))

    def test_retry_cap_is_two(self):
        self.assertEqual(s.MAX_VALIDATION_RETRIES, 2)

    def test_shadow_compare_counts(self):
        good = {"id": "1", "title": "제목", "link": "https://example.com/a"}
        bad = {"id": "2", "title": "제목"}
        result = s.shadow_compare("candidate", [good, bad])
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["passed"], 1)
        self.assertEqual(result["agreement_rate"], 0.5)


if __name__ == "__main__":
    unittest.main()
