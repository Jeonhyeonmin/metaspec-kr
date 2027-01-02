"""2027-01-02 결함 재발 방지 게이트 회귀 테스트.

실행: python3 scripts/test_gate_defects_20270102.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from post_rules import validate_article

IMG = (
    "\n\n![데드락 전투 장면 스크린샷](https://shared.akamai.steamstatic.com/a.jpg)"
    "\n*장면. 이미지 출처: Steam 공식 스토어*"
    "\n\n![데드락 맵 환경 스크린샷](https://shared.akamai.steamstatic.com/b.jpg)"
    "\n*장면. 이미지 출처: Steam 공식 스토어*"
)
GOOD_BODY = "데드락(Deadlock) 모드 소식이다. " * 200 + IMG


def codes(**kw):
    base = dict(category="게임 소식", title="데드락(Deadlock) 모드 소식",
                body=GOOD_BODY, description="설명이다.", subject="Deadlock")
    base.update(kw)
    return [v.code for v in validate_article(**base).violations]


assert codes() == [], codes()
# 본문 이미지 최소 장수 (단신 예외)
assert "image_count" in codes(body="데드락(Deadlock) 소식이다. " * 200)
brief = "워 썬더(War Thunder) 공지다. " * 30 + IMG.split("\n\n![데드락 맵")[0]
assert "image_count" not in codes(title="워 썬더(War Thunder) 공지", body=brief,
                                  subject="War Thunder", article_format="brief")
# 이미지 출처 불일치
bad_img = GOOD_BODY.replace("shared.akamai.steamstatic.com/a.jpg",
                            "static0.gamerantimages.com/a.jpg")
assert "image_source_mismatch" in codes(body=bad_img)
# 근거 없는 데이터 주장
assert "unsupported_data_claim" in codes(
    body=GOOD_BODY + "\n\n메타스펙 데이터 분석 결과 잔존율이 높다.")
assert "unsupported_data_claim" not in codes(
    body=GOOD_BODY + "\n\n메타스펙 집계 결과 동시 접속자는 12,000명이다.")
# 핵심 대상 누락 / 플랫폼명만
assert "subject_missing_in_body" in codes(
    title="드레스메이커(Dressmaker) 가치", subject="Dressmaker")
assert "subject_missing_in_body" in codes(subject="Steam")
# 메타 문장 / 제목 카테고리 접미사
assert "meta_sentence" in codes(
    body=GOOD_BODY + "\n\n첫 번째 소제목으로 살펴볼 부분은 이것이다.")
assert "title_category_suffix" in codes(title="데드락(Deadlock) 모드 소식: 게임소식")
print("gate defects regression ok")
