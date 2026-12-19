import fs from "node:fs";
const read=(p)=>fs.readFileSync(p,"utf8");
const shell=read("src/components/portal/CommunityShell.astro");
const board=read("src/components/portal/BoardList.astro");
const write=read("src/pages/community/write.astro");
const detail=read("functions/community/posts/[id].ts");
const css=read("src/styles/global.css");
const checks=[
 [shell.includes("max-w-[960px]")&&shell.includes('id="board-q"'),"masthead/search"],
 [board.includes("q.set('q'")&&board.includes("pagination-link"),"search/pagination"],
 [write.includes("preview-toggle")&&write.includes("ms-write-draft"),"preview/draft"],
 [detail.includes("ensurePortalSchema")&&detail.includes("esc(post.body)")&&detail.includes("댓글"),"detail backend state"],
 [css.includes(".pagination-link")&&css.includes(".write-preview"),"css"],
];
for(const [ok,name] of checks){ if(!ok){ console.error("fail",name); process.exit(1);} }
console.log("section8 community ok");
