"""작성 AI 코드 강제 회귀 테스트: 프롬프트 길이, 수리, 주제 확정."""
import ast, pathlib, re, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
src = pathlib.Path(__file__).with_name("fetch_and_parse.py").read_text()
tree = ast.parse(src)
vals = {}
for node in tree.body:
    if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", "") in ("CHECKLIST_RULES", "SHORT_RULES"):
        vals[node.targets[0].id] = eval(compile(ast.Expression(node.value), "", "eval"), {"CHECKLIST_RULES": ""})
# 수정 전 CHECKLIST 293자 + SHORT 본문 221자 = 514자. 늘어나면 실패.
total = len(vals["CHECKLIST_RULES"]) + len(vals["SHORT_RULES"])
assert total < 514, total
assert "전체 작성 프롬프트" in src and "current_prompt = (\n            prompt" not in src
# helpers만 추출해 실행 (모듈 전체 import는 외부 의존성 필요)
from post_rules import DATA_CLAIM_RE, GENERIC_SUBJECTS, META_SENTENCE_RE, TITLE_CATEGORY_SUFFIX_RE
ns = {"re": re, "DATA_CLAIM_RE": DATA_CLAIM_RE, "GENERIC_SUBJECTS": GENERIC_SUBJECTS, "META_SENTENCE_RE": META_SENTENCE_RE}
for name in ("resolve_subject", "_strip_gate_sentences", "_ensure_subject_in_body"):
    fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)
    exec(compile(ast.Module([fn], []), "", "exec"), ns)
assert ns["resolve_subject"]("Steam", "", "Free game", "Grab 'The Holiday Express' free until Monday.") == "The Holiday Express"
assert ns["resolve_subject"]("Deadlock", "", "", "") == "Deadlock"
body = "첫 번째 소제목으로 살펴볼 부분은 모드다. 실제 모드가 공개됐다. 메타스펙 데이터 분석 결과 잔존율이 높다. 수치는 42%다."
clean = ns["_strip_gate_sentences"](body)
assert "소제목" not in clean and "잔존율" not in clean and "실제 모드" in clean, clean
assert "The Holiday Express" in ns["_ensure_subject_in_body"]("무료 배포가 시작됐다.", ["The Holiday Express"])
assert TITLE_CATEGORY_SUFFIX_RE.sub("", "드레스메이커 소식: 게임소식").strip() == "드레스메이커 소식"
print(f"ok prompt_chars={total} (before 514)")
