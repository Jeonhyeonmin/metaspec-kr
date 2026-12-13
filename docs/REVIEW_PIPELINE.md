# AI 기사 검토 파이프라인

자동 생성과 발행을 분리한다. AI가 만든 일반 기사는 운영자 검토를 거치기 전에는 사이트에 게시되지 않는다.

## 흐름

1. `update-content` 워크플로가 6시간마다 기사를 생성한다.
2. 일반 기사(게임 소식·게임 리뷰·트렌드)는 `content/drafts/pending-review/`에 `status: pending_review`로 저장되고, 검토 대기 PR이 자동으로 열린다. 이 폴더는 Astro 콘텐츠 컬렉션 밖이라 PR을 머지해도 사이트에 게시되지 않는다.
3. 예외: 유출 검증 기사는 카테고리가 `유출 검증`이고 원본 제목·요약에도 유출·루머 신호가 명시된 경우에만 `src/content/posts/`에 `status: published`로 저장되어 감지 즉시 자동 발행된다. 어느 한쪽 신호만 있으면 검토 대기로 보낸다.
4. 사이트는 `getPublishedPosts()`로 `published` 기사만 조회한다. `status`가 없는 기존 기사는 `published`로 간주되므로 기존 기사·URL·댓글·SEO는 그대로 유지된다.

## 초안 발행 방법 (운영자)

1. 검토 대기 PR에서 초안 내용을 확인하고 머지한다. (머지만으로는 게시되지 않는다.)
2. 발행할 파일을 `content/drafts/pending-review/`에서 `src/content/posts/`로 옮긴다.
3. frontmatter의 `status: pending_review`를 `status: published`로 바꾼다.
4. 별도 브랜치/PR로 머지하면 사이트에 게시된다.

## 필수 설정

검토 대기 PR 자동 생성을 위해 저장소 Settings → Actions → General → Workflow permissions에서 "Allow GitHub Actions to create and approve pull requests"가 켜져 있어야 한다.

## 검증

- `python -m unittest test_article_routing -v` (scripts 폴더에서 실행)
- `python scripts/validate_posts.py`
- `npm run build`
