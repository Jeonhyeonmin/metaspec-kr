"""콘텐츠 워크플로 수집기 회귀 테스트.

2026-12-17 실패의 구조적 원인(앞 후보만 시도, 첫 리뷰 후보 차단 시
전체 중단, 편집 탈락을 인프라 실패로 처리, 초안 PR 중복 생성)을
고정한다. Gemini 호출은 전부 가짜로 대체한다.
"""

from __future__ import annotations

import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import fetch_and_parse as f


def make_article(**overrides) -> f.Article:
    data = {
        "title": "캡콤 프래그마타, 출시 227일 만에 누적 300만 장을 넘겼다",
        "description": "캡콤이 프래그마타 누적 판매 300만 장을 발표했다. 출시 이틀 만에 100만 장을 넘긴 뒤 세 번째 100만 장까지 약 227일이 걸려 초기 화제 이후 판매 속도가 어떻게 달라졌는지 수치로 확인한다.",
        "category": "게임 소식",
        "game_title": "프래그마타",
        "game_title_en": "Pragmata",
        "slug_en": "capcom-pragmata-sales",
        "tags": ["프래그마타"],
        "body_markdown": "본문이다.",
    }
    data.update(overrides)
    return f.Article(**data)



def fake_calendar_modules():
    """main()의 캘린더·스코어 수집(네트워크)을 테스트에서 끈다."""
    crawl = types.ModuleType("crawl_calendar")
    crawl.light_calendar_check = lambda: None
    scores = types.ModuleType("collect_metaspec_scores")
    scores.main = lambda *a, **k: None
    return {"crawl_calendar": crawl, "collect_metaspec_scores": scores}

class RepairArticleTest(unittest.TestCase):
    def test_repairs_format_violations_without_inventing_facts(self):
        candidates = [
            {"url": "https://cdn.example.com/a.jpg", "source_name": "캡콤 공식"},
            {"url": "https://other.example.com/b.jpg", "source_name": "스팀"},
        ]
        article = make_article(
            description="가" * 200,
            tags=["#프래그마타", "프래그마타", "캡콤", "판매량", "스팀", "신작", "분석", "데이터"],
            body_markdown=(
                "## 핵심 사실\n\n결론적으로 다양한 반응이 나왔다. "
                "[지어낸 링크](https://invented.example.com/x)를 봤다.\n\n"
                "![짧음](https://cdn.example.com/a.jpg)\n\n"
                "![지어낸 이미지 설명입니다](https://invented.example.com/y.jpg)\n\n"
                "## 독자 판단\n\n판매 속도를 지켜봐야 한다."
            ),
        )
        repaired = f.repair_article(
            article, candidates, {"https://capcom.example.com/news"}
        )
        self.assertLessEqual(len(repaired.description), 130)
        self.assertEqual(len(repaired.tags), 6)
        self.assertNotIn("결론적으로", repaired.body_markdown)
        self.assertNotIn("다양한", repaired.body_markdown)
        self.assertNotIn("invented.example.com", repaired.body_markdown)
        self.assertIn("이미지 출처: 캡콤 공식", repaired.body_markdown)
        self.assertIn("## 출처", repaired.body_markdown)
        self.assertIn("https://capcom.example.com/news", repaired.body_markdown)
        self.assertTrue(repaired.body_markdown.rstrip().endswith("?"))


class ExtractArticleTextTest(unittest.TestCase):
    def test_extracts_article_paragraphs_without_chrome(self):
        body = "개발사는 이번 업데이트에서 새로운 지역과 보스를 추가한다고 공식 발표했으며 적용 시점은 다음 달로 정해졌다."
        html_text = (
            "<html><body><nav><p>메뉴 항목이 길게 이어지는 내비게이션 문장입니다 여기를 누르세요</p></nav>"
            f"<article><p>{body}</p><p>{body} 후속 일정도 함께 공개됐다.</p></article>"
            "<footer><p>회사 소개와 약관 링크가 이어지는 푸터 문장입니다</p></footer></body></html>"
        )
        text = f.extract_article_text("https://example.com/news", html_text)
        self.assertIn("새로운 지역과 보스", text)
        self.assertNotIn("내비게이션", text)
        self.assertNotIn("푸터", text)

    def test_empty_html_returns_empty(self):
        self.assertEqual(f.extract_article_text("https://example.com/x", "<html><body></body></html>"), "")


