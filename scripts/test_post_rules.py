"""post_rules 기계 검증 게이트 테스트.

실행: cd scripts && python -m unittest test_post_rules -v
"""

import unittest

from post_rules import prose_chars, validate_article

IMG = "https://cdn.example.com/a{}.jpg"


def warning_codes(result):
    """필수 게이트(ESSENTIAL_GATE_CODES) 밖 규칙은 위반이 아니라 경고로 남는다.

    2026-12-26 단순화로 발행을 막는 규칙은 필수만 남겼고, 나머지는
    post_rules가 warnings에 "[code] 메시지" 형태로 내린다. 테스트도
    현재 규칙대로 경고에서 확인한다. 게이트를 약화시키는 변경이 아니다.
    """
    return {w.split("]", 1)[0].lstrip("[") for w in result.warnings if w.startswith("[")}

ALT = "경기장 전광판에 표시된 대진표와 관중석 전경"


def images(count, hosts=("cdn.example.com", "media.example.org")):
    out = []
    for i in range(count):
        host = hosts[i % len(hosts)]
        url = f"https://{host}/img{i}.jpg"
        out.append(f"![{ALT} {i}]({url})\n*장면 설명 {i}. 이미지 출처: 공식 발표*")
    return "\n\n".join(out), {f"https://{hosts[i % len(hosts)]}/img{i}.jpg" for i in range(count)}


