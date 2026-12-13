"""AI 기사 생성과 발행을 분리하는 라우팅 규칙.

기본값은 운영자 검토 대기(pending_review)다. 유출 검증 카테고리이면서
원본 제목/요약에도 유출 신호가 명시된 경우에만 즉시 발행(published)으로
분류한다. 어느 한쪽 신호만 있으면 검토 대기로 보내는 fail-safe 방식이다.
"""

from __future__ import annotations

from pathlib import Path

LEAK_CATEGORY = "유출 검증"
PENDING_REVIEW = "pending_review"
PUBLISHED = "published"

# 원본(생성 전) 텍스트에서 확인하는 유출 신호. AI가 생성한 본문은
# 신호로 쓰지 않는다. 생성물이 스스로를 발행 대상으로 만들 수 없게 하기 위함이다.
LEAK_SIGNALS = (
    "leak",
    "leaked",
    "rumor",
    "rumour",
    "datamine",
    "datamined",
    "유출",
    "루머",
)


def has_leak_signal(*source_texts: str) -> bool:
    """원본 제목/요약에 유출·루머 신호가 명시돼 있는지 확인한다."""
    haystack = " ".join(text or "" for text in source_texts).lower()
    return any(signal in haystack for signal in LEAK_SIGNALS)


def decide_publication(category: str, *source_texts: str) -> str:
    """기사 상태를 결정한다.

    유출 검증 카테고리 + 원본 유출 신호가 모두 있을 때만 즉시 발행하고,
    그 외 모든 AI 생성 기사는 운영자 검토 대기로 저장한다.
    """
    if category == LEAK_CATEGORY and has_leak_signal(*source_texts):
        return PUBLISHED
    return PENDING_REVIEW


def target_dir(status: str, posts_dir: Path, drafts_dir: Path) -> Path:
    """상태별 저장 위치. 검토 대기 초안은 Astro 콘텐츠 컬렉션 밖에 둔다."""
    if status == PUBLISHED:
        return posts_dir
    return drafts_dir
