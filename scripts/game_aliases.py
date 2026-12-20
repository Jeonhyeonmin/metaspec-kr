#!/usr/bin/env python3
"""게임명 한·영 별칭 생성.

한국어로 검색하는 사용자와 영어로 검색하는 사용자가 모두 같은 게임을 찾게 한다.
- 공식 한국어 상점명(nameKo, Steam appdetails l=koreana)이 있으면 그대로 쓴다.
- 국내에서 통용되는 한국어 표기·줄임말은 CURATED에 직접 적는다.
- 나머지는 영어 제목을 한글 발음으로 옮긴 별칭을 만들어 붙인다(검색용 보조 표기).
없는 공식 명칭을 지어내지 않는다. 발음 별칭은 표시명이 아니라 검색 색인에만 쓴다.
시리즈 게임 표시명은 한 시리즈 안에서 언어를 통일한다. 한국어 표기가 있는
시리즈는 한국어 이름이 없는 작품도 형제 작품의 한국어 어간으로 채워
영어·한국어가 섞이지 않게 한다(GTA 시리즈는 표시 단계에서 GTA N으로 통일).
게임 허브 대표 이미지는 기사 이미지와 독립적으로 공식 헤더 이미지만 쓴다.
"""
from __future__ import annotations

import re

# steamAppId -> 국내 통용 한국어 표기·줄임말
CURATED: dict[int, list[str]] = {
    570: ["도타 2", "도타2", "도타"],
    730: ["카운터스트라이크 2", "카운터 스트라이크", "카스2", "카스", "CS2", "글옵"],
    440: ["팀 포트리스 2", "팀포2", "팀포"],
    578080: ["배틀그라운드", "배그", "PUBG", "펍지"],
    1172470: ["에이펙스 레전드", "에이펙스", "에펙"],
    1623730: ["팰월드", "팔월드"],
    2767030: ["마블 라이벌즈", "마블라이벌즈"],
    2358720: ["검은 신화 오공", "검은신화", "오공"],
    252490: ["러스트"],
    230410: ["워프레임"],
    304930: ["언턴드"],
    1599340: ["로스트아크", "로아"],
    236390: ["워 썬더", "워썬더"],
    2246340: ["몬스터 헌터 와일즈", "몬헌 와일즈", "몬스터헌터"],
    553850: ["헬다이버즈 2", "헬다이버즈"],
    105600: ["테라리아"],
    4115450: ["팬텀 블레이드 제로", "팬텀블레이드"],
    552990: ["월드 오브 워쉽", "워쉽"],
    1245620: ["엘든 링", "엘든링"],
    291550: ["브롤할라"],
    431960: ["월페이퍼 엔진", "배경화면 엔진"],
    359550: ["레인보우 식스 시즈", "레식", "시즈"],
    550: ["레프트 4 데드 2", "레포데2", "레포데"],
    4000: ["게리즈 모드", "게리모드"],
    413150: ["스타듀 밸리", "스타듀밸리", "스타듀"],
    1449850: ["유희왕 마스터 듀얼", "유희왕", "마듀"],
    2694490: ["패스 오브 엑자일 2", "패스오브엑자일2", "POE2", "포이2"],
    238960: ["패스 오브 엑자일", "패스오브엑자일", "POE", "포이"],
    242760: ["더 포레스트", "포레스트"],
    10: ["카운터스트라이크", "카스"],
    292030: ["위쳐 3", "더 위쳐 3", "위처3"],
    367520: ["할로우 나이트", "할로우나이트"],
    438100: ["브이알챗", "VR챗"],
    1568590: ["구스 구스 덕", "구구덕"],
    1174180: ["레드 데드 리뎀션 2", "레데리2", "레데리"],
    227300: ["유로 트럭 시뮬레이터 2", "유로트럭", "ETS2"],
    739630: ["파스모포비아", "파스모"],
    444090: ["팔라딘스"],
    218620: ["페이데이 2", "페이데이"],
    346110: ["아크 서바이벌 이볼브드", "아크"],
    49520: ["보더랜드 2", "보더랜드"],
    3164500: ["스케줄 1", "스케줄원"],
    1203220: ["나라카 블레이드포인트", "나라카"],
    108600: ["프로젝트 좀보이드", "좀보이드"],
    1966720: ["리썰 컴퍼니", "리썰컴퍼니"],
    1222670: ["심즈 4", "심즈"],
    582010: ["몬스터 헌터 월드", "몬헌 월드", "몬스터헌터"],
    322330: ["돈 스타브 투게더", "굶지마", "돈스타브"],
    3241660: ["레포", "R.E.P.O"],
    2622380: ["엘든 링 밤의 통치자", "엘든링 나이트레인", "나이트레인"],
    1240440: ["헤일로 인피니트", "헤일로"],
    381210: ["데드 바이 데이라이트", "데바데", "DBD"],
    620: ["포탈 2", "포탈"],
    444200: ["월드 오브 탱크 블리츠", "월탱 블리츠"],
    1665460: ["이풋볼", "위닝일레븐"],
    648800: ["래프트"],
    386360: ["스마이트"],
    1517290: ["배틀필드 2042", "배필"],
    477160: ["휴먼 폴 플랫", "휴먼폴플랫"],
    550650: ["블랙 스쿼드", "블스"],
    548430: ["딥 락 갤럭틱", "딥락"],
    220: ["하프 라이프 2", "하프라이프2"],
    65: ["하프 라이프"],
    70: ["하프 라이프", "하프라이프"],
    250900: ["아이작의 번제", "아이작"],
    68: ["지오메트리 대시"],
    1326470: ["선즈 오브 더 포레스트", "포레스트2"],
    304050: ["트로브"],
    239140: ["다잉 라이트", "다잉라이트"],
    261550: ["마운트 앤 블레이드 2 배너로드", "배너로드", "마블2"],
    526870: ["새티스팩토리"],
    767560: ["워 로봇", "워로봇"],
    532210: ["라이프 이즈 스트레인지 2"],
    219990: ["그림 던"],
    814380: ["세키로", "세키로 섀도우 다이 트와이스"],
    204360: ["캐슬 크래셔즈"],
    1426210: ["잇 테이크스 투", "잇테이크스투"],
    240: ["카운터스트라이크 소스", "카스 소스"],
    2050650: ["바이오하자드 RE4", "레지던트 이블 4", "바하4"],
    72850: ["엘더스크롤 5 스카이림", "스카이림"],
    1407200: ["월드 오브 탱크", "월탱"],
    3240220: ["그랜드 테프트 오토 5", "GTA5", "지티에이5", "그타5"],
    221100: ["데이즈", "데이즈고"],
    289070: ["문명 6", "시드 마이어의 문명 VI", "문명"],
    218230: ["플래닛사이드 2"],
    251570: ["7 데이즈 투 다이"],
    255710: ["시티즈 스카이라인", "시티즈"],
    224260: ["노 모어 룸 인 헬"],
    8870: ["바이오쇼크 인피니트", "바이오쇼크"],
    264710: ["서브노티카"],
    1238810: ["배틀필드 5", "배필5"],
    203160: ["툼 레이더", "툼레이더"],
    594650: ["헌트 쇼다운", "헌트"],
    632360: ["리스크 오브 레인 2", "리스오레"],
    107410: ["아르마 3", "아르마"],
    306130: ["엘더스크롤 온라인", "테소"],
    275850: ["노 맨즈 스카이", "노맨즈스카이"],
    1721470: ["파피 플레이타임", "파피플레이타임"],
    1551360: ["포르자 호라이즌 5", "포르자"],
    8930: ["문명 5", "문명"],
    107: ["울트라킬"],
    377160: ["폴아웃 4", "폴아웃"],
    588430: ["폴아웃 셸터"],
    1144200: ["레디 오어 낫", "레디올낫"],
    115: ["스쿼드"],
    1167630: ["티어다운"],
    393380: ["스쿼드"],
    2183900: ["워해머 40K 스페이스 마린 2", "스페이스 마린 2"],
    1172620: ["씨 오브 시브즈", "씨오브시브즈"],
    391540: ["언더테일"],
    489830: ["스카이림 스페셜 에디션", "스카이림"],
    121: ["뱀파이어 서바이버즈", "뱀서"],
    1794680: ["뱀파이어 서바이버즈", "뱀서"],
    394360: ["하츠 오브 아이언 4", "호이4"],
    12210: ["그랜드 테프트 오토 4", "GTA4"],
    1145360: ["하데스"],
    1677740: ["스텀블 가이즈"],
    268910: ["컵헤드"],
    1782210: ["크랩 게임"],
    319630: ["라이프 이즈 스트레인지"],
    132: ["두근두근 문예부", "도키도키"],
    698780: ["두근두근 문예부", "도키도키"],
    136: ["데빌 메이 크라이 5", "데메크5"],
    601150: ["데빌 메이 크라이 5", "데메크5"],
    137: ["콜 오브 듀티 블랙 옵스 3", "콜옵"],
    311210: ["콜 오브 듀티 블랙 옵스 3", "콜옵"],
    588650: ["데드 셀즈", "데드셀"],
    552500: ["워해머 버민타이드 2", "버민타이드"],
    387990: ["스크랩 메카닉"],
    304390: ["포 아너", "포아너"],
    144: ["포탈"],
    400: ["포탈"],
    145: ["인서전시"],
    518790: ["더헌터"],
    427520: ["팩토리오"],
    148: ["타이탄폴 2"],
    365670: ["블렌더"],
    151: ["데이브 더 다이버", "데더다"],
    1868140: ["데이브 더 다이버", "데더다"],
    153: ["하데스 2"],
    1145350: ["하데스 2"],
    374320: ["다크 소울 3", "다크소울3"],
    435150: ["디비니티 오리지널 신 2", "디비니티"],
    156: ["디트로이트 비컴 휴먼", "디트로이트"],
    1222140: ["디트로이트 비컴 휴먼", "디트로이트"],
    157: ["바이오쇼크"],
    7670: ["바이오쇼크"],
    244210: ["아세토 코르사", "아세토"],
    159: ["유로파 유니버설리스 4", "유니버설리스"],
    236850: ["유로파 유니버설리스 4"],
    646570: ["슬레이 더 스파이어", "슬더스"],
    1903340: ["클레르 옵스퀴르 33 원정대", "33원정대", "클레르 옵스퀴르"],
    162: ["오버쿡드 2", "오버쿡"],
    728880: ["오버쿡드 2", "오버쿡"],
    163: ["다잉 라이트 2"],
    286690: ["메트로 2033"],
    233450: ["프리즌 아키텍트"],
    168: ["알비온 온라인", "알비온"],
    761890: ["알비온 온라인", "알비온"],
    172: ["라이즈 오브 더 툼 레이더", "툼레이더"],
    268500: ["엑스컴 2", "엑스컴"],
    177: ["세인츠 로우 더 서드", "세인츠로우"],
    1593500: ["갓 오브 워", "갓오브워"],
    180: ["스트레이"],
    1332010: ["스트레이"],
    181: ["폴아웃 뉴 베가스"],
    447040: ["와치 독스 2", "와치독스"],
    1304930: ["아웃라스트 트라이얼"],
    184: ["항아리 게임", "게팅 오버 잇"],
    240720: ["항아리 게임", "게팅 오버 잇"],
    186: ["에이지 오브 엠파이어 2", "에오엠"],
    813780: ["에이지 오브 엠파이어 2", "에오엠"],
    191: ["배틀필드 1", "배필1"],
    1238840: ["배틀필드 1", "배필1"],
    192: ["레프트 4 데드", "레포데"],
    500: ["레프트 4 데드", "레포데"],
    193: ["다키스트 던전"],
    262060: ["다키스트 던전"],
    195: ["둠 이터널"],
    782330: ["둠 이터널"],
    196: ["탭스", "토탈리 어큐레이트 배틀 시뮬레이터"],
    508440: ["탭스"],
    197: ["보더랜드 4"],
    1285190: ["보더랜드 4"],
    198: ["스텔라리스"],
    281990: ["스텔라리스"],
    199: ["킹덤 컴 딜리버런스 2", "킹덤컴2"],
    1771300: ["킹덤 컴 딜리버런스 2", "킹덤컴2"],
    203: ["림월드"],
    294100: ["림월드"],
    205: ["바이오하자드 빌리지", "레지던트 이블 빌리지", "바하8"],
    1196590: ["바이오하자드 빌리지", "레지던트 이블 빌리지"],
    206: ["어쌔신 크리드 오디세이", "어크 오디세이"],
    812140: ["어쌔신 크리드 오디세이"],
    207: ["배트맨 아캄 나이트"],
    208650: ["배트맨 아캄 나이트"],
    209: ["파 크라이 3", "파크라3"],
    220240: ["파 크라이 3"],
    210: ["둠"],
    379720: ["둠"],
    211: ["스타필드"],
    1716740: ["스타필드"],
    212: ["스플릿 픽션"],
    2001120: ["스플릿 픽션"],
    214: ["리틀 나이트메어"],
    424840: ["리틀 나이트메어"],
    215: ["비트 세이버"],
    620980: ["비트 세이버"],
    216: ["백룸 탈출", "이스케이프 더 백룸"],
    217: ["인슈라우디드"],
    1203620: ["인슈라우디드"],
    222: ["산소 미포함", "옥시전 낫 인클루디드"],
    457140: ["산소 미포함"],
    224: ["테이블탑 시뮬레이터", "테탑시"],
    286160: ["테이블탑 시뮬레이터"],
    225: ["니드 포 스피드 히트"],
    228: ["테일즈 오브 어라이즈"],
    740130: ["테일즈 오브 어라이즈"],
    229: ["셀레스트"],
    504230: ["셀레스트"],
    230: ["하프 라이프 알릭스"],
    546560: ["하프 라이프 알릭스"],
    233: ["마블 스파이더맨"],
    1817070: ["마블 스파이더맨"],
    236: ["브이 라이징"],
    1604030: ["브이 라이징"],
    237: ["발라트로"],
    2379780: ["발라트로"],
    240: ["식물 vs 좀비", "플랜츠 vs 좀비"],
    3590: ["식물 vs 좀비"],
    242: ["몬스터 헌터 라이즈", "몬헌 라이즈"],
    1446780: ["몬스터 헌터 라이즈"],
    243: ["전염병 주식회사", "플래그"],
    246620: ["전염병 주식회사"],
    245: ["프로스트펑크"],
    323190: ["프로스트펑크"],
    246: ["인사이드"],
    304430: ["인사이드"],
    248: ["아크 서바이벌 어센디드", "아크"],
    249: ["스타워즈 제다이 폴른 오더"],
    1172380: ["스타워즈 제다이 폴른 오더"],
    256: ["어쌔신 크리드 오리진", "어크 오리진"],
    582160: ["어쌔신 크리드 오리진"],
    258: ["아웃라스트"],
    238320: ["아웃라스트"],
    259: ["핫라인 마이애미"],
    260: ["갓 오브 워 라그나로크", "갓오브워 라그나로크"],
    2322010: ["갓 오브 워 라그나로크"],
    264: ["파 크라이 5"],
    552520: ["파 크라이 5"],
    269: ["브로테이토"],
    1942280: ["브로테이토"],
    271: ["유희왕 듀얼 링크스", "유희왕"],
    601510: ["유희왕 듀얼 링크스"],
    273: ["림보"],
    48000: ["림보"],
    274: ["디비전"],
    365590: ["디비전"],
    275: ["보더랜드 3"],
    397540: ["보더랜드 3"],
    276: ["스나이퍼 엘리트 4"],
    277: ["고스트 리콘 와일드랜드"],
    461: ["툼 레이더"],
    297: ["파이널 판타지 14", "파판14", "FF14"],
    39210: ["파이널 판타지 14", "파판14", "FF14"],
    298: ["스트리트 파이터 6", "스파6"],
    1364780: ["스트리트 파이터 6", "스파6"],
    300: ["파티 애니멀즈"],
    1260320: ["파티 애니멀즈"],
    310: ["킹덤 컴 딜리버런스", "킹덤컴"],
    379430: ["킹덤 컴 딜리버런스"],
    312: ["디스 워 오브 마인"],
    282070: ["디스 워 오브 마인"],
    313: ["메트로 엑소더스"],
    412020: ["메트로 엑소더스"],
    315: ["디아블로 4", "디아4"],
    2344520: ["디아블로 4", "디아4"],
    321: ["드래곤즈 도그마 2"],
    2054970: ["드래곤즈 도그마 2"],
    325: ["드래곤 에이지 베일가드"],
    340: ["철권 7", "테켄7"],
    389730: ["철권 7"],
    341: ["뮤즈 대시"],
    774171: ["뮤즈 대시"],
    351: ["드래곤볼 파이터즈"],
    678950: ["드래곤볼 파이터즈"],
    358: ["드래곤볼 스파킹 제로"],
    1790600: ["드래곤볼 스파킹 제로"],
    359: ["길드워 2", "길드워즈2"],
    1284210: ["길드워 2"],
    388: ["검은사막", "검은 사막"],
    582660: ["검은사막"],
    389: ["에이스 컴뱃 7"],
    502500: ["에이스 컴뱃 7"],
    398: ["프레디의 피자가게", "파프"],
    319510: ["프레디의 피자가게"],
    406: ["벅샷 룰렛"],
    2835570: ["벅샷 룰렛"],
    407: ["염소 시뮬레이터", "고트 시뮬레이터"],
    265930: ["염소 시뮬레이터"],
    408: ["디스코 엘리시움"],
    632470: ["디스코 엘리시움"],
    409: ["페이퍼스 플리즈", "여권내놔"],
    239030: ["페이퍼스 플리즈"],
    421: ["컬트 오브 더 램"],
    1313140: ["컬트 오브 더 램"],
    423: ["퍼스트 버서커 카잔", "카잔"],
    2680010: ["퍼스트 버서커 카잔", "카잔"],
    430: ["아머드 코어 6"],
    1888160: ["아머드 코어 6"],
    435: ["토탈 워 삼국", "삼탈워"],
    779340: ["토탈 워 삼국"],
    438: ["고스트 오브 쓰시마", "고오쓰"],
    2215430: ["고스트 오브 쓰시마"],
    450: ["카타나 제로"],
    460950: ["카타나 제로"],
    452: ["우노"],
    470220: ["우노"],
    457: ["파밍 시뮬레이터 22"],
    479: ["니어 오토마타"],
    524220: ["니어 오토마타"],
    497: ["듄 어웨이크닝"],
    1172710: ["듄 어웨이크닝"],
    491: ["로보토미 코퍼레이션", "로보토미"],
    568220: ["로보토미 코퍼레이션"],
    349: ["트리오브세이비어", "트리 오브 세이비어"],
    372000: ["트리오브세이비어"],
    417: ["언디셈버"],
    1549250: ["언디셈버"],
    363: ["블레스 언리쉬드", "블레스"],
    1254120: ["블레스 언리쉬드"],
    384: ["로스트 캐슬"],
    434650: ["로스트 캐슬"],
    462: ["룬스케이프"],
    1343400: ["룬스케이프"],
    2074920: ["The First Descendant", "퍼스트 디센던트"],
    3219030: ["Planet Zoo 2", "플래닛 주 2"],
    2688950: ["Planet Coaster 2", "플래닛 코스터 2"],
    2250600: ["Disgaea 7", "마계전기 디스가이아 7"],
    4261320: ["Special Force Remaster", "스페셜포스"],
    1600500: ["Your Blight"],
}

