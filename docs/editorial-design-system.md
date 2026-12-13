# METASPEC Editorial Design System

## 현재 디자인 분석 (2026-12-13)

- Astro + Tailwind, 콘텐츠 컬렉션 카테고리는 `게임 소식 / 게임 리뷰 / 트렌드 / 유출 검증` 네 가지다.
- `src/styles/tokens.css`는 따뜻한 종이색 캔버스(#FAFAF8), 잉크 텍스트, 오렌지 액센트, 헤어라인, 2px 카드 반경을 이미 정의했지만 색상 토큰뿐이었다.
- 홈은 키커·헤드라인·메타 클래스 상수와 헤어라인 목록(`divide-y`)을 인라인으로 반복했고, 기사 상세는 배지·제목·`.prose`·댓글·관련 기사 구조를 카테고리와 무관하게 동일하게 렌더링했다.
- 따라서 재작성이 아니라 기존 구조 위에 토큰과 변형 레이어를 얹는 방식을 택했다.

## 디자인 토큰

`src/styles/tokens.css`에 `--editorial-*` 토큰을 추가했다. 기존 토큰 값은 바꾸지 않았다.

- 변형 색상: News 코발트, Review 기존 오렌지, Analysis 틸, Trend 바이올렛. 각각 soft 배경색과 다크 모드 값을 함께 정의한다.
- 타이포그래피: `--editorial-text-*`, `--editorial-leading-*`, `--editorial-tracking-*` (키커 트래킹, 디스플레이 자간).
- 간격 `--editorial-space-1..12`, 반경 `--editorial-radius-sm/md/lg`, 본문 폭 `--editorial-measure(-wide)`, 그림자, 모션.
- `--color-accent`, `--color-text-muted`, `--color-border`는 기존 토큰의 별칭으로, 라이트/다크 모두에서 재정의한다.

## 레이아웃 변형

카테고리에서 변형을 파생하므로 기존 기사 프론트매터를 수정하지 않는다 (`src/lib/editorial.ts`).

| 카테고리 | 변형 | 컴포넌트 | 성격 |
| --- | --- | --- | --- |
| 게임 소식 | news | `NewsLayout` | 리드 중심, 강한 룰 |
| 게임 리뷰 | review | `ReviewLayout` | SPEC 점수·판정 강조 |
| 유출 검증 | analysis | `AnalysisLayout` | 표·수치 정렬, 검증 판정 |
| 트렌드 | trend | `TrendLayout` | 넓은 본문 폭, 확장 키커 |

공통 컴포넌트: `EditorialLayout`(header/default/aside 슬롯), `EditorialKicker`, `EditorialCard` (`src/components/editorial/`). 스타일은 `src/styles/editorial.css`가 `global.css`에서 tokens 다음에 임포트된다.

## 기존 콘텐츠 적용

- 기사 상세(`src/pages/posts/[...slug].astro`): `<article>`에 `data-editorial-variant`를 추가하고 배지 앞에 `EditorialKicker`를 넣었다. 제목·본문·댓글·관련 기사·SEO 메타·URL은 그대로다.
- 홈 목록(`src/pages/index.astro`): 카드 행에 `data-editorial-variant`를 추가해 왼쪽 인셋 액센트 바와 배지 색으로 변형을 구분한다. 목록 리듬(헤어라인)은 유지한다.
- 새 페이지를 만들 때는 위 변형 컴포넌트를 직접 사용한다.

## 보존 원칙

- URL, canonical, OG/JSON-LD, 기사 본문, 댓글(Giscus) 마크업을 변경하지 않는다.
- 기존 레이아웃 폭과 그리드를 바꾸지 않는다. 변형은 색·룰·키커·표 정렬 같은 에디토리얼 신호만 바꾼다.
- 새 토큰은 추가만 하고 기존 토큰 값을 재정의하지 않는다.

## 검증 체크리스트

- [ ] `npm run build` 성공, CI 통과
- [ ] 모바일(≤640px): 키커 축소, 헤더 간격 축소, 본문 h2 패딩 축소 확인
- [ ] 데스크톱(≥1024px): Analysis/Trend 본문 폭, 홈 목록 인셋 바 확인
- [ ] 다크 모드에서 네 변형 액센트/soft 배경 대비 확인
- [ ] 기사 URL·댓글·관련 기사 링크가 배포 전과 동일한지 확인
- [ ] Cloudflare Pages 배포 Success 후 라이브 홈/기사 확인
