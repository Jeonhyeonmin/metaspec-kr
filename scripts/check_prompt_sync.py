"""편집 문서와 코드 프롬프트·게이트 상수의 동기화를 검사한다.

docs/ 문서가 원본이다. Pages Functions는 런타임에 문서를 읽을 수 없어
있는지 기계로 확인한다. 규칙을 바꿀 때 한쪽만 고치면 여기서 실패한다.

실행: python scripts/check_prompt_sync.py
"""

import pathlib
import sys
import json as _json

ROOT = pathlib.Path(__file__).resolve().parents[1]

# (문서 파일, 코드 파일들, 양쪽에 있어야 하는 핵심 문구)
# 2026-12-25: 문서 전문 주입을 제거했다. 수집기·관리자 프롬프트는
# 짧은 기준 지시만 쓰므로, 문서와 코드의 문구 동기화는 검사하지 않는다.
# 아래는 게이트·계약 상수처럼 코드끼리 맞아야 하는 것만 남긴다.
CHECKS = [
    ("docs/RUMOR_PROMPT.md", ["scripts/post_rules.py", "functions/api/admin/_post-rules.ts"], "credibility_score"),
    ("docs/WRITING_PROMPT.md", ["scripts/post_rules.py", "functions/api/admin/_post-rules.ts"], "결론적으로"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/agents/_editorial-contract.js"], "breaking_news"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/quality-gate/_gate.ts"], "overall_score"),
    ("docs/WRITING_PROMPT.md", ["functions/api/admin/_article-contract.js"], "article-contract-v1"),
    ("docs/EDITING_PROMPT.md", ["functions/api/admin/_article-contract.js"], "article-contract-v1"),
]

failed = []
for doc, code_files, phrase in CHECKS:
    doc_text = (ROOT / doc).read_text(encoding="utf-8")
    if phrase not in doc_text:
        failed.append(f"{doc}에 핵심 문구가 없습니다: {phrase}")
    for code_file in code_files:
        if phrase not in (ROOT / code_file).read_text(encoding="utf-8"):
            failed.append(f"{code_file}에 문서 핵심 문구가 반영되지 않았습니다: {phrase} ({doc})")

# editorial-policy.json이 단일 원본이고 Functions 생성 모듈은 그 사본이다.
# JSON import 속성 구문은 Pages wrangler/esbuild가 파싱하지 못하므로 금지한다.
_policy = _json.loads((ROOT / "src/data/editorial-policy.json").read_text(encoding="utf-8"))
_policy_js = (ROOT / "functions/api/admin/_editorial-policy.js").read_text(encoding="utf-8")
_policy_body = _policy_js.split("const EDITORIAL_POLICY = ", 1)[1].rsplit(";\nexport default", 1)[0]
if _json.loads(_policy_body) != _policy:
    failed.append("_editorial-policy.js가 src/data/editorial-policy.json과 다릅니다. JSON을 고친 뒤 생성 모듈을 다시 만드세요.")

# article-schema.json이 단일 원본이고 Functions 생성 모듈은 그 사본이다.
# Python(Pydantic)과 관리자 TypeScript(Zod)가 같은 원본을 읽어야 한다.
_schema = _json.loads((ROOT / "src/data/article-schema.json").read_text(encoding="utf-8"))
_schema_js = (ROOT / "functions/api/admin/_article-schema-data.js").read_text(encoding="utf-8")
_schema_body = _schema_js.split("const ARTICLE_SCHEMA = ", 1)[1].rsplit(";\nexport default", 1)[0]
if _json.loads(_schema_body) != _schema:
    failed.append("_article-schema-data.js가 src/data/article-schema.json과 다릅니다. JSON을 고친 뒤 생성 모듈을 다시 만드세요.")
import re as _re
for _f in (ROOT / "functions").rglob("*"):
    if _f.suffix in (".js", ".ts") and _re.search(r'import\s+[^;]*\bwith\s*\{', _f.read_text(encoding="utf-8")):
        failed.append(f"{_f.relative_to(ROOT)}에 JSON import 속성 구문이 있습니다. Pages 번들러가 파싱하지 못합니다.")

_fetch = (ROOT / "scripts/fetch_and_parse.py").read_text(encoding="utf-8")
if "load_editorial_doc" in _fetch:
    failed.append("수집기가 문서 전문을 다시 주입하고 있습니다. 짧은 지시만 쓰세요.")
if '"gemini-helium"' not in _fetch.split("GEMINI_MODELS")[1].split(")")[0].split(",")[0]:
    failed.append("수집기 1순위 모델이 gemini-helium이 아닙니다.")
_draft = (ROOT / "functions/api/admin/_draft-system.ts").read_text(encoding="utf-8")
for _bad in ('runAgent(env, "planning"', 'runAgent(env, "editing"', 'state.stage = "planning"', 'state.stage = "editing"'):
    if _bad in _draft:
        failed.append(f"관리자 파이프라인에 제거된 단계가 남아 있습니다: {_bad}")

if failed:
    print("\n".join(failed))
    sys.exit(1)
print("프롬프트 동기화 검사 통과")
