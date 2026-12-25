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
    ("docs/ARTICLE_LENGTH_DENSITY.md", ["functions/api/admin/agents/_definitions.ts", "scripts/fetch_and_parse.py"], "3,000~5,000자"),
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
# Master Editorial v3.0 전문이 수집기와 Functions 양쪽에 원문 그대로 들어갔는지 검사한다.
import json as _json
_master_doc = (ROOT / "docs/MASTER_EDITORIAL_SEO_V3.md").read_text(encoding="utf-8")
_master_ts = (ROOT / "functions/api/admin/agents/_master-editorial-v3.ts").read_text(encoding="utf-8")
if _json.dumps(_master_doc, ensure_ascii=False) not in _master_ts:
    failed.append("_master-editorial-v3.ts가 MASTER_EDITORIAL_SEO_V3.md 전문 원문과 다릅니다.")
_definitions = (ROOT / "functions/api/admin/agents/_definitions.ts").read_text(encoding="utf-8")
if _definitions.count("MASTER_EDITORIAL + LENGTH_DENSITY") < 3:
    failed.append("_definitions.ts 기획·작성·편집 단계에 MASTER_EDITORIAL 주입이 없습니다.")
if 'load_editorial_doc("MASTER_EDITORIAL_SEO_V3.md")' not in fetch:
    failed.append("fetch_and_parse.py가 MASTER_EDITORIAL_SEO_V3.md를 읽지 않습니다.")
_length_doc = (ROOT / "docs/ARTICLE_LENGTH_DENSITY.md").read_text(encoding="utf-8")
_length_ts = (ROOT / "functions/api/admin/agents/_article-length-density.ts").read_text(encoding="utf-8")
if _json.dumps(_length_doc, ensure_ascii=False) not in _length_ts:
    failed.append("_article-length-density.ts가 ARTICLE_LENGTH_DENSITY.md 전문 원문과 다릅니다.")
if _definitions.count("MASTER_EDITORIAL + LENGTH_DENSITY") < 3:
    failed.append("_definitions.ts 기획·작성·편집 단계에 분량 규칙 주입이 없습니다.")
if fetch.count('load_editorial_doc("ARTICLE_LENGTH_DENSITY.md")') < 2:
    failed.append("fetch_and_parse.py 생성·교정 경로가 ARTICLE_LENGTH_DENSITY.md를 읽지 않습니다.")
for _phrase in ("모든 기사에 동일한 글 구조를 강제하지 않는다", "게임 뉴스 최신 사실과 공식 발표 중심", "심층 분석 데이터, 비교, 원인 분석 중심", "리뷰 실제 플레이 경험과 평가 중심", "루머 출처 검증과 신뢰도 판단 중심", "산업 분석 시장, 기업, 사업 구조 중심"):
    if _phrase not in _master_doc:
        failed.append(f"MASTER_EDITORIAL_SEO_V3.md에 핵심 문구가 없습니다: {_phrase}")

for doc in ("EDITORIAL_GUIDELINES.md", "WRITING_PROMPT.md", "EDITING_PROMPT.md", "RUMOR_PROMPT.md"):
    if f'load_editorial_doc("{doc}")' not in fetch:
        failed.append(f"fetch_and_parse.py가 {doc}를 읽지 않습니다.")
if "pathlib.Path(\"docs/" in fetch:
    failed.append("fetch_and_parse.py에 상대 경로 문서 읽기가 남아 있습니다.")

# editorial-policy.json이 단일 원본이고 Functions 생성 모듈은 그 사본이다.
# JSON import 속성 구문은 Pages wrangler/esbuild가 파싱하지 못하므로 금지한다.
_policy = _json.loads((ROOT / "src/data/editorial-policy.json").read_text(encoding="utf-8"))
_policy_js = (ROOT / "functions/api/admin/_editorial-policy.js").read_text(encoding="utf-8")
_policy_body = _policy_js.split("const EDITORIAL_POLICY = ", 1)[1].rsplit(";\nexport default", 1)[0]
if _json.loads(_policy_body) != _policy:
    failed.append("_editorial-policy.js가 src/data/editorial-policy.json과 다릅니다. JSON을 고친 뒤 생성 모듈을 다시 만드세요.")
import re as _re
for _f in (ROOT / "functions").rglob("*"):
    if _f.suffix in (".js", ".ts") and _re.search(r'import\s+[^;]*\bwith\s*\{', _f.read_text(encoding="utf-8")):
        failed.append(f"{_f.relative_to(ROOT)}에 JSON import 속성 구문이 있습니다. Pages 번들러가 파싱하지 못합니다.")

if failed:
    print("\n".join(failed))
    sys.exit(1)
print("프롬프트 동기화 검사 통과")
