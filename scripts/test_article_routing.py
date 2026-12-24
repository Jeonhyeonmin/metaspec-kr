import unittest
from pathlib import Path

from article_routing import (
    PENDING_REVIEW,
    PUBLISHED,
    decide_publication,
    has_leak_signal,
    target_dir,
)


class DecidePublicationTest(unittest.TestCase):
    def test_general_news_is_pending_review(self):
        self.assertEqual(
            decide_publication('게임 소식', 'New update announced'),
            PENDING_REVIEW,
        )

    def test_review_is_pending_review(self):
        self.assertEqual(decide_publication('게임 리뷰', 'Review'), PENDING_REVIEW)

    def test_trend_is_pending_review(self):
        self.assertEqual(decide_publication('트렌드', 'Sale trend'), PENDING_REVIEW)

    def test_leak_with_source_signal_is_pending_review(self):
        # 유출 기사도 자동 발행하지 않는다. 사람 승인이 필요하다.
        self.assertEqual(
            decide_publication('유출 검증', 'Unannounced game leaked online'),
            PENDING_REVIEW,
        )
        self.assertEqual(
            decide_publication('유출 검증', '신작 정보 유출'),
            PENDING_REVIEW,
        )

    def test_leak_category_without_source_signal_is_pending_review(self):
        # fail-safe: 원본에 유출 신호가 없으면 즉시 발행하지 않는다.
        self.assertEqual(
            decide_publication('유출 검증', 'Official announcement'),
            PENDING_REVIEW,
        )

    def test_leak_signal_without_leak_category_is_pending_review(self):
        self.assertEqual(
            decide_publication('게임 소식', 'Rumor roundup'),
            PENDING_REVIEW,
        )

    def test_has_leak_signal(self):
        self.assertTrue(has_leak_signal('Datamined files'))
        self.assertFalse(has_leak_signal('Official trailer'))
        self.assertFalse(has_leak_signal('', ''))

    def test_target_dir(self):
        posts = Path('src/content/posts')
        drafts = Path('content/drafts/pending-review')
        self.assertEqual(target_dir(PUBLISHED, posts, drafts), posts)
        self.assertEqual(target_dir(PENDING_REVIEW, posts, drafts), drafts)


if __name__ == '__main__':
    unittest.main()