class NewsFallbackTest(unittest.TestCase):
    def test_tries_next_candidates_until_created(self):
        candidates = [
            {"id": str(i), "title": f"뉴스 {i}", "link": f"https://example.com/{i}",
             "description": "설명", "pub_date": "", "image_urls": []}
            for i in range(4)
        ]
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": ""}
        probe = make_article()
        calls = {"gate": 0}

        def fake_gate(*args, **kwargs):
            calls["gate"] += 1
            if calls["gate"] <= 3:
                raise f.GateBlocked("게이트 차단")
            return make_article()

        with (
            mock.patch.object(f, "extract_article_text", return_value="원문 본문 " * 200),
            mock.patch.object(f, "generate_article", return_value=probe),
            mock.patch.object(f, "search_steam_app", return_value=(1, "https://cdn.example.com/cover.jpg")),
            mock.patch.object(f, "fetch_game_details", return_value={"website": "https://capcom.example.com"}),
            mock.patch.object(f, "fetch_og_image", return_value="https://other.example.com/og.jpg"),
            mock.patch.object(
                f,
                "collect_image_candidates",
                return_value=[
                    {"url": f"https://cdn.example.com/{i}.jpg", "source_name": "공식"}
                    for i in range(3)
                ]
                + [{"url": "https://other.example.com/og.jpg", "source_name": "외신"}],
            ),
            mock.patch.object(f, "generate_with_gate", side_effect=fake_gate),
            mock.patch.object(f, "edit_article", side_effect=lambda client, article, **kw: article),
            mock.patch.object(f, "fact_check_article", side_effect=lambda client, article, material, **kw: article),
            mock.patch.object(f, "is_duplicate_topic", return_value=False),
            mock.patch.object(f, "write_article", return_value=f.ROOT / "content/drafts/pending-review/x.md"),
            mock.patch.object(f, "save_processed"),
            mock.patch.object(f.time, "sleep"),
        ):
            created = f.create_news_articles(object(), processed, candidates)
        # 앞 3건이 막혀도 4번째 후보에서 만들어야 한다.
        self.assertEqual(created, 1)
        self.assertEqual(calls["gate"], 4)

    def test_all_gate_blocked_is_editorial_not_systemic(self):
        candidates = [
            {"id": "1", "title": "뉴스", "link": "https://example.com/1",
             "description": "설명", "pub_date": "", "image_urls": []}
        ]
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": ""}
        with (
            mock.patch.object(f, "extract_article_text", return_value="원문 본문 " * 200),
            mock.patch.object(f, "generate_article", return_value=make_article()),
            mock.patch.object(f, "search_steam_app", return_value=None),
            mock.patch.object(f, "fetch_og_image", return_value=None),
            mock.patch.object(f, "collect_image_candidates", return_value=[]),
        ):
            with self.assertRaises(f.GateBlocked):
                f.create_news_articles(object(), processed, candidates)


    def test_short_source_text_holds_without_generating(self):
        candidates = [{"id": "1", "title": "뉴스", "link": "https://example.com/1",
                       "description": "짧은 설명", "pub_date": "", "image_urls": []}]
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": ""}
        with (
            mock.patch.object(f, "extract_article_text", return_value="짧음"),
            mock.patch.object(f, "generate_article") as generate,
        ):
            with self.assertRaises(f.GateBlocked):
                f.create_news_articles(object(), processed, candidates)
        generate.assert_not_called()
        self.assertEqual(processed["news_ids"], [])


class MainExitCodeTest(unittest.TestCase):
    def _run_main(self, news_side_effect):
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": "2026-12-17"}
        item = {"id": "n1", "title": "뉴스", "link": "https://example.com",
                "description": "", "pub_date": "", "image_urls": []}
        with (
            mock.patch.object(f, "load_processed", return_value=processed),
            mock.patch.object(f, "merge_open_draft_processed", return_value=0),
            mock.patch.object(f, "fetch_steam_news", return_value=[item]),
            mock.patch.object(f, "fetch_external_news", return_value=[]),
            mock.patch.object(f, "create_news_articles", side_effect=news_side_effect),
            mock.patch.object(f, "fetch_featured_games", return_value=[]),
            mock.patch.object(f, "make_client", return_value=object()),
            mock.patch.object(f, "update_last_checked_if_needed"),
            mock.patch.dict(sys.modules, fake_calendar_modules()),
        ):
            return f.main()

    def test_editorial_rejection_exits_zero(self):
        self.assertEqual(self._run_main(f.GateBlocked("게이트 차단")), 0)

    def test_quota_exhaustion_exits_one_and_skips_review(self):
        self.assertEqual(self._run_main(f.QuotaExhausted("할당량")), 1)

    def test_review_gate_block_moves_to_next_candidate(self):
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": "2026-12-17"}
        games = [{"appid": 1, "name": "A"}, {"appid": 2, "name": "B"}]
        seen = []

        def fake_review(client, processed_arg, candidates):
            seen.append([g["appid"] for g in candidates])
            if candidates[0]["appid"] == 1:
                raise f.GateBlocked("차단", app_id=1)
            processed_arg["reviewed_app_ids"].append(2)
            return 1

        with (
            mock.patch.object(f, "load_processed", return_value=processed),
            mock.patch.object(f, "merge_open_draft_processed", return_value=0),
            mock.patch.object(f, "fetch_steam_news", return_value=[]),
            mock.patch.object(f, "fetch_external_news", return_value=[]),
            mock.patch.object(f, "fetch_featured_games", return_value=games),
            mock.patch.object(f, "create_review_articles", side_effect=fake_review),
            mock.patch.object(f, "make_client", return_value=object()),
            mock.patch.object(f, "update_last_checked_if_needed"),
            mock.patch.dict(sys.modules, fake_calendar_modules()),
        ):
            self.assertEqual(f.main(), 0)
        self.assertEqual(seen[0], [1, 2])
        self.assertEqual(seen[1], [2])


