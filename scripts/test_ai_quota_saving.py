"""AI 한도 절약 구조 회귀 테스트.

본문만 헬륨 HIGH, 가벼운 작업은 경량 모델, 팩트체크는 문제
신호가 있을 때만, 429 모델은 다음 슬롯까지 쿨다운을 고정한다.
"""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fetch_and_parse as f


def make_article(**overrides) -> f.Article:
    data = {
        "title": "프래그마타 누적 판매 300만 장",
        "description": "캡콤이 누적 판매 300만 장을 발표했다.",
        "category": "게임 소식",
        "game_title": "프래그마타",
        "game_title_en": "Pragmata",
        "slug_en": "capcom-pragmata-sales",
        "tags": ["프래그마타"],
        "body_markdown": "누적 판매는 300만 장이다.",
    }
    data.update(overrides)
    return f.Article(**data)


class ModelRoutingTest(unittest.TestCase):
    def setUp(self):
        f.QUOTA_DEAD_MODELS.clear()
        f.QUOTA_COOLDOWNS.clear()

    def test_light_models_exclude_helium(self):
        self.assertNotIn("gemini-helium", f.LIGHT_MODELS)
        self.assertEqual(f.WRITING_MODELS[0], "gemini-helium")
        self.assertLessEqual(f.MAX_NEWS_CANDIDATES_PER_RUN, 5)

    def test_cooldown_restores_and_expires(self):
        future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
        past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        processed = {"quota_cooldowns": {"gemini-helium": future, "gemini-3.8-flash": past}}
        f.restore_quota_cooldowns(processed)
        self.assertIn("gemini-helium", f.QUOTA_DEAD_MODELS)
        self.assertNotIn("gemini-3.8-flash", f.QUOTA_DEAD_MODELS)
        self.assertEqual(list(processed["quota_cooldowns"]), ["gemini-helium"])

    def test_all_cooldown_raises_without_call(self):
        f.QUOTA_DEAD_MODELS.update(f.LIGHT_MODELS)
        client = mock.Mock()
        with self.assertRaises(f.QuotaExhausted):
            f.generate_article(client, "프롬프트", fast=True, stage="python_identify")
        client.models.generate_content.assert_not_called()


class FactCheckRiskTest(unittest.TestCase):
    def test_no_risk_skips_ai_call(self):
        article = make_article()
        with mock.patch.object(f, "generate_article") as generate:
            result = f.fact_check_article(
                object(), article, "누적 판매 300만 장을 발표했다.",
                candidates=[], source_urls=set(),
            )
        self.assertIs(result, article)
        generate.assert_not_called()

    def test_missing_numbers_trigger_light_fact_check(self):
        article = make_article(
            body_markdown="판매 300만 장, 매출 450억 원, 동접 12만 명, 평점 92점이다.",
        )
        risks = f._fact_check_risks(article, "누적 판매 300만 장을 발표했다.")
        self.assertTrue(risks)


if __name__ == "__main__":
    unittest.main()
