import fs from "node:fs";
const read=(p)=>fs.readFileSync(p,"utf8");
const grid=read("src/components/portal/GalleryGrid.astro");
const page=read("src/pages/community/gallery.astro");
const gamePage=read("src/pages/games/[slug]/gallery.astro");
const detail=read("functions/community/posts/[id].ts");
const css=read("src/styles/global.css");
const checks=[
 [css.includes(".gallery-masonry{columns:2")&&css.includes("columns:4")&&css.includes("break-inside:avoid"),"masonry density"],
 [!grid.includes("aspect-[4/3]")&&!grid.includes("object-cover"),"no forced crop"],
 [grid.includes("image_width")&&grid.includes("image_count")&&grid.includes("like_count")&&grid.includes("comment_count"),"item meta"],
 [grid.includes("q.set('q'")&&grid.includes("q.set('page'")&&grid.includes("pagination-link"),"search/pagination"],
 [grid.includes("검색 결과가 없습니다")&&grid.includes("data-gallery-game-filter"),"empty/filter state"],
 [page.includes("eligibleHubs")&&page.includes('id="gallery-q"')&&page.includes("sort=comments"),"game filter/search/sort"],
 [gamePage.includes("game-gallery-q")&&gamePage.includes("전체 갤러리"),"game gallery search"],
 [detail.includes("fromGallery")&&detail.includes("media-empty")&&detail.includes("연결된 게임"),"detail gallery variant"],
 // 전체 게임/최신순 칩은 자기가 정하는 파라미터를 현재 URL에서 다시 붙이면 안 된다(필터 해제 불가 회귀)
 [grid.includes("const controlled = a.hasAttribute('data-gallery-game-filter') ? 'game'")&&grid.includes("if (key === controlled) continue;"),"filter clear not re-preserved"],
 // 선택 표시(aria-current)는 링크 확정 뒤에 계산해야 최종 href와 일치한다
 [grid.indexOf("data-preserve-params")<grid.indexOf("data-gallery-game-filter]').forEach")&&grid.indexOf("선택 표시는 최종 링크 기준")>grid.indexOf("data-preserve-params"),"aria-current after href finalize"],
];
for(const [ok,name] of checks){ if(!ok){ console.error("fail",name); process.exit(1);} }
console.log("section9 gallery ok");