class ArticleFormatRetryTest(unittest.TestCase):
    def _client(self, texts):
        calls = {"n": 0, "prompts": []}

        class Models:
            def generate_content(self, model, contents, config):
                calls["prompts"].append(contents)
                text = texts[min(calls["n"], len(texts) - 1)]
                calls["n"] += 1
                return type("R", (), {"parsed": None, "text": text})()

        return type("C", (), {"models": Models()})(), calls

    def test_invalid_response_retries_with_correction(self):
        valid = make_article().model_dump_json()
        client, calls = self._client(['{"title": 1}', valid])
        with mock.patch.object(f.time, "sleep"):
            article = f.generate_article(client, "프롬프트")
        self.assertEqual(article.title, make_article().title)
        self.assertEqual(calls["n"], 2)
        self.assertIn("양식 교정 지시", calls["prompts"][1])

    def test_all_invalid_responses_raise_format_error(self):
        # 검증 실패 재시도는 최대 2회(2단계 스키마 강제). 처음 호출
        # 1회 + 재시도 2회 = 3회에서 멈추고, 재시도도 AI 사용량에 남는다.
        client, calls = self._client(['{"title": 1}'])
        usage_before = len(f.AI_USAGE_LOG)
        with mock.patch.object(f.time, "sleep"):
            with self.assertRaises(f.ArticleFormatError):
                f.generate_article(client, "프롬프트")
        self.assertEqual(calls["n"], 3)
        new_usage = f.AI_USAGE_LOG[usage_before:]
        self.assertEqual(len(new_usage), 3)
        self.assertTrue(all(not u["ok"] for u in new_usage))
        self.assertIn("검증 재시도 2/2", new_usage[-1]["error"])

    def test_review_format_error_moves_to_next_candidate(self):
        processed = {"news_ids": [], "reviewed_app_ids": [], "last_checked": "2026-12-17"}
        games = [{"appid": 1, "name": "A"}, {"appid": 2, "name": "B"}]
        seen = []

        def fake_review(client, processed_arg, candidates):
            seen.append([g["appid"] for g in candidates])
            if candidates[0]["appid"] == 1:
                raise f.ArticleFormatError("양식 탈락", app_id=1)
            processed_arg["reviewed_app_ids"].append(2)
            return 1

        with (
            mock.patch.object(f, "load_processed", return_value=processed),
            mock.patch.object(f, "merge_open_draft_processed", return_value=0),
            mock.patch.object(f, "fetch_steam_news", return_value=[]),
            mock.patch.object(f, "fetch_external_news", return_value=[]),
            mock.patch.object(f, "fetch_featured_games", return_value=games),
            mock.patch.object(f, "create_review_articles", side_effect=fake_review),
            mock.patch.object(f, "make_client", return_value=object()),
            mock.patch.object(f, "update_last_checked_if_needed"),
            mock.patch.dict(sys.modules, fake_calendar_modules()),
        ):
            self.assertEqual(f.main(), 0)
        self.assertEqual(seen, [[1, 2], [2]])


class DraftProcessedMergeTest(unittest.TestCase):
    def test_merges_open_draft_pr_history(self):
        processed = {"news_ids": ["a"], "reviewed_app_ids": [1], "last_checked": ""}
        pulls = [
            {"head": {"ref": "automation/drafts-123-1", "sha": "abc"}},
            {"head": {"ref": "feature/x", "sha": "def"}},
        ]

        def fake_fetch(url):
            if "pulls" in url:
                return pulls
            return {"news_ids": ["a", "b"], "reviewed_app_ids": [1, 2]}

        with mock.patch.object(f, "fetch_json", side_effect=fake_fetch):
            merged = f.merge_open_draft_processed(processed)
        self.assertEqual(merged, 2)
        self.assertEqual(processed["news_ids"], ["a", "b"])
        self.assertEqual(processed["reviewed_app_ids"], [1, 2])


if __name__ == "__main__":
    unittest.main()
