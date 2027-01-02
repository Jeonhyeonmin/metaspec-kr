import { INSTAGRAM_PUBLISHING_ENABLED } from "./_social-stop.js";
/* 기사 발행마다 캐러셀 마지막 영상과 릴스 v7 영상을 함께 만든다.
   자동 발행 커밋은 GITHUB_TOKEN 푸시라 push 트리거 워크플로가 실행되지
   않으므로 발행·백필·크론이 workflow_dispatch로 직접 깨운다.
   둘 중 하나라도 없으면 디스패치한다. 캐러셀 영상만 보고 준비 완료로
   처리하면 릴스가 영원히 안 만들어진다. */
export async function dispatchVideoWorkflow(env: any, slug: string): Promise<string> {
  if (!INSTAGRAM_PUBLISHING_ENABLED) return "video_dispatch:disabled:instagram_publishing_stopped";
  const token = String(env.GITHUB_TOKEN || env.GH_TOKEN || "").trim();
  if (!token) return "video_dispatch:config_missing:GITHUB_TOKEN";
  try {
    const r = await fetch("https://api.github.com/repos/Jeonhyeonmin/metaspec-kr/actions/workflows/x-video.yml/dispatches", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "metaspec-sns-automation" },
      body: JSON.stringify({ ref: "main", inputs: { slug } }),
    });
    if (r.status === 204) return "video_dispatch:ok";
    return `video_dispatch:failed:${r.status}:${(await r.text()).slice(0, 160)}`;
  } catch (err: any) {
    return `video_dispatch:error:${String(err?.message || err).slice(0, 160)}`;
  }
}

export async function ensureArticleVideo(env: any, slug: string): Promise<string> {
  if (!INSTAGRAM_PUBLISHING_ENABLED) return "video_dispatch:disabled:instagram_publishing_stopped";
  const encoded = encodeURIComponent(slug);
  const [carousel, reels] = await Promise.all([
    fetch(`https://metaspecdaily.com/sns-video/${encoded}.mp4`, { method: "HEAD" }).catch(() => null),
    fetch(`https://metaspecdaily.com/sns-video/${encoded}-reels.mp4`, { method: "HEAD" }).catch(() => null),
  ]);
  if (carousel?.ok && reels?.ok) return "video_dispatch:already_ready";
  const missing = [!carousel?.ok ? "carousel" : "", !reels?.ok ? "reels" : ""].filter(Boolean).join("+");
  const result = await dispatchVideoWorkflow(env, slug);
  return `${result}:missing=${missing}`;
}
