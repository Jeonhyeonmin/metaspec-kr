/**
 * 게시글 상세 SSR 골격 (Phase 4).
 * Phase 2 결정: 게시글 상세는 클라이언트 fetch 전용이 아니라 서버에서 HTML을 렌더링한다.
 * Phase 5에서 D1 posts 조회로 제목·본문·작성자를 이 템플릿에 채운다.
 * 지금은 데이터가 없으므로 존재하지 않는 글을 지어내지 않고 준비 중 상태를 렌더링한다.
 */
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export async function onRequest(context: any) {
  const id = String(context.params.id ?? '');
  if (!/^\d+$/.test(id)) return new Response('Not Found', { status: 404 });
  const canonical = `https://metaspecdaily.com/community/posts/${id}/`;
  const fromGallery = new URL(context.request.url).searchParams.get('from') === 'gallery';
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${fromGallery ? '갤러리 이미지' : '게시글'} | 메타스펙 커뮤니티</title>
<meta name="description" content="메타스펙 커뮤니티 게시글입니다." />
<link rel="canonical" href="${canonical}" />
<meta name="robots" content="noindex, follow" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="메타스펙" />
<meta property="og:title" content="${fromGallery ? '갤러리 이미지' : '게시글'} | 메타스펙 커뮤니티" />
<meta property="og:url" content="${canonical}" />
<style>
body{margin:0;background:#F2F4F7;color:#111827;font-family:Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif;word-break:keep-all}
header{background:#16191E;color:#fff}
.wrap{max-width:1240px;margin:0 auto;padding:0 16px}
.bar{display:flex;align-items:center;gap:20px;min-height:64px}
.bar a{color:#B6BEC9;text-decoration:none;font-weight:700;font-size:15px}
.bar a:first-child{color:#fff;font-weight:800;letter-spacing:-.02em}
main{max-width:760px;margin:0 auto;padding:40px 16px 80px}
.kicker{font-size:11px;font-weight:800;letter-spacing:.08em;color:#C2410C;text-transform:uppercase}
h1{font-size:28px;line-height:1.25;letter-spacing:-.03em;margin:8px 0 0}
.meta{margin-top:12px;padding-bottom:20px;border-bottom:1px solid #E2E5EA;color:#4B5563;font-size:14px}
.body{margin-top:24px;font-size:15px;line-height:1.65;color:#374151}
.actions{margin-top:32px;display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:1px solid #C9D0DA;border-radius:4px;background:#fff;color:#111827;font-weight:700;text-decoration:none;font-size:15px}
.btn.primary{background:#C2410C;border-color:#C2410C;color:#fff}
.btn:disabled{opacity:.55;cursor:not-allowed}
figure.media{margin:24px 0 0}
figure.media img{display:block;width:100%;height:auto;max-height:80dvh;object-fit:contain;background:#16191E}
.media-empty{display:flex;align-items:center;justify-content:center;min-height:280px;padding:24px;border:1px dashed #C9D0DA;background:#fff;color:#4B5563;font-size:15px;line-height:1.65;text-align:center}
</style>
</head>
<body>
<header><div class="wrap bar"><a href="/">METASPEC</a><a href="/community/">커뮤니티</a><a href="/games/">게임</a><a href="/search/">검색</a></div></header>
<main>
<p class="kicker">${fromGallery ? 'Gallery' : 'Community'}</p>
<h1>${fromGallery ? '이미지를 불러올 수 없습니다' : '게시글을 불러올 수 없습니다'}</h1>
<p class="meta">${fromGallery ? '갤러리 글' : '게시글'} ${esc(id)} · 회원 기능이 연결되면 이 주소에서 ${fromGallery ? '이미지와 작성자, 연결된 게임' : '본문과 댓글'}을 볼 수 있습니다.</p>
${fromGallery ? '<figure class="media"><div class="media-empty">회원 기능이 연결되면 이 자리에서 이미지를 원본 비율로 크게 볼 수 있습니다.</div></figure>' : ''}
<p class="body">커뮤니티는 회원 가입과 함께 열립니다. 지금은 게임 허브와 기사에서 관련 내용을 먼저 확인해 보세요.</p>
<div class="actions"><button class="btn" type="button" disabled title="회원 기능 연결 후 사용할 수 있습니다">${fromGallery ? '좋아요' : '추천'}</button><button class="btn" type="button" disabled title="회원 기능 연결 후 사용할 수 있습니다">신고</button><a class="btn primary" href="${fromGallery ? '/community/gallery/' : '/community/'}">${fromGallery ? '갤러리로 이동' : '커뮤니티로 이동'}</a><a class="btn" href="/games/">게임 목록 보기</a></div>
${fromGallery ? '<section aria-label="연결된 게임" style="margin-top:40px;border-top:1px solid #E2E5EA;padding-top:20px"><h2 style="font-size:18px;margin:0">연결된 게임</h2><p class="body">회원 기능이 연결되면 이 이미지가 속한 게임 허브와 같은 게임의 다른 이미지가 여기에 연결됩니다.</p></section>' : ''}
<section aria-label="댓글" style="margin-top:40px;border-top:1px solid #E2E5EA;padding-top:20px"><h2 style="font-size:18px;margin:0">댓글</h2><p class="body">회원 기능이 연결되면 이 자리에서 댓글과 대댓글을 볼 수 있습니다.</p></section>
<section aria-label="관련 게시글" style="margin-top:24px;border-top:1px solid #E2E5EA;padding-top:20px"><h2 style="font-size:18px;margin:0">관련 게시글</h2><p class="body">같은 게임의 게시글이 쌓이면 여기에 연결됩니다.</p></section>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