# 자주 나오는 영어 단어의 한국어 표기
WORD_KO: dict[str, str] = {
    "the": "", "of": "오브", "and": "앤", "a": "", "an": "",
    "war": "워", "world": "월드", "legends": "레전드", "legend": "레전드",
    "king": "킹", "kings": "킹즈", "kingdom": "킹덤", "dark": "다크",
    "souls": "소울", "soul": "소울", "dead": "데드", "death": "데스",
    "battle": "배틀", "battlegrounds": "배틀그라운드", "field": "필드",
    "strike": "스트라이크", "counter": "카운터", "global": "글로벌",
    "offensive": "오펜시브", "team": "팀", "fortress": "포트리스",
    "apex": "에이펙스", "marvel": "마블", "rivals": "라이벌즈",
    "black": "블랙", "myth": "신화", "rust": "러스트", "frame": "프레임",
    "lost": "로스트", "ark": "아크", "thunder": "썬더", "monster": "몬스터",
    "hunter": "헌터", "wilds": "와일즈", "helldivers": "헬다이버즈",
    "terraria": "테라리아", "phantom": "팬텀", "blade": "블레이드",
    "zero": "제로", "warships": "워쉽", "ring": "링", "elden": "엘든",
    "wallpaper": "월페이퍼", "engine": "엔진", "rainbow": "레인보우",
    "six": "식스", "siege": "시즈", "left": "레프트", "stardew": "스타듀",
    "valley": "밸리", "master": "마스터", "duel": "듀얼", "path": "패스",
    "exile": "엑자일", "forest": "포레스트", "witcher": "위쳐",
    "wild": "와일드", "hunt": "헌트", "hollow": "할로우", "knight": "나이트",
    "goose": "구스", "duck": "덕", "red": "레드", "redemption": "리뎀션",
    "euro": "유로", "truck": "트럭", "simulator": "시뮬레이터",
    "phasmophobia": "파스모포비아", "payday": "페이데이", "survival": "서바이벌",
    "evolved": "이볼브드", "borderlands": "보더랜드", "schedule": "스케줄",
    "project": "프로젝트", "lethal": "리썰", "company": "컴퍼니",
    "sims": "심즈", "dont": "돈", "starve": "스타브", "together": "투게더",
    "halo": "헤일로", "infinite": "인피니트", "daylight": "데이라이트",
    "portal": "포탈", "tanks": "탱크", "blitz": "블리츠", "raft": "래프트",
    "smite": "스마이트", "battlefield": "배틀필드", "human": "휴먼",
    "fall": "폴", "flat": "플랫", "squad": "스쿼드", "deep": "딥",
    "rock": "락", "galactic": "갤럭틱", "half": "하프", "life": "라이프",
    "binding": "바인딩", "isaac": "아이작", "rebirth": "리버스",
    "geometry": "지오메트리", "dash": "대시", "sons": "선즈", "trove": "트로브",
    "dying": "다잉", "light": "라이트", "mount": "마운트", "blade": "블레이드",
    "bannerlord": "배너로드", "satisfactory": "새티스팩토리", "robots": "로봇",
    "strange": "스트레인지", "grim": "그림", "dawn": "던", "sekiro": "세키로",
    "shadows": "섀도우", "die": "다이", "twice": "트와이스", "castle": "캐슬",
    "crashers": "크래셔즈", "takes": "테이크스", "two": "투", "source": "소스",
    "resident": "레지던트", "evil": "이블", "elder": "엘더", "scrolls": "스크롤",
    "skyrim": "스카이림", "grand": "그랜드", "theft": "테프트", "auto": "오토",
    "civilization": "문명", "planetside": "플래닛사이드", "days": "데이즈",
    "cities": "시티즈", "skylines": "스카이라인", "bioshock": "바이오쇼크",
    "subnautica": "서브노티카", "tomb": "툼", "raider": "레이더",
    "minion": "미니언", "masters": "마스터즈", "showdown": "쇼다운",
    "risk": "리스크", "rain": "레인", "arma": "아르마", "online": "온라인",
    "racing": "레이싱", "experience": "익스피리언스", "secret": "시크릿",
    "laboratory": "래버러토리", "sky": "스카이", "poppy": "파피",
    "playtime": "플레이타임", "forza": "포르자", "horizon": "호라이즌",
    "ultrakill": "울트라킬", "fallout": "폴아웃", "shelter": "셸터",
    "dirty": "더티", "bomb": "밤", "ready": "레디", "not": "낫",
    "warhammer": "워해머", "space": "스페이스", "marine": "마린",
    "sea": "씨", "thieves": "시브즈", "undertale": "언더테일",
    "special": "스페셜", "edition": "에디션", "age": "에이지",
    "empires": "엠파이어", "vampire": "뱀파이어", "survivors": "서바이버즈",
    "hearts": "하츠", "iron": "아이언", "complete": "컴플리트",
    "hades": "하데스", "stumble": "스텀블", "guys": "가이즈",
    "cuphead": "컵헤드", "crab": "크랩", "game": "게임", "chivalry": "시벌리",
    "medieval": "메디벌", "warfare": "워페어", "episode": "에피소드",
    "people": "피플", "playground": "플레이그라운드", "business": "비즈니스",
    "tour": "투어", "board": "보드", "multiplayer": "멀티플레이어",
    "literature": "문예", "club": "클럽", "cry": "크라이", "fear": "피어",
    "isle": "아일", "devil": "데빌", "may": "메이", "cry": "크라이",
    "call": "콜", "duty": "듀티", "ops": "옵스", "cells": "셀즈",
    "vermintide": "버민타이드", "story": "스토리", "about": "어바웃",
    "uncle": "엉클", "scrap": "스크랩", "mechanic": "메카닉", "honor": "아너",
    "splitgate": "스플릿게이트", "insurgency": "인서전시", "factorio": "팩토리오",
    "titanfall": "타이탄폴", "blender": "블렌더", "clicker": "클리커",
    "heroes": "히어로즈", "dave": "데이브", "diver": "다이버",
    "neverwinter": "네버윈터", "divinity": "디비니티", "original": "오리지널",
    "sin": "신", "definitive": "디피니티브", "detroit": "디트로이트",
    "become": "비컴", "human": "휴먼", "assetto": "아세토", "corsa": "코르사",
    "europa": "유로파", "universalis": "유니버설리스", "slay": "슬레이",
    "spire": "스파이어", "clair": "클레르", "obscur": "옵스퀴르",
    "expedition": "원정대", "overcooked": "오버쿡드", "stay": "스테이",
    "postal": "포스탈", "metro": "메트로", "redux": "리덕스",
    "alien": "에일리언", "swarm": "스웜", "prison": "프리즌",
    "architect": "아키텍트", "albion": "알비온", "battleblock": "배틀블록",
    "theater": "시어터", "infestation": "인페스테이션", "rise": "라이즈",
    "star": "스타", "wars": "워즈", "old": "올드", "republic": "리퍼블릭",
    "xcom": "엑스컴", "crossout": "크로스아웃", "supermarket": "슈퍼마켓",
    "saints": "세인츠", "row": "로우", "third": "서드", "god": "갓",
    "middle": "미들", "earth": "어스", "shadow": "섀도우", "stray": "스트레이",
    "new": "뉴", "vegas": "베가스", "watch": "와치", "dogs": "독스",
    "outlast": "아웃라스트", "trials": "트라이얼", "getting": "게팅",
    "over": "오버", "it": "잇", "company": "컴퍼니", "heroes": "히어로즈",
    "mordhau": "모드하우", "reloaded": "리로디드", "stick": "스틱",
    "fight": "파이트", "darkest": "다키스트", "dungeon": "던전",
    "doom": "둠", "eternal": "이터널", "totally": "토탈리",
    "accurate": "어큐레이트", "stellaris": "스텔라리스", "come": "컴",
    "deliverance": "딜리버런스", "mordor": "모르도르", "fishing": "피싱",
    "planet": "플래닛", "warband": "워밴드", "rimworld": "림월드",
    "house": "하우스", "flipper": "플리퍼", "village": "빌리지",
    "assassins": "어쌔신", "creed": "크리드", "odyssey": "오디세이",
    "batman": "배트맨", "arkham": "아캄", "knight": "나이트",
    "oblivion": "오블리비언", "remastered": "리마스터", "far": "파",
    "starfield": "스타필드", "split": "스플릿", "fiction": "픽션",
    "frontier": "프론티어", "little": "리틀", "nightmares": "나이트메어",
    "beat": "비트", "saber": "세이버", "escape": "이스케이프",
    "backrooms": "백룸", "enshrouded": "인슈라우디드", "battlefront": "배틀프론트",
    "classic": "클래식", "battlerite": "배틀라이트", "enter": "엔터",
    "gungeon": "건전", "oxygen": "옥시전", "included": "인클루디드",
    "tabletop": "테이블탑", "need": "니드", "speed": "스피드",
    "heat": "히트", "just": "저스트", "cause": "코즈", "tales": "테일즈",
    "arise": "어라이즈", "celeste": "셀레스트", "alyx": "알릭스",
    "dyson": "다이슨", "sphere": "스피어", "program": "프로그램",
    "anniversary": "애니버서리", "spider": "스파이더", "man": "맨",
    "gang": "갱", "beasts": "비스츠", "rising": "라이징", "balatro": "발라트로",
    "battlebit": "배틀비트", "reactive": "리액티브", "drop": "드롭",
    "plants": "플랜츠", "zombies": "좀비", "plague": "플래그",
    "frostpunk": "프로스트펑크", "inside": "인사이드", "lord": "로드",
    "rings": "링즈", "ascended": "어센디드", "jedi": "제다이",
    "fallen": "폴른", "order": "오더", "faster": "패스터", "than": "댄",
    "kingdom": "킹덤", "crowns": "크라운즈", "northgard": "노스가드",
    "dishonored": "디스아너드", "broforce": "브로포스", "content": "콘텐츠",
    "warning": "워닝", "origins": "오리진", "enemy": "에너미",
    "unknown": "언노운", "hotline": "핫라인", "miami": "마이애미",
    "ragnarok": "라그나로크", "total": "토탈", "american": "아메리칸",
    "crusader": "크루세이더", "killing": "킬링", "floor": "플로어",
    "teardown": "티어다운", "mirror": "미러", "titan": "타이탄",
    "quest": "퀘스트", "brotato": "브로테이토", "wolcen": "울센",
    "lords": "로드즈", "mayhem": "메이헴", "rogue": "로그", "trader": "트레이더",
    "limbo": "림보", "division": "디비전", "sniper": "스나이퍼",
    "elite": "엘리트", "ghost": "고스트", "recon": "리콘",
    "wildlands": "와일드랜드", "ultimate": "얼티밋", "chicken": "치킨",
    "horse": "호스", "realm": "렐름", "mad": "매드", "exalt": "엑절트",
    "golf": "골프", "with": "위드", "your": "유어", "friends": "프렌즈",
    "wrong": "롱", "number": "넘버", "mesa": "메사", "bloons": "블룬스",
    "battles": "배틀", "unity": "유니티", "enhanced": "인핸스드",
    "directors": "디렉터스", "cut": "컷", "torchlight": "토치라이트",
    "transformice": "트랜스포마이스", "helltaker": "헬테이커",
    "pathfinder": "패스파인더", "kingmaker": "킹메이커", "stay": "스테이",
    "out": "아웃", "kerbal": "커벌", "gone": "곤", "final": "파이널",
    "fantasy": "판타지", "street": "스트리트", "fighter": "파이터",
    "way": "웨이", "party": "파티", "animals": "애니멀즈",
    "filmmaker": "필름메이커", "expendabros": "익스펜더브로스",
    "dangerous": "데인저러스", "blockade": "블로케이드", "remnant": "렘넌트",
    "ashes": "애쉬즈", "liars": "라이어즈", "bar": "바", "kenshi": "켄시",
    "mine": "마인", "exodus": "엑소더스", "starbound": "스타바운드",
    "diablo": "디아블로", "edge": "엣지", "conan": "코난", "exiles": "엑자일즈",
    "engineers": "엔지니어", "heist": "하이스트", "empire": "엠파이어",
    "dragons": "드래곤즈", "dogma": "도그마", "cookie": "쿠키",
    "chained": "체인드", "dragon": "드래곤", "veilguard": "베일가드",
    "rome": "로마", "emperor": "엠퍼러", "ori": "오리", "blind": "블라인드",
    "codename": "코드네임", "cure": "큐어", "astroneer": "아스트로니어",
    "opposing": "어포징", "force": "포스", "isolation": "아이솔레이션",
    "alice": "앨리스", "madness": "매드니스", "returns": "리턴즈",
    "midnight": "미드나잇", "suns": "선즈", "south": "사우스", "park": "파크",
    "truth": "트루스", "mortal": "모탈", "kombat": "컴뱃", "tekken": "철권",
    "muse": "뮤즈", "soundpad": "사운드패드", "hero": "히어로",
    "siege": "시즈", "scholar": "스칼라", "first": "퍼스트",
    "awesome": "어썸", "adventures": "어드벤처", "captain": "캡틴",
    "spirit": "스피릿", "everlasting": "에버라스팅", "summer": "섬머",
    "crew": "크루", "savior": "세이비어", "devour": "디바우어",
    "ball": "볼", "fighterz": "파이터즈", "billions": "빌리언즈",
    "manor": "매너", "mafia": "마피아", "fistful": "피스트풀",
    "frags": "프랙스", "metal": "메탈", "gear": "기어",
    "revengeance": "리벤전스", "sparking": "스파킹", "guild": "길드",
    "car": "카", "mechanic": "메카닉", "long": "롱", "gray": "그레이",
    "zone": "존", "bless": "블레스", "unleashed": "언리쉬드",
    "red": "레드", "orchestra": "오케스트라", "heroes": "히어로즈",
    "rising": "라이징", "storm": "스톰", "biohazard": "바이오하자드",
    "firewatch": "파이어워치", "green": "그린", "hell": "헬",
    "stalker": "스토커", "chernobyl": "체르노빌", "bully": "불리",
    "scholarship": "스칼러십", "bodycam": "바디캠", "vietnam": "베트남",
    "last": "라스트", "my": "마이", "prey": "프레이", "zoo": "주",
    "sandstorm": "샌드스톰", "alan": "앨런", "wake": "웨이크",
    "hell": "헬", "let": "렛", "loose": "루스", "global": "글로벌",
    "domination": "도미네이션", "speedrunners": "스피드러너즈",
    "lost": "로스트", "castle": "캐슬", "warrior": "워리어",
    "hitman": "히트맨", "absolution": "앱솔루션", "code": "코드",
    "vein": "베인", "desert": "데저트", "ace": "에이스", "combat": "컴뱃",
    "skies": "스카이즈", "strinova": "스트리노바", "darktide": "다크타이드",
    "escapists": "이스케이피스트", "below": "빌로우", "walking": "워킹",
    "spore": "스포어", "origins": "오리진", "juarez": "후아레즈",
    "gunslinger": "건슬링어", "five": "파이브", "nights": "나이츠",
    "freddys": "프레디", "hellblade": "헬블레이드", "sacrifice": "새크리파이스",
    "soma": "소마", "buckshot": "벅샷", "roulette": "룰렛",
    "goat": "고트", "disco": "디스코", "elysium": "엘리시움",
    "papers": "페이퍼스", "please": "플리즈", "universe": "유니버스",
    "pre": "프리", "sequel": "시퀄", "eve": "이브", "slime": "슬라임",
    "rancher": "랜처", "state": "스테이트", "decay": "디케이",
    "juggernaut": "저거너트", "stanley": "스탠리", "parable": "패러블",
    "undecember": "언디셈버", "farside": "파사이드", "heart": "하트",
    "chornobyl": "초르노빌", "wrath": "래스", "righteous": "라이처스",
    "post": "포스트", "nuclear": "뉴클리어", "role": "롤", "playing": "플레잉",
    "cult": "컬트", "lamb": "램", "scum": "스컴", "berserker": "버서커",
    "khazan": "카잔", "adventure": "어드벤처", "capitalist": "캐피탈리스트",
    "magicka": "매지카", "amnesia": "앰네시아", "descent": "디센트",
    "defenders": "디펜더즈", "dome": "돔", "keeper": "키퍼",
    "orcs": "오크", "must": "머스트", "armored": "아머드", "core": "코어",
    "fires": "파이어", "rubicon": "루비콘", "deus": "데우스",
    "mankind": "맨카인드", "divided": "디바이디드", "layers": "레이어즈",
    "max": "맥스", "payne": "페인", "tsushima": "쓰시마",
    "super": "슈퍼", "meat": "미트", "boy": "보이", "gunfire": "건파이어",
    "reborn": "리본", "conflict": "컨플릭트", "solid": "솔리드",
    "phantom": "팬텀", "pain": "페인", "wolfenstein": "울펜슈타인",
    "carx": "카엑스", "drift": "드리프트", "enlisted": "인리스티드",
    "warmode": "워모드", "battlegrounds": "배틀그라운드",
    "darksiders": "다크사이더스", "deathinitive": "데피니티브",
    "katana": "카타나", "uno": "우노", "ultra": "울트라", "rumble": "럼블",
    "xenoverse": "제노버스", "coaster": "코스터", "noire": "누아르",
    "farming": "파밍", "trek": "트렉", "road": "로드", "asylum": "어사일럼",
    "runescape": "룬스케이프", "remastered": "리마스터", "chivalry": "시벌리",
    "neon": "네온", "abyss": "어비스", "dead": "데드", "deception": "디셉션",
    "operation": "오퍼레이션", "harsh": "하쉬", "doorstop": "도어스톱",
    "gorilla": "고릴라", "tag": "태그", "sleeping": "슬리핑",
    "children": "칠드런", "morta": "모르타", "toribash": "토리배시",
    "pico": "피코", "nier": "니어", "automata": "오토마타",
    "armed": "암드", "robber": "로버", "hacknet": "핵넷",
    "banished": "배니시드", "chess": "체스", "signalis": "시그날리스",
    "card": "카드", "shop": "샵", "spiral": "스파이럴",
    "modern": "모던", "warfare": "워페어", "world": "월드",
    "assassination": "어쌔시네이션", "dive": "다이브", "harder": "하더",
    "lobotomy": "로보토미", "corporation": "코퍼레이션",
    "foxhole": "폭스홀", "freddy": "프레디", "fazbears": "파즈베어",
    "pizzeria": "피체리아", "mewgenics": "뮤제닉스", "naruto": "나루토",
    "shippuden": "질풍전", "ninja": "닌자", "dune": "듄",
    "awakening": "어웨이크닝", "mechwarrior": "메크워리어",
    "solaris": "솔라리스", "miside": "미사이드",
}

