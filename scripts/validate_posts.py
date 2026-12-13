"""프롬프트 규칙 게이트로 게시글을 검증한다.

사용법: python scripts/validate_posts.py [파일...] [--strict]
파일을 지정하면 해당 파일만, 없으면 전체를 검사한다.
--strict 또는 파일 지정 시 위반이 있으면 exit 1 (발행 차단).
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from post_rules import validate_markdown

args = [a for a in sys.argv[1:] if a != "--strict"]
strict = "--strict" in sys.argv or bool(args)
posts = [pathlib.Path(a) for a in args] or sorted(pathlib.Path("src/content/posts").glob("*.md"))
failed = []
for path in posts:
    errors = validate_markdown(path.read_text(encoding="utf-8", errors="replace"))
    if errors:
        failed.append(path.name)
        print(f"{path.name}: 위반 {len(errors)}건")
        for error in errors:
            print(f"  - {error}")
    else:
        print(f"{path.name}: 통과")
if failed:
    print(f"규칙 위반 {len(failed)}편: {', '.join(failed)}")
    if strict:
        sys.exit(1)
print(f"전체 {len(posts)}편 검수 완료")
