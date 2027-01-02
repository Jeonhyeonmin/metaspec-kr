"""발행 기사와 검토 대기 초안을 검사한다.

- 기존 발행 기사(editorialGate 표시 없음): URL·SEO 보존을 위해
  상태·필수 필드만 강제하고, post_rules 위반은 경고로만 출력한다.
  소급 적용으로 빌드를 깨지 않기 위함이다.
- 검토 대기 초안과 editorialGate 표시가 있는 신규 기사:
  scripts/post_rules.py 기계 검증 게이트를 엄격히 적용해 위반 시 실패한다.
"""

import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from post_rules import GATE_VERSION, validate_article  # noqa: E402

# 1단계 게이트 회귀 픽스처: 과거 실패 사례가 다시 통과하면 여기서 막는다.
# 워크플로 파일 푸시가 GitHub 앱 Workflows 권한으로 막힐 수 있어,
# 기존 워크플로가 이미 부르는 이 검증 명령 안에서 함께 돈다.
# 2단계 스키마 픽스처도 같은 이유로 여기서 돈다. 빌드 환경에
# pydantic이 없어도 JSON 스키마 미니 검증기로 검증된다.
import subprocess as _sp
for _test in ("test_gate_regressions.py", "test_post_rules.py", "test_article_schema.py"):
    _r = _sp.run(
        [sys.executable, "-m", "unittest", _test[:-3]]
        if _test in ("test_post_rules.py", "test_article_schema.py")
        else [sys.executable, str(pathlib.Path(__file__).parent / _test)],
        cwd=str(pathlib.Path(__file__).parent),
    )
    if _r.returncode != 0:
        print(f"게이트 테스트 실패로 검증을 중단합니다: {_test}")
        sys.exit(1)

groups = [
    (sorted(pathlib.Path("src/content/posts").glob("*.md")), "published"),
    (sorted(pathlib.Path("content/drafts/pending-review").glob("*.md")), "pending_review"),
]


def frontmatter_value(text: str, field: str) -> str:
    match = re.search(rf'^{field}:\s*"?([^"\n]+)"?\s*$', text, re.MULTILINE)
    return match.group(1).strip() if match else ""


def frontmatter_tags(text: str) -> list[str]:
    match = re.search(r"^tags:\s*\[(.*)\]\s*$", text, re.MULTILINE)
    if not match:
        return []
    return [tag.strip().strip("\"'") for tag in match.group(1).split(",") if tag.strip()]


failed = []
total = 0
for posts, expected_status in groups:
    for path in posts:
        total += 1
        text = path.read_text(encoding="utf-8", errors="replace")
        body = text.split("---", 2)[-1] if text.startswith("---") else text
        status_value = frontmatter_value(text, "status") or "published"
        if status_value != expected_status:
            print(f"{path}: status={status_value} (기대값 {expected_status})")
            failed.append(str(path))
            continue
        desc = frontmatter_value(text, "description")
        if desc and len(desc) > 135:
            print(f"{path}: 경고 description {len(desc)}자 (135자 초과, 기준 110~130자)")
        for field in ("title", "pubDate", "description", "category"):
            if not frontmatter_value(text, field):
                print(f"{path}: 필수 필드 없음 {field}")
                failed.append(str(path))

        rumor = None
        if frontmatter_value(text, "category") == "유출 검증":
            score = frontmatter_value(text, "credibility_score")
            rumor = {
                "evidence_level": frontmatter_value(text, "evidence_level"),
                "verification_status": frontmatter_value(text, "verification_status"),
                "credibility_score": int(score) if score.isdigit() else None,
                "leaker_name": frontmatter_value(text, "leaker_name"),
                "claim_summary": frontmatter_value(text, "claim_summary"),
            }
        result = validate_article(
            category=frontmatter_value(text, "category"),
            title=frontmatter_value(text, "title"),
            body=body,
            description=frontmatter_value(text, "description"),
            tags=frontmatter_tags(text),
            cover_image=frontmatter_value(text, "coverImage") or None,
            # 플레이 메모 여부는 파일에 기록되지 않으므로 1인칭 검사는
            # 생성 단계 게이트가 담당하고, 여기서는 적용하지 않는다.
            play_memo=True,
            rumor=rumor,
            article_format=frontmatter_value(text, "format") or None,
            subject=frontmatter_value(text, "gameTitle"),
        )
        strict = (
            expected_status == "pending_review"
            or frontmatter_value(text, "editorialGate") == GATE_VERSION
        )
        if result.ok:
            print(f"{path}: 게이트 통과 {result.stats}")
        elif strict:
            print(f"{path}: 게이트 위반\n{result.describe()}")
            failed.append(str(path))
        else:
            print(f"{path}: 기존 기사 게이트 경고(소급 적용 안 함) {len(result.violations)}건")
            for violation in result.violations:
                print(f"  - [{violation.code}] {violation.message}")

if failed:
    print("품질 기준 미달:", ", ".join(failed))
    sys.exit(1)
print(f"전체 {total}편 검수 통과")
