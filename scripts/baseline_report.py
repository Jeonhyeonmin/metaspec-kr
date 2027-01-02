"""Top 5 0단계 기준선 리포트 생성기.

실제 기록(src/data/processed.json, src/content/posts)만 읽는다.
기록이 없는 항목은 추정하지 않고 '기록 없음'으로 적는다.
실행: python3 scripts/baseline_report.py [출력경로]
"""
import collections
import json
import pathlib
import re
import statistics
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from post_rules import prose_chars, extract_images  # noqa: E402


def fm(text, field):
    m = re.search(rf'^{field}:\s*"?([^"\n]+)"?\s*$', text, re.M)
    return m.group(1).strip() if m else ""


def main():
    out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs" / "top5-baseline.md"
    d = json.loads((ROOT / "src/data/processed.json").read_text(encoding="utf-8"))
    vlm = d.get("vlm_log") or []
    ai = d.get("ai_usage_log") or []
    fails = d.get("candidate_failures") or []

    posts = []
    for p in sorted((ROOT / "src/content/posts").glob("*.md")):
        t = p.read_text(encoding="utf-8", errors="replace")
        body = t.split("---", 2)[-1] if t.startswith("---") else t
        imgs = extract_images(body)
        posts.append({
            "date": fm(t, "pubDate")[:10], "name": p.name,
            "format": fm(t, "format") or "기록 없음",
            "vlm": fm(t, "vlmStatus") or "기록 없음",
            "prose": prose_chars(body), "images": len(imgs),
            "source_missing": sum(1 for alt, _ in imgs if "출처" not in body),
        })
    recent = [p for p in posts if p["date"] >= "2026-12-19"]

    def rng(rows):
        return f"{rows[0]['at']} ~ {rows[-1]['at']}" if rows else "기록 없음"

    def pct(n, total):
        return f"{n}/{total} ({n/total*100:.1f}%)" if total else "기록 없음"

    fail_kinds = collections.Counter()
    gate_codes = collections.Counter()
    for f in fails:
        r = f.get("reason", "")
        if "공식 이미지 후보 부족" in r:
            fail_kinds["공식 이미지 후보 부족"] += 1
        elif "기계 검증 게이트" in r:
            fail_kinds["게이트 차단"] += 1
        elif "503" in r:
            fail_kinds["Gemini 503"] += 1
        elif "429" in r:
            fail_kinds["Gemini 429"] += 1
        else:
            fail_kinds["기타"] += 1
        gate_codes.update(re.findall(r"\[([a-z_]+)\]", r))

    lines = []
    lines.append("# 메타스펙 Top 5 0단계 기준선")
    lines.append("")
    lines.append("생성: `python3 scripts/baseline_report.py` (실제 기록만 사용, 추정 없음)")
    lines.append("")
    lines.append("## 기록 범위")
    lines.append("")
    lines.append(f"- 기사 파일 전체 {len(posts)}편, 최근 2주(2026-12-19 이후) {len(recent)}편")
    lines.append(f"- AI 사용량 로그 {len(ai)}건, 범위 {rng(ai)}")
    lines.append(f"- VLM 로그 {len(vlm)}건, 범위 {rng(vlm)}")
    lines.append(f"- 후보 실패 기록 {len(fails)}건, 범위 {rng(fails)}")
    lines.append("- 슬롯 단위 발행 성공률: 기록 없음. 슬롯 실행 결과 자체가 processed.json에 남지 않아, 기사 수와 후보 실패 건수로 대체하지 않는다.")
    lines.append("- 관리자 AI 사용량 화면의 DB 기록(ai_usage_records)은 이 스크립트가 읽지 못한다. 자동 수집 경로는 processed.json 로그가 기준이다.")
    lines.append("")
    lines.append("## AI 호출")
    lines.append("")
    if ai:
        lines.append(f"- 총 호출 {len(ai)}건, 성공 {pct(sum(1 for x in ai if x.get('ok')), len(ai))}, 429(quota) {sum(1 for x in ai if x.get('quota'))}건")
        lines.append(f"- 모델별: {dict(collections.Counter(x['model'] for x in ai))}")
        lines.append(f"- 단계별: {dict(collections.Counter(x['stage'] for x in ai))}")
        lines.append(f"- 게이트 재작성 호출 {sum(1 for x in ai if x['stage']=='python_gate_rewrite')}건 (기사별 재작성 횟수 기록은 없음)")
        lines.append("- 기사 1편당 호출 수: 기록 없음. 로그에 기사 단위 연결 키가 없어 편당으로 나누지 않는다.")
    else:
        lines.append("- 기록 없음")
    lines.append("")
    lines.append("## VLM 태깅")
    lines.append("")
    if vlm:
        st = collections.Counter(x["status"] for x in vlm)
        lines.append(f"- 상태 분포: {dict(st)}")
        lines.append(f"- 성공률(후보 있던 건 기준): {pct(st.get('success',0), st.get('success',0)+st.get('fallback',0))}")
        lines.append(f"- 중립 캡션 폴백: {pct(sum(1 for x in vlm if x.get('fallbackUsed')), len(vlm))}, quota {sum(1 for x in vlm if x.get('quota'))}건")
    else:
        lines.append("- 기록 없음")
    lines.append("")
    lines.append("## 후보 실패와 게이트")
    lines.append("")
    lines.append(f"- 실패 사유 분포(최근 기록 {len(fails)}건): {dict(fail_kinds)}")
    lines.append(f"- 게이트 차단 코드 분포: {dict(gate_codes) if gate_codes else '기록 없음'}")
    lines.append("- 게이트 오탐 건수: 기록 없음. 마블 라이벌즈 기사 60 오탐 1건은 수동 확인 사례로만 남아 있다.")
    lines.append("")
    lines.append("## 기사 본문 (최근 2주)")
    lines.append("")
    if recent:
        prose = [p["prose"] for p in recent]
        imgs = [p["images"] for p in recent]
        lines.append(f"- 본문 산문 중앙값 {int(statistics.median(prose))}자, 최소 {min(prose)}자, 최대 {max(prose)}자")
        lines.append(f"- 본문 이미지 중앙값 {statistics.median(imgs)}장, 0장 기사 {sum(1 for i in imgs if i==0)}편, 1장 기사 {sum(1 for i in imgs if i==1)}편")
        lines.append(f"- vlmStatus 분포: {dict(collections.Counter(p['vlm'] for p in recent))}")
        lines.append(f"- format 분포: {dict(collections.Counter(p['format'] for p in recent))}")
        lines.append("- 이미지 출처 누락: 캡션 단위 대조 기록이 없어 편 단위로 세지 않는다. 출처 불일치는 게이트 image_source_mismatch가 담당한다.")
    lines.append("")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
