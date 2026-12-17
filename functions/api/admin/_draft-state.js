/* 초안 생성 상태 판정. 서버(candidates.ts)와 테스트가 같은 기준을 쓴다.
   generating인데 heartbeat가 180초 이상 멈추면 죽은 작업으로 본다.
   단계 실행 중에는 heartbeat가 20초 간격으로 갱신되므로, 오래 걸리는
   정상 단계가 stale로 오인되지 않는다. */
export const DRAFT_STALE_MS = 180000;
export const DRAFT_STAGE_LABELS = {
  material: "출처 재료 수집",
  research: "조사",
  planning: "기획",
  writing: "작성",
  fact_check: "사실 검증",
  editing: "편집과 품질 게이트",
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