def news_body(prose_target=3200):
    sentence = "개발사는 출시 일정을 공식 채널에 공지했고 플랫폼별 가격도 함께 공개했다. "
    prose = sentence * (prose_target // len(sentence) + 1)
    imgs, urls = images(4)
    img_blocks = imgs.split("\n\n")
    body = (
        f"## 발표 내용\n\n{prose}\n\n{img_blocks[0]}\n\n{img_blocks[1]}\n\n"
        "공개 화면에서 확인되는 범위와 아직 공개되지 않은 항목을 나눠 봐야 한다. "
        f"{img_blocks[2]}\n\n{img_blocks[3]}\n\n"
        "## 수치 비교\n\n| 구분 | 이전 | 이번 |\n|---|---|---|\n| 가격 | 10000원 | 12000원 |\n| 플랫폼 | 2종 | 3종 |\n\n"
        "가격이 오른 만큼 플랫폼별 혜택 차이를 함께 봐야 하며, 원본은 [공식 발표](https://example.com/news)와 [교차 보도](https://example.org/report)에서 확인했다.\n\n"
        "## 독자 판단\n\n확정된 일정과 가격을 기준으로 지금 판단할 부분과 후속 발표를 기다릴 부분을 나눠 봐야 한다. 이번 공개 범위가 구매 판단을 바꿀 만큼 충분한가?\n"
    )
    return body, urls


class PostRulesTest(unittest.TestCase):
    def test_valid_news_passes(self):
        body, urls = news_body()
        result = validate_article(
            category="게임 소식", title="라리안 디비니티, 90분 무편집 게임플레이 첫 공개 일정이 확정됐다", body=body, description="라리안은 디비니티의 90분 무편집 게임플레이를 처음 공개하며 전작과의 규모 차이를 수치로 제시했다. 출시일과 사양은 아직 확정되지 않아 이번 공개 범위가 구매 판단의 핵심 기준이다. 확인된 일정과 미확인 항목을 나눠 정리했다.",
            tags=["신작", "출시", "가격"], allowed_image_urls=urls,
            allowed_source_urls={"https://example.com/news", "https://example.org/report"},
        )
        self.assertTrue(result.ok, result.describe())

    def test_short_body_blocked_with_hold_guidance(self):
        body, urls = news_body(prose_target=800)
        result = validate_article(category="게임 리뷰", title="신작 리뷰", body=body, tags=["a", "b", "c"])
        codes = {v.code for v in result.violations}
        self.assertIn("body_too_short", codes)
        message = next(v.message for v in result.violations if v.code == "body_too_short")
        self.assertIn("최소 3,000자", message)
        self.assertIn("확인된 사실로 채우세요", message)
        self.assertNotIn("image_count", codes)
        self.assertNotIn("review_section", codes)
        self.assertNotIn("title_length", codes)
        self.assertNotIn("reader_question", codes)

    def test_brief_format_range(self):
        body = "워 썬더 이벤트 공지가 공개됐다. " * 30
        result = validate_article(
            category="게임 소식", title="워 썬더 이벤트 안내", body=body,
            description="워 썬더 이벤트 기간과 접속 방법을 정리한 단신이다.",
            tags=["워 썬더"], article_format="brief",
            source_text="War Thunder event notice. Log in to see the loading screen.",
        )
        codes = {v.code for v in result.violations}
        self.assertNotIn("body_too_short", codes)
        self.assertNotIn("body_too_long_brief", codes)
        padded = validate_article(
            category="게임 소식", title="워 썬더 이벤트 안내", body="가" * 1200,
            description="워 썬더 이벤트 기간과 접속 방법을 정리한 단신이다.",
            tags=["워 썬더"], article_format="brief",
        )
        self.assertIn("body_too_long_brief", {v.code for v in padded.violations})
        reward = validate_article(
            category="게임 소식", title="워 썬더 이벤트 안내", body=body + "접속하면 보상을 받을 수 있다.",
            description="워 썬더 이벤트 기간과 접속 방법을 정리한 단신이다.",
            tags=["워 썬더"], article_format="brief",
            source_text="War Thunder event notice. Log in to see the loading screen.",
        )
        self.assertIn("unsupported_reward", {v.code for v in reward.violations})

    def test_table_and_caption_do_not_count_as_prose(self):
        body, _ = news_body()
        self.assertLess(prose_chars(body), len(body))

    def test_first_person_blocked_without_memo(self):
        body, urls = news_body()
        body += "\n직접 플레이해 보니 조작이 가벼웠다.\n"
        result = validate_article(category="게임 소식", title="제목", body=body, tags=["a", "b", "c"])
        self.assertIn("first_person", {v.code for v in result.violations})
        with_memo = validate_article(
            category="게임 소식", title="제목", body=body, tags=["a", "b", "c"], play_memo=True
        )
        self.assertNotIn("first_person", {v.code for v in with_memo.violations})

    def test_forbidden_phrase_and_placeholder(self):
        body, _ = news_body()
        body += "\n결론적으로 주목할 만한 변화다. [이미지 필요: 장면]\n"
        result = validate_article(category="게임 소식", title="제목", body=body, tags=["a", "b", "c"])
        codes = {v.code for v in result.violations}
        # 금지 표현은 필수 게이트 밖이라 경고, 자리표시자는 필수라 위반이다.
        self.assertIn("forbidden_phrase", warning_codes(result))
        self.assertNotIn("forbidden_phrase", codes)
        self.assertIn("placeholder", codes)

    def test_fabricated_links_blocked(self):
        body, urls = news_body()
        body += "\n[가짜 출처](https://made-up.example/fake)\n"
        result = validate_article(
            category="게임 소식", title="제목", body=body, tags=["a", "b", "c"],
            allowed_image_urls=urls,
            allowed_source_urls={"https://example.com/news", "https://example.org/report"},
        )
        self.assertIn("source_not_in_candidates", {v.code for v in result.violations})

    def test_single_host_images_warned_source_mismatch_blocked(self):
        imgs, _ = images(4, hosts=("shared.akamai.steamstatic.com",))
        prose = "개발사는 출시 일정을 공식 채널에 공지했다. " * 30
        body = f"## 발표\n\n{prose}\n\n{imgs}\n\n## 수치 비교\n\n| 구분 | 값 |\n|---|---|\n| 가격 | 100원 |\n| 기간 | 2일 |\n\n[출처](https://example.com/news)\n"
        result = validate_article(category="게임 소식", title="제목", body=body, tags=["a", "b", "c"])
        # 한 출처 집중은 필수 게이트 밖이라 경고로 남는다. 스팀 공식
        # 스크린샷만으로 채우는 정상 기사가 막히면 안 되기 때문이다.
        self.assertIn("image_single_source", warning_codes(result))
        self.assertNotIn("image_single_source", {v.code for v in result.violations})
        # 캡션 출처 표기(공식 발표)가 실제 호스트(스팀)와 달라 필수 위반이다.
        self.assertIn("image_source_mismatch", {v.code for v in result.violations})

    def test_missing_source_and_images(self):
        result = validate_article(
            category="게임 소식", title="제목", body="## 소제목\n\n" + "사실 문장이다. " * 80 + "\n\n## 둘째\n\n짧다.",
            tags=["a", "b", "c"],
        )
        codes = {v.code for v in result.violations}
        self.assertNotIn("data_table", codes)  # 표는 강제하지 않는다
        self.assertNotIn("source_link", codes)  # 출처 링크 개수 강제 없음
        # 2027-01-02 근본 수정: 본문 이미지 0장은 필수 위반이다.
        # 화면이 첫 장을 대표로 올리므로 장문은 본문에 2장 이상 필요하다.
        self.assertIn("image_count", codes)

    def test_rumor_fields_and_score_band(self):
        body, urls = news_body()
        result = validate_article(
            category="유출 검증", title="신작 출시 일정 공개", body=body, tags=["a", "b", "c"],
            rumor={"evidence_level": "evidence", "verification_status": "unconfirmed",
                   "credibility_score": 30, "leaker_name": "익명", "claim_summary": "주장"},
        )
        codes = {v.code for v in result.violations}
        self.assertIn("rumor_title", codes)
        # 점수 밴드 불일치는 필수 게이트 밖이라 경고로 남는다.
        self.assertIn("rumor_score_band", warning_codes(result))
        self.assertNotIn("rumor_score_band", codes)



class EmptySectionTest(unittest.TestCase):
    def test_image_only_section_warned_avatar_blocked(self):
        body, urls = news_body()
        body += "\n## 왜 이슈인가\n\n![Dom Peppiatt avatar](https://cdn.example.com/portrait.jpg)\n*Dom Peppiatt avatar. 이미지 출처: Eurogamer*\n"
        result = validate_article(category="게임 소식", title="라리안 디비니티, 90분 무편집 게임플레이 첫 공개 일정이 확정됐다", body=body, description="라리안은 디비니티의 90분 무편집 게임플레이를 처음 공개하며 전작과의 규모 차이를 수치로 제시했다. 출시일과 사양은 아직 확정되지 않아 이번 공개 범위가 구매 판단의 핵심 기준이다. 확인된 일정과 미확인 항목을 나눠 정리했다.", tags=["신작", "출시", "가격"])
        codes = {v.code for v in result.violations}
        # 빈 섹션은 필수 게이트 밖이라 경고, 아바타 이미지는 필수 위반이다.
        self.assertIn("empty_section", warning_codes(result))
        self.assertNotIn("empty_section", codes)
        self.assertIn("image_avatar", codes)


    def test_description_past_tense_ending_passes(self):
        # '따졌다·짚었다' 같은 과거형 술어는 완결 문장이다. 이름 파편
        # ('애널리스트 나카다.')만 차단해야 한다.
        body, urls = news_body()
        desc = "에이스 컴뱃 8은 스팀 평가 3만 개를 넘기며 긍정률 89%를 기록했다. 서사 중심 캠페인과 사운드트랙의 호평, 미션 반복감과 저장공간 부담, 시간당 가격 가치를 함께 따졌다."
        result = validate_article(category="게임 소식", title="라리안 디비니티, 90분 무편집 게임플레이 첫 공개 일정이 확정됐다", body=body, description=desc, tags=["신작", "출시", "가격"], allowed_image_urls=urls, allowed_source_urls={"https://example.com/news", "https://example.org/report"})
        self.assertNotIn("description_incomplete", {v.code for v in result.violations})

    def test_chart_qualifier_ignores_unrelated_above(self):
        # 같은 줄의 '절반 이상 할인'은 차트 수치의 한정어가 아니다.
        body, urls = news_body()
        body = body.replace("## 독자 판단", "절반 이상 할인된 게임은 3종이고 Over the Hill처럼 20%에 그친 신작도 있다.\n\n```chart\n{\"type\":\"bar\",\"title\":\"게임별 할인율 비교\",\"unit\":\"%\",\"items\":[{\"label\":\"Over the Hill\",\"value\":20}],\"source\":\"표의 정가와 할인가로 계산한 할인율\"}\n```\n\n## 독자 판단")
        result = validate_article(category="게임 소식", title="라리안 디비니티, 90분 무편집 게임플레이 첫 공개 일정이 확정됐다", body=body, tags=["신작", "출시", "가격"], allowed_image_urls=urls, allowed_source_urls={"https://example.com/news", "https://example.org/report"})
        self.assertNotIn("chart_qualifier", {v.code for v in result.violations})

class BondArticleRegressionTest(unittest.TestCase):
    def test_internal_label_nullish_blocked_empty_table_warned(self):
        # 2026-12-19 007 후속작 기사(id=26) 재현 (TS 게이트와 동일 규칙)
        body, urls = news_body()
        body = body.replace("## 발표 내용", "## 교차 출처 및 추가 발언 분석")
        body += (
            "\n핵심 지표 발표일인 2026년 12월 18일에 공식화됐다. 핵심 지표 발표일인 2026년 12월 18일 자료다. "
            "핵심 지표 발표일인 2026년 12월 18일 이후를 기다려야 한다. [None 등록작]\n\n"
            "| 구분 | 전작 | 후속작 |\n|---|---|---|\n"
            "| 판매 | 500만 장 | 확인되지 않았다 |\n"
            "| 수상 | 10개 부문 | 확인되지 않았다 |\n"
            "| 출시 | 2026년 | 확인되지 않았다 |\n\n"
            "![007의 핵심 아트워크](https://cdn.example.com/keyart.jpg)\n*007의 핵심 아트워크. 기사에서 다룬 발표와 함께 공개된 자료다. 이미지 출처: 폴리곤*\n"
        )
        result = validate_article(
            category="게임 소식",
            title="IO인터랙티브 007 후속작 개발 공식화와 2026년 12월 18일 발표",
            body=body, tags=["007", "IO인터랙티브", "제임스본드"],
        )
        codes = {v.code for v in result.violations}
        # 필수 게이트: 내부 표기, 빈 값, 캡션 채우기 문구.
        for code in ("internal_label_in_body", "nullish_in_body", "caption_filler"):
            self.assertIn(code, codes, f"{code} not in {codes}")
        # 필수 게이트 밖: 날짜 반복, 빈 표 열, 상투 캡션, 상투 소제목,
        # 제목 날짜는 경고로 남는다(2026-12-26 단순화).
        warned = warning_codes(result)
        for code in ("date_repeat", "table_unknown_column", "caption_generic",
                     "generic_heading", "title_date"):
            self.assertIn(code, warned, f"{code} not in warnings {warned}")
            self.assertNotIn(code, codes)


class OriginClaimTest(unittest.TestCase):
    def test_cited_exclusive_claim_blocked_own_data_allowed(self):
        cited = validate_article(
            category="게임 소식", title="[단독] 예시 게임 판매량 200만 장 돌파",
            description="예시 게임이 출시 첫 주 200만 장을 팔았다고 IGN이 보도했다.",
            body="## 핵심 사실\n\nIGN 보도에 따르면 예시 게임은 출시 첫 주 200만 장을 팔았다.\n\n![예시 게임 전투 장면](https://cdn.example.com/a.jpg)\n*예시 게임 전투 장면. 이미지 출처: IGN*\n",
            tags=["예시게임"],
        )
        self.assertIn("exclusive_claim_mismatch", {v.code for v in cited.violations})
        own = validate_article(
            category="트렌드", title="메타스펙 독자 데이터, 예시 게임 스팀 긍정률 92%",
            description="메타스펙이 스팀 유저 평가 10만 건을 직접 집계한 결과 긍정률은 92%였다.",
            body="## 핵심 사실\n\n메타스펙이 스팀 유저 평가 10만 건을 직접 집계한 결과 긍정률은 92%였다. 데이터 원천은 스팀이다.\n\n![예시 게임 전투 장면](https://cdn.example.com/a.jpg)\n*예시 게임 전투 장면. 이미지 출처: Steam*\n",
            tags=["예시게임"],
        )
        self.assertNotIn("exclusive_claim_mismatch", {v.code for v in own.violations})


class ArcRaidersRegressionTest(unittest.TestCase):
    def test_duplicate_source_only_caption_and_broken_question_warned(self):
        # 아크 레이더스 id=43: 출처만 있는 캡션 두 줄과 "이유가 라고
        # 생각하십니까?"가 게이트를 통과해 발행됐다 (TS 게이트와 동일).
        title = "아크 레이더스, 1,700만 장 판매 후 스팀 동접 13% 수준 하락… 업데이트 반등"
        body = (
            "## 핵심 사실\n\n" + "누적 판매량과 동접 수치를 문장으로 설명한다. " * 10 + "\n\n"
            f"![{title}](https://biz.chosun.com/resizer/a.jpg)\n"
            "*이미지 출처: 공식 자료*\n\n*이미지 출처: 조선비즈*\n\n"
            "## 독자 판단\n\n아크 레이더스의 대규모 업데이트 이후 이탈률이 높은 이유가 라고 생각하십니까?\n"
        )
        result = validate_article(category="트렌드", title=title, body=body, tags=["아크레이더스"])
        codes = {v.code for v in result.violations}
        # 캡션 중복과 깨진 질문은 필수 게이트 밖이라 경고로 남는다.
        warned = warning_codes(result)
        self.assertIn("caption_source_duplicate", warned)
        self.assertIn("question_incomplete", warned)
        self.assertNotIn("caption_source_duplicate", codes)
        self.assertNotIn("question_incomplete", codes)
        # 이 재현 본문 자체는 분량과 본문 이미지 장수에서 필수 위반이다.
        self.assertIn("body_too_short", codes)
        self.assertIn("image_count", codes)


if __name__ == "__main__":
    unittest.main()