_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_JONG = ["", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"]


def _syllable(cho: str, jung: str, jong: str = "") -> str:
    return chr(0xAC00 + (_CHO.index(cho) * 21 + _JUNG.index(jung)) * 28 + _JONG.index(jong))


def _transliterate_word(word: str) -> str:
    """영어 단어 하나를 한글 발음에 가깝게 옮긴다(검색 보조용)."""
    w = word.lower()
    w = re.sub(r"ph", "f", w)
    w = re.sub(r"ck", "k", w)
    w = re.sub(r"qu", "kw", w)
    w = re.sub(r"x", "ks", w)
    w = re.sub(r"tion$", "shun", w)
    w = re.sub(r"e$", "", w) if len(w) > 3 else w
    cons = {"b": "ㅂ", "c": "ㅋ", "d": "ㄷ", "f": "ㅍ", "g": "ㄱ", "h": "ㅎ",
            "j": "ㅈ", "k": "ㅋ", "l": "ㄹ", "m": "ㅁ", "n": "ㄴ", "p": "ㅍ",
            "r": "ㄹ", "s": "ㅅ", "t": "ㅌ", "v": "ㅂ", "w": "ㅇ", "y": "ㅇ", "z": "ㅈ"}
    vow = {"a": "ㅏ", "e": "ㅔ", "i": "ㅣ", "o": "ㅗ", "u": "ㅜ"}
    out: list[str] = []
    i = 0
    pending: str | None = None  # 다음 음절 초성
    while i < len(w):
        ch = w[i]
        if ch in vow:
            jung = vow[ch]
            if w[i:i + 2] in ("ai", "ay"):
                jung, i = "ㅐ", i + 1
            elif w[i:i + 2] in ("ea", "ee"):
                jung, i = "ㅣ", i + 1
            elif w[i:i + 2] in ("oo",):
                jung, i = "ㅜ", i + 1
            elif w[i:i + 2] in ("ou", "ow"):
                jung, i = "ㅏ", i + 1
            cho = pending or "ㅇ"
            pending = None
            jong = ""
            # 뒤 자음이 하나만 있고 그 뒤가 모음이 아니면 받침으로
            nxt = w[i + 1] if i + 1 < len(w) else ""
            nxt2 = w[i + 2] if i + 2 < len(w) else ""
            if nxt in cons and nxt not in "wy" and nxt2 not in vow:
                jong = {"ㄱ": "ㄱ", "ㄴ": "ㄴ", "ㄷ": "ㄷ", "ㄹ": "ㄹ", "ㅁ": "ㅁ",
                        "ㅂ": "ㅂ", "ㅅ": "ㅅ", "ㅈ": "ㅈ", "ㅋ": "ㄱ", "ㅌ": "ㅅ",
                        "ㅍ": "ㅂ", "ㅎ": ""}.get(cons[nxt], "")
                if jong:
                    i += 1
            out.append(_syllable(cho, jung, jong))
            i += 1
        elif ch in cons:
            if pending is not None:
                out.append(_syllable(pending, "ㅡ"))
            pending = cons[ch]
            if ch == "w" and i + 1 < len(w) and w[i + 1] in vow:
                pending = None
                jung = {"a": "ㅘ", "e": "ㅞ", "i": "ㅟ", "o": "ㅝ", "u": "ㅜ"}[w[i + 1]]
                out.append(_syllable("ㅇ", jung))
                i += 1
            i += 1
        else:
            i += 1
    if pending is not None:
        out.append(_syllable(pending, "ㅡ"))
    return "".join(out)


def korean_phonetic(name: str) -> str:
    tokens = re.findall(r"[A-Za-z]+|\d+", name)
    parts: list[str] = []
    for token in tokens:
        if token.isdigit():
            parts.append(token)
            continue
        # CamelCase 분리
        sub = re.findall(r"[A-Z]+(?=[A-Z][a-z])|[A-Z][a-z]+|[a-z]+", token) or [token]
        for piece in sub:
            ko = WORD_KO.get(piece.lower())
            parts.append(ko if ko is not None else _transliterate_word(piece))
    return " ".join(p for p in parts if p).strip()


def aliases_for(name: str, appid: int | None = None, name_ko: str | None = None) -> list[str]:
    aliases: list[str] = []
    seen: set[str] = set()

    def add(value: str | None):
        v = (value or "").strip()
        key = re.sub(r"[^a-z0-9가-힣]", "", v.lower())
        if v and key and key != re.sub(r"[^a-z0-9가-힣]", "", name.lower()) and key not in seen:
            seen.add(key)
            aliases.append(v)

    if appid:
        for alias in CURATED.get(int(appid), []):
            add(alias)
    add(name_ko)
    # 'Palworld / 팰월드'처럼 한·영이 함께 적힌 상점명은 나눠서도 넣는다.
    if name_ko:
        for piece in re.split(r"[/|]", name_ko):
            add(piece)
    phonetic = korean_phonetic(name)
    add(phonetic)
    add(phonetic.replace(" ", ""))
    # 숫자 로마자 표기(VI, IV 등)를 아라비아 숫자로도 찾게 한다.
    roman = {"ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "x": "10"}
    for token in re.findall(r"[A-Za-z]+", name):
        if token.lower() in roman:
            add(re.sub(rf"\b{token}\b", roman[token.lower()], name, flags=re.I))
    return aliases[:8]


def korean_name(name: str, appid: int | None = None, name_ko: str | None = None) -> str | None:
    """화면에 보여줄 한국어 이름. 공식 상점명·통용 표기만 쓰고 발음 별칭은 쓰지 않는다."""
    if re.search(r"[가-힣]", name):
        return name.strip()
    if name_ko and re.search(r"[가-힣]", name_ko):
        for piece in re.split(r"[/|]", name_ko):
            if re.search(r"[가-힣]", piece):
                return piece.strip()
    if appid:
        for alias in CURATED.get(int(appid), []):
            if re.search(r"[가-힣]", alias):
                return alias
    return None


_ROMAN = {"ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7",
          "viii": "8", "ix": "9", "x": "10", "xi": "11", "xii": "12",
          "xiii": "13", "xiv": "14", "xv": "15", "xvi": "16"}
_EDITION = re.compile(
    r"\b(enhanced|complete|definitive|remastered|remake|goty|game of the year|"
    r"director'?s cut|special|deluxe|ultimate|anniversary|edition|reloaded|"
    r"intergrade|windows|hd|vr)\b", re.I)


def _series_stem(name: str) -> str:
    head = re.split(r"[:–—]|\s-\s", re.sub(r"\s*\([^)]*\)\s*$", "", name.replace("®", "").replace("™", "")))[0]
    head = _EDITION.sub("", head)
    head = re.sub(r"\s+(?:[\d,]+|[IVX]+)\s*$", "", head, flags=re.I)
    return re.sub(r"\s+", " ", head.replace("®", "").replace("™", "")).strip().lower()


def _korean_stem(display: str) -> str:
    head = re.split(r"[:–—]|\s-\s", display.replace("®", "").replace("™", ""))[0]
    words = head.split()
    for i, w in enumerate(words):
        if i and re.fullmatch(r"\d+|RE\d+|[IVX]+", w, re.I):
            words = words[:i]
            break
    return " ".join(words).strip()


_SERIES_KO_STEM = {"ark": "아크", "warhammer": "워해머", "batman": "배트맨",
                   "mafia": "마피아", "total war": "토탈워",
                   "age of empires": "에이지 오브 엠파이어",
                   "the elder scrolls": "엘더스크롤", "call of duty": "콜 오브 듀티"}

def unify_series_names(games: list[dict]) -> int:
    """시리즈 표시명 언어 통일. 한국어 표기가 있는 시리즈의 빈 nameKo를
    형제 작품 한국어 어간으로 채우고, 어간이 다른 잘못 연결된 이름도 고친다.
    GTA 시리즈는 표시 단계(games.ts)에서 영어 GTA N으로 통일하므로 건드리지 않는다."""
    from collections import Counter, defaultdict
    groups: dict[str, list[dict]] = defaultdict(list)
    for game in games:
        stem = _series_stem(game.get("name") or "")
        if len(stem.replace(" ", "")) >= 3:
            groups[stem].append(game)
    changed = 0
    # 다른 게임과 똑같은 한국어 이름은 잘못 연결된 이름으로 본다(예: 카스 소스=식물 vs 좀비).
    from collections import Counter as _Counter
    ko_counts = _Counter(g["nameKo"] for g in games if g.get("nameKo"))
    for stem, group in groups.items():
        if len(group) < 2 or stem == "grand theft auto":
            continue
        if stem in {"left", "the", "life", "code", "love", "foundation", "trails"}:
            continue
        # 영어 제목 뒤에 한국어 제목을 붙인 이름은 한쪽 언어로 정리한다.
        has_pure_korean = any(re.match(r"^[가-힣]", g.get("nameKo") or "") for g in group)
        for game in group:
            ko = game.get("nameKo") or ""
            if re.match(r"^[A-Za-z]", ko) and re.search(r"[가-힣]", ko):
                game["nameKo"] = ko[re.search(r"[가-힣]", ko).start():].strip() if has_pure_korean else None
                changed += 1
        korean = [g for g in group if re.search(r"[가-힣]", g.get("nameKo") or "")]
        if not korean:
            continue
        ko_stem = _SERIES_KO_STEM.get(stem) or Counter(_korean_stem(g["nameKo"]) for g in korean).most_common(1)[0][0]
        for game in group:
            if game.get("nameKo"):
                game["nameKo"] = re.sub(r"\s+([IVX]+)$",
                    lambda m: " " + _ROMAN.get(m.group(1).lower(), m.group(1)), game["nameKo"])
            if re.search(r"[가-힣]", game.get("nameKo") or "") and ko_counts[game["nameKo"]] < 2:
                continue
            if re.search(r"[가-힣]", game.get("nameKo") or "") and _korean_stem(game["nameKo"]) == ko_stem \
                    and game["nameKo"] != ko_stem and not re.search(r"\d|[IVX]+\s*$", game.get("name") or ""):
                pass  # 같은 이름이 중복된 원작은 어간만 남긴다
            elif re.search(r"[가-힣]", game.get("nameKo") or "") and _korean_stem(game["nameKo"]) == ko_stem:
                continue
            name_words = (game.get("name") or "").replace("®", "").replace("™", "").split()
            rest = " ".join(name_words[len(stem.split()):])
            rest = re.sub(r"\s+", " ", _EDITION.sub("", rest.strip(" :–—-")).replace("®", "").replace("™", "").replace("(", " ").replace(")", " ")).strip()
            words = [_ROMAN.get(w.strip(":").lower(), w.strip(":")) for w in rest.split() if w not in {"-", "–", "—"} and not re.fullmatch(r"[\d,]{4,}", w.strip(":"))]
            suffix = " ".join(words).strip()
            game["nameKo"] = f"{ko_stem} {suffix}".strip() if suffix else ko_stem
            changed += 1
    return changed


if __name__ == "__main__":
    import json
    from pathlib import Path

    path = Path(__file__).resolve().parent.parent / "src" / "data" / "games-db.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    for game in data["games"]:
        game["aliases"] = aliases_for(game["name"], game.get("steamAppId"), game.get("nameKo"))
        ko = korean_name(game["name"], game.get("steamAppId"), game.get("nameKo"))
        if ko:
            game["nameKo"] = ko
    unify_series_names(data["games"])
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    with_ko = sum(1 for g in data["games"] if any(re.search(r"[가-힣]", a) for a in g["aliases"]))
    print(f"게임 {len(data['games'])}개 별칭 등록, 한국어 별칭 보유 {with_ko}개")
