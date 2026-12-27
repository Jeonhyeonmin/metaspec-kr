import unittest
from pathlib import Path

from article_routing import (
    PUBLISHED,
    PUBLISHED,
    decide_publication,
    has_leak_signal,
    target_dir,
)


class DecidePublicationTest(unittest.TestCase):
    def test_general_news_is_published(self):
        self.assertEqual(
            decide_publication('게임 소식', 'New update announced'),
            PUBLISHED,
        )

    def test_review_is_published(self):
        self.assertEqual(decide_publication('게임 리뷰', 'Review'), PUBLISHED)

    def test_trend_is_published(self):
        self.assertEqual(decide_publication('트렌드', 'Sale trend'), PUBLISHED)

    def test_leak_with_source_signal_is_published(self):
        # 유출 기사도 조건 통과 시 바로 발행한다(2026-12-27 지시).
        self.assertEqual(
            decide_publication('유출 검증', 'Unannounced game leaked online'),
            PUBLISHED,
        )
        self.assertEqual(
            decide_publication('유출 검증', '신작 정보 유출'),
            PUBLISHED,
        )

    def test_leak_category_without_source_signal_is_published(self):
        # 카테고리와 무관하게 발행 상태다.
        self.assertEqual(
            decide_publication('유출 검증', 'Official announcement'),
            PUBLISHED,
        )

    def test_leak_signal_without_leak_category_is_published(self):
        self.assertEqual(
            decide_publication('게임 소식', 'Rumor roundup'),
            PUBLISHED,
        )

    def test_has_leak_signal(self):
        self.assertTrue(has_leak_signal('Datamined files'))
        self.assertFalse(has_leak_signal('Official trailer'))
        self.assertFalse(has_leak_signal('', ''))

    def test_target_dir(self):
        posts = Path('src/content/posts')
        drafts = Path('content/drafts/pending-review')
        self.assertEqual(target_dir(PUBLISHED, posts, drafts), posts)
        self.assertEqual(target_dir('pending_review', posts, drafts), drafts)


if __name__ == '__main__':
    unittest.main()
