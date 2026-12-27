"""AI 기사 자동 발행 라우팅 규칙.

2026-12-27 사용자 지시: 사람 승인 없이 바로 발행한다. 남긴 조건은
SEO 기본, 본문 3,000자 이상, 이미지 1장 이상 한국어 캡션·출처,
팩트체크 더블체크뿐이며 그 검사는 생성 경로에서 한다.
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
    """조건을 통과한 기사는 카테고리와 무관하게 바로 발행한다."""
    return PUBLISHED


def target_dir(status: str, posts_dir: Path, drafts_dir: Path) -> Path:
    """상태별 저장 위치. 검토 대기 초안은 Astro 콘텐츠 컬렉션 밖에 둔다."""
    if status == PUBLISHED:
        return posts_dir
    return drafts_dir
