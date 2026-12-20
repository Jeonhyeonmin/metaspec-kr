import fs from "node:fs";
const read=(p)=>fs.readFileSync(p,"utf8");
const login=read("src/pages/login.astro"),signup=read("src/pages/signup.astro"),settings=read("src/pages/settings.astro"),profile=read("src/pages/profile/[username].astro");
const comm=read("src/pages/admin/community.astro"),games=read("src/pages/admin/games.astro");
const css=read("src/styles/global.css"),admin=read("src/styles/admin.css"),layout=read("src/layouts/AdminLayout.astro");
const checks=[
 [login.includes("account-shell")&&login.includes("account-switch")&&login.includes("아직 연결되지 않았습니다")&&login.includes("disabled"),"login honest disabled"],
 [signup.includes("account-switch")&&signup.includes("계정이 만들어지지 않으며"),"signup honest"],
 [settings.includes("계정 정보")&&settings.includes("개인정보와 탈퇴")&&settings.includes("비밀번호와 세션"),"settings sections"],
 [profile.includes("profile-stats")&&profile.includes("집계가 없어 비워 둡니다"),"profile no fake counts"],
 [comm.includes("캠페인 등록·수정")&&comm.includes("이벤트 추첨·당첨자")&&comm.includes("신고 관리")&&comm.includes("회원 관리")&&comm.includes("개인정보 요구")&&comm.includes("감사 기록")&&comm.includes("broadcast-test"),"admin community queues + existing tools"],
 [games.includes("admin-table")&&games.includes("허브 공개")&&games.includes("게임 미연결 기사"),"admin games table"],
 [css.includes(".account-masthead{border-top:3px")&&css.includes(".account-panel .portal-input[disabled]"),"account css"],
 [admin.includes("--text-muted:#5B6472")&&admin.includes(".admin-side{background:var(--dark-zone)")&&admin.includes(".queue-card"),"admin contrast/dark side"],
 [layout.includes("/api/admin/session")&&layout.includes("x-csrf-token"),"admin auth preserved"],
];
for(const [ok,name] of checks){ if(!ok){ console.error("fail",name); process.exit(1);} }
console.log("section10 account admin ok");
