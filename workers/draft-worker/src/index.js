/* 메타스펙 초안 백그라운드 워커.
   관리자 화면 요청은 작업 등록만 하고 바로 반환한다. 실제 단계 실행은
   큐 소비자(최대 15분)에서 돌고, 실행 본체는 Pages 함수에 남아
   Gemini 키 같은 기존 비밀값을 그대로 쓴다. 소비자에서 Pages로
   스트리밍 응답을 끝까지 읽어 동기 응답 제한(약 125초)에 걸리지
   않게 한다. 작업 진위 확인은 후보 상태에 저장된 attemptId로 한다. */
const BACKGROUND_URL = "https://metaspecdaily.com/api/admin/operations";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/enqueue") {
      return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    const body = await request.json().catch(() => null);
    const candidateId = Number(body?.candidateId);
    const attemptId = String(body?.attemptId || "");
    if (!Number.isInteger(candidateId) || candidateId <= 0 || !/^[0-9a-f-]{36}$/i.test(attemptId)) {
      return Response.json({ ok: false, error: "invalid_job" }, { status: 400 });
    }
    await env.DRAFT_QUEUE.send({
      candidateId,
      attemptId,
      stopBeforePublish: Boolean(body?.stopBeforePublish),
      actor: String(body?.actor || "background").slice(0, 80),
    });
    return Response.json({ ok: true, queued: true, candidateId }, { status: 202 });
  },

  async queue(batch) {
    for (const message of batch.messages) {
      const job = message.body || {};
      try {
        const response = await fetch(BACKGROUND_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "advance_draft_background",
            candidateId: job.candidateId,
            attemptId: job.attemptId,
            stopBeforePublish: Boolean(job.stopBeforePublish),
            actor: job.actor || "background",
          }),
        });
        /* 스트림을 끝까지 읽는 동안 Pages 실행이 이어진다. */
        const text = await response.text();
        if (!response.ok) throw new Error("background HTTP " + response.status + ": " + text.slice(0, 200));
        message.ack();
      } catch (error) {
        console.error("draft background job failed", job.candidateId, String(error?.message || error));
        /* 큐 재시도는 wrangler 설정의 max_retries까지만. 초안 자체
           실패는 Pages가 후보 상태에 사유를 남기고 스트림을 정상
           종료하므로 여기서 무한 재시도하지 않는다. */
        message.retry({ delaySeconds: 30 });
      }
    }
  },
};
