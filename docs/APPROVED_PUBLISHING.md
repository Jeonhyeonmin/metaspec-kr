# Approved Article Publishing Pipeline (6단계)

승인된 기사만 Markdown으로 생성해 GitHub에 반영하고, 그 커밋으로 Cloudflare Pages 배포가 시작됩니다. 최종 발행 실행은 admin 운영자만 할 수 있습니다.

## 발행 조건 (발행 시점 재검증)

`POST /api/admin/articles/:id/publish` (admin + CSRF)는 실행 직전에 다음을 모두 다시 확인합니다. 하나라도 실패하면 발행하지 않습니다.

1. 기사 상태가 `approved`이거나, 예약 시각이 지난 `scheduled`일 것
2. 최신 사람 검수(`reviewer_type=human`) 결정이 `approved`일 것 (이후 수정 요청·반려가 있으면 차단)
3. Editorial Quality Gate 최신 결과가 `publish_candidate`이고, 게이트 이후 기사가 수정되지 않았을 것 (콘텐츠 해시 대조)
4. 같은 슬러그의 발행·예약 기사가 없을 것 (중복 방지)
5. 같은 콘텐츠 해시의 발행 기록이 없을 것 (중복 방지)
6. GitHub `src/content/posts/<slug>.md` 파일이 없을 것. 있으면 덮어쓰지 않고 409로 차단합니다. 단, 같은 기사 id와 해시의 파일이면 이미 발행된 것으로 반환합니다.

## Markdown 생성

기존 독자 콘텐츠 스키마(`src/content.config.ts`)에 맞춰 frontmatter를 생성합니다: `title`, `pubDate`, `description`, `category`(게임 소식/게임 리뷰/트렌드/유출 검증으로 매핑), `status: published`, `gameTitle`, `tags`, 그리고 추적용 `editorialArticleId`, `editorialContentHash`.

## GitHub 반영과 배포

- GitHub Contents API로 새 파일만 생성합니다 (기존 파일 수정·덮어쓰기 없음). 커밋 메시지는 `publish: <제목>`입니다.
- `main` 커밋이 Cloudflare Pages 배포를 트리거합니다. 응답에 커밋 SHA와 URL이 포함됩니다.
- 발행 기록은 `publish_records`(`migrations-editorial/0004_publish_records.sql`)에 저장되고, 기사와 후보 상태가 `published`로 갱신됩니다.
- `dryRun: true`로 호출하면 GitHub 반영 없이 재검증 결과와 생성될 Markdown을 미리 볼 수 있습니다. 관리자 화면 Article Detail의 발행 미리보기 버튼이 이를 사용합니다.

## 필수 설정

Cloudflare Pages 환경변수 `GITHUB_TOKEN`에 이 저장소의 contents 쓰기 권한이 있는 토큰을 설정하세요. 선택: `GITHUB_REPO`(기본 `Jeonhyeonmin/metaspec-kr`), `GITHUB_BRANCH`(기본 `main`). 토큰이 없으면 실제 발행은 503으로 차단되고 dry-run 미리보기만 가능합니다.
