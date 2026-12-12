# 메타스펙 (MetaSpec)

PC · 콘솔 · 인디 전 장르 게임 트렌드(Meta) & 유저 데이터·사양(Spec) 분석 웹진입니다.

Astro 정적 사이트로 제작했으며, Steam 공식 뉴스와 상점·유저 리뷰 데이터를 바탕으로
GitHub Actions가 6시간마다 새 기사 생성을 시도합니다.

## 로컬 실행

```sh
npm install
npm run dev
```

프로덕션 빌드:

```sh
npm run build
```

## 콘텐츠 구조

- `src/content/posts/` — 마크다운 기사
- `src/content.config.ts` — Astro Content Layer 컬렉션과 스키마
- `src/data/processed.json` — 중복 발행 방지 기록
- `scripts/fetch_and_parse.py` — Steam 데이터 수집 및 Gemini 기사 생성
- `.github/workflows/update-content.yml` — 6시간 주기 자동 업데이트

자동 기사 생성을 실행하려면 GitHub 저장소 Secrets에 `GEMINI_API_KEY`를 등록해야 합니다.

## 배포

현재 Astro `site` 값은 임시 주소인 `https://metaspec-kr.pages.dev`로 설정되어 있습니다.
