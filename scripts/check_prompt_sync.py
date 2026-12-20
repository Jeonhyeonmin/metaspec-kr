"""편집 문서와 코드 프롬프트·게이트 상수의 동기화를 검사한다.

docs/ 문서가 원본이다. Pages Functions는 런타임에 문서를 읽을 수 없어
_definitions.ts에 규칙을 옮겨 적으므로, 핵심 문구가 문서와 코드 양쪽에
있는지 기계로 확인한다. 규칙을 바꿀 때 한쪽만 고치면 여기서 실패한다.

실행: python scripts/check_prompt_sync.py
"""

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]

# (문서 파일, 코드 파일들, 양쪽에 있어야 하는 핵심 문구)
CHECKS = [
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "최상위"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "길이와 구성 요소에 제한이 없다"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "데이터 위주"),
    ("docs/WRITING_PROMPT.md", ["scripts/fetch_and_parse.py"], "분석 설계"),
    ("docs/WRITING_PROMPT.md", ["scripts/fetch_and_parse.py"], "교차 출처"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "교차 출처"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "플레이 메모"),
    ("docs/RUMOR_PROMPT.md", ["scripts/post_rules.py", "functions/api/admin/_post-rules.ts"], "credibility_score"),
    ("docs/WRITING_PROMPT.md", ["scripts/post_rules.py", "functions/api/admin/_post-rules.ts"], "결론적으로"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_editorial-contract.js"], "breaking_news"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "Reported Claim"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "Critical Editor"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/quality-gate/_gate.ts"], "overall_score"),
    ("docs/RUMOR_PROMPT.md", ["functions/api/admin/agents/_runner.ts"], "최초 유포 출처"),
    ("docs/WRITING_PROMPT.md", ["scripts/fetch_and_parse.py"], "BREAKING_NEWS.md"),
    ("docs/WRITING_PROMPT.md", ["scripts/fetch_and_parse.py"], "REVIEW_BUYING_GUIDE.md"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "내부 표기"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "내부 표기"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/_article-contract.js"], "article-contract-v1"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/_article-contract.js"], "article-contract-v1"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts", "scripts/fetch_and_parse.py"], "독자·단독 표기는 다른 매체 보도를 인용하지 않고"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "할인 종료일은 출시일이 아니다"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "구독 서비스명만으로"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts", "scripts/fetch_and_parse.py"], "요약으로 뭉개지 않는다"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "있는 재료를 버리고 짧게 끝내는 것은 금지다"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts", "docs/EDITING_PROMPT.md", "docs/WRITING_PROMPT.md"], "80점 미만은 자동 게시하지 않는다"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "데이터를 근거로 게임을 비평하고 분석하는 전문 매체"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "게임 허브 대표 이미지는 기사 이미지와 독립적으로 공식 헤더 이미지만 쓴다"),
    ("docs/EDITORIAL_GUIDELINES.md", ["functions/api/admin/agents/_definitions.ts"], "시리즈 게임 표시명은 한 시리즈 안에서 언어를 통일한다"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "core_question"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_definitions.ts"], "metrics에는 확인된 경우에만 source와 asOf를 함께 적고, 모르면 지어내지 말고 비워 둔다."),
]

failed = []
for doc, code_files, phrase in CHECKS:
    doc_text = (ROOT / doc).read_text(encoding="utf-8")
    if phrase not in doc_text:
        failed.append(f"{doc}에 핵심 문구가 없습니다: {phrase}")
    for code_file in code_files:
        if phrase not in (ROOT / code_file).read_text(encoding="utf-8"):
            failed.append(f"{code_file}에 문서 핵심 문구가 반영되지 않았습니다: {phrase} ({doc})")

# 수집기가 문서를 실제로 읽는지, 조용히 삼키는 except가 없는지 확인한다.
fetch = (ROOT / "scripts/fetch_and_parse.py").read_text(encoding="utf-8")
for doc in ("EDITORIAL_GUIDELINES.md", "WRITING_PROMPT.md", "EDITING_PROMPT.md", "RUMOR_PROMPT.md"):
    if f'load_editorial_doc("{doc}")' not in fetch:
        failed.append(f"fetch_and_parse.py가 {doc}를 읽지 않습니다.")
if "pathlib.Path(\"docs/" in fetch:
    failed.append("fetch_and_parse.py에 상대 경로 문서 읽기가 남아 있습니다.")

if failed:
    print("\n".join(failed))
    sys.exit(1)
print("프롬프트 동기화 검사 통과")
