/* 초안 생성 상태 판정. 서버(candidates.ts)와 테스트가 같은 기준을 쓴다.
   한 advance 요청은 아래 단계 마감 안에 반드시 응답한다. 예전에는
   첫 AI 호출 120초 뒤에 재작성 마감 150초를 새로 시작해 작성·편집
   한 단계가 최대 270초까지 늘어났고, 화면 180초·stale 180초를
   넘겨 시간 초과로 굳었다. 이제 초기 호출과 재작성이 같은 단계
   예산을 나눠 쓴다. */
export const DRAFT_STAGE_DEADLINE_MS = 90000;
export const DRAFT_STALE_MS = 150000;
export const AGENT_TIME_BUDGETS = {
  research: { initialMs: 60000, rewriteMs: 0, maxOutputTokens: 2048 },
  planning: { initialMs: 55000, rewriteMs: 0, maxOutputTokens: 1536 },
  writing: { initialMs: 65000, rewriteMs: 20000, maxOutputTokens: 6144 },
  fact_check: { initialMs: 55000, rewriteMs: 0, maxOutputTokens: 2048 },
  editing: { initialMs: 65000, rewriteMs: 20000, maxOutputTokens: 6144 },
};
export const DRAFT_STAGE_LABELS = {
  material: "출처 재료 수집",
  research: "조사",
  planning: "기획",
  writing: "작성",
  fact_check: "사실 검증",
  editing: "편집과 품질 게이트",
  expand: "분량 보강",
  done: "완료",
};
export function parseDbTime(value) {
  if (!value) return 0;
  const text = String(value);
  const parsed = Date.parse(text.includes("T") ? text : text.replace(" ", "T") + "Z");
  return Number.isFinite(parsed) ? parsed : 0;
}
export function draftUiState(row, now = Date.now()) {
  const status = row?.draft_status || (row?.draft_started_at && !row?.draft_error ? "generating" : row?.draft_error ? "failed" : "idle");
  if (status !== "generating") return status === "failed" || row?.draft_error ? "failed" : "idle";
  const heartbeat = parseDbTime(row?.draft_heartbeat_at) || parseDbTime(row?.draft_started_at);
  if (!heartbeat || now - heartbeat > DRAFT_STALE_MS) return "stale";
  return "generating";
}
export function isStaleDraft(row, now = Date.now()) {
  return draftUiState(row, now) === "stale";
}
