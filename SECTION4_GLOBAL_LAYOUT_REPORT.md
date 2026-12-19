# Section 4 글로벌 레이아웃 보고서

- 헤더: 다크 존 유지, 상단 오렌지 신호선(3px), 메뉴 6개(소식·리뷰·분석·유출 검증·게임·커뮤니티), 검색 제안, 로그인·회원가입, 1024px 미만 햄버거 드로어.
- 드로어: 그룹 메뉴, Escape 닫기, 포커스 트랩(Tab 순환), 닫을 때 열기 버튼으로 포커스 복귀, 본문 스크롤 잠금.
- 푸터: 브랜드 소개, 주요 메뉴·콘텐츠·운영 정책 3열, X·이메일, 저작권.
- 토큰: 새 디자인 시스템 값으로 정렬(ink #16191E, 표면 단계, 상태 색상, 반경 0/입력 4/칩 999, z-index·모션 토큰).
- 글로벌 컴포넌트 CSS: breadcrumb, select, dropdown, modal, pagination, loading/error/skeleton, 기존 button/input/toast/filter/empty 유지.
- 검증: 빌드 통과(Pagefind 36페이지), JS 테스트 전체 통과, 신규 test_section4_global.mjs.
- 한계: 실브라우저 1440/1024/768/390 확인은 부모 에이전트 몫. 회원 메뉴는 인증 미연결 상태라 로그인·회원가입 링크만 노출.
