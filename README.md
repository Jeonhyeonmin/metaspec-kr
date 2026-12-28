# 메타스펙 (METASPEC)

메타스펙(METASPEC)은 게임 소식과 리뷰, 게임별 정보와 커뮤니티, 출시 일정, 메타스펙 스코어를 데이터로 분석해 한곳에서 제공하는 게임 포털입니다.

- 공식 사이트: https://metaspecdaily.com
- 사이트 소개: https://metaspecdaily.com/about/
- X: https://x.com/metaspecdaily
- RSS: https://metaspecdaily.com/rss.xml

이 저장소는 메타스펙 웹사이트의 소스 코드입니다. Astro 정적 사이트로 제작했으며, Steam 공식 뉴스와 상점·유저 리뷰 데이터를 바탕으로 GitHub Actions가 6시간마다 새 기사 생성을 시도합니다.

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

공식 도메인은 https://metaspecdaily.com 입니다. Cloudflare Pages 프로젝트 `metaspec-kr`가 이 저장소의 `main` 브랜치를 빌드해 배포합니다.
<!-- redeploy: SNS token refresh 2026-12-28 -->
