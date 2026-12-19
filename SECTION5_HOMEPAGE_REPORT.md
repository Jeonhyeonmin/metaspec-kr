# Section 5 홈페이지 전면 리디자인 보고

## 구조 (섹션 상한 5개, 같은 기사 반복 금지)
1. Featured Editorial: 대표 기사(다크 히어로) + Also Today 3건
2. Trending Games: 게임 허브 카드 8개(최근 기사 순, 실제 기사 수)
3. Latest News 텍스트 행 8건 + 우측 레일 Data Signal(스팀 긍정률, 수집 기준 표기)과 Rumor Verification(신빙성 점수)
4. Deep Analysis 다크 밴드 2건 + Industry Trends 3건
5. Reviews 3건(리뷰 3편 이상일 때만)
- Community Activity·Latest Gallery는 실제 게시글이 있을 때만 API 응답으로 열립니다. 게시글 0건인 지금은 숨겨져 가짜 활동이 없습니다.

## 제거한 것
할인·스팀 추세·투표·인기 기사·관심 게임·일정·서버 상태·조건별 찾기 위젯 모음을 홈에서 걷어냈습니다. 기능 자체는 각 전용 페이지에 남아 있습니다. 홈 내 검색 필터 스크립트는 통합 검색으로 리디렉션으로 교체했습니다.

## 검증
- 빌드 통과, JS 테스트 전체 통과(신규 test_section5_homepage 포함, 옛 홈 구조 전제 테스트 3종은 새 구조 기준으로 갱신)
- 모바일 순서: 대표 기사 → 게임 탐색 2열 → 최신 기사 → 데이터·유출 → 분석 → 리뷰
