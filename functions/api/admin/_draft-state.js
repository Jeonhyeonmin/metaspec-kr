/* 초안 생성 상태 판정. 서버(candidates.ts)와 테스트가 같은 기준을 쓴다.
   한 advance 요청은 아래 단계 마감 안에 반드시 응답한다. 예전에는
   첫 AI 호출 120초 뒤에 재작성 마감 150초를 새로 시작해 작성·편집
   한 단계가 최대 270초까지 늘어났고, 화면 180초·stale 180초를
   넘겨 시간 초과로 굳었다. 이제 초기 호출과 재작성이 같은 단계
   예산을 나눠 쓴다. */
export const DRAFT_STAGE_DEADLINE_MS = 90000;
export const DRAFT_STALE_MS = 150000;
export const AGENT_TIME_BUDGETS = {
  research: { initialMs: 40000, rewriteMs: 0, maxOutputTokens: 2048 },
  planning: { initialMs: 35000, rewriteMs: 0, maxOutputTokens: 1536 },
  writing: { initialMs: 50000, rewriteMs: 20000, maxOutputTokens: 6144 },
  fact_check: { initialMs: 40000, rewriteMs: 0, maxOutputTokens: 2048 },
  editing: { initialMs: 50000, rewriteMs: 20000, maxOutputTokens: 6144 },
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

/* 자동 재시도 정책. 단계 상태(draft_state_json)가 보존되므로 일시
   오류는 같은 단계부터 다시 실행하면 된다. 예전에는 오류 종류를
   가리지 않고 즉시 failed로 바꿔, 429·시간 초과·JSON 파싱 실패
   같은 일시 오류까지 사람이 매번 다시 눌러야 했다. 재시도해도
   결과가 같은 오류(편집 보류, 키 미설정, 모델 없음, 주장 없음)는
   즉시 실패로 남겨 할당량과 시간을 낭비하지 않는다. */
export const DRAFT_STAGE_MAX_RETRIES = 3;
export const DRAFT_STALE_MAX_RECOVERIES = 3;
/* 단계 재시도(3회)를 소진해 failed가 돼도 일시 오류면 사람이 다시
   누르지 않아도 쿨다운 뒤 자동으로 재개한다. 연결 실패·과부하·한도는
   시간이 지나면 풀리는 장애라, failed로 굳혀 두면 후보가 영원히
   멈춘다. 무한 재시도는 막는다: 자동 복구 라운드는 최대 2회,
   라운드 사이 쿨다운 60초. */
export const DRAFT_AUTO_RECOVERY_MAX = 2;
export const DRAFT_AUTO_RECOVERY_COOLDOWN_MS = 60000;
const TERMINAL_DRAFT_CODES = new Set([
  "editorial_hold",
  "ai_not_configured",
  "fact_check_no_claims",
  "image_candidates_short",
  "post_rules_blocked",
]);
export function isRetryableDraftError(error) {
  if (!error) return false;
  if (TERMINAL_DRAFT_CODES.has(error.code)) return false;
  const raw = String(error.message || error || "");
  if (/GEMINI_API_KEY|ai_not_configured|설정되지|기사 작성 보류|editorial_hold/i.test(raw)) return false;
  if (error.code === "ai_quota" || error.code === "ai_overloaded" || error.code === "ai_unavailable" || error.code === "ai_bad_output") return true;
  if (error.status === 429 || (error.status >= 500 && error.status !== 503)) return true;
  return /429|quota|rate.?limit|resource.?exhausted|사용량 한도|503|high demand|overloaded|과부하|timeout|timed out|aborted|시간 초과|fetch failed|network|연결|스키마|JSON|출력 형식|AI 서비스 오류|AI 호출|HTTP 5\d\d|D1_|SQLITE|UNIQUE constraint|슬러그|초안 기사 생성/i.test(raw);
}
/* 재시도 전 대기 시간. 한도 초과·모델 과부하(503)·연결 실패는
   길게 쉬고, 그 외 일시 오류는 짧게 쉬었다가 같은 단계를 다시
   실행한다. 연결 실패(fetch failed)는 모델을 바꿔도 같은
   generativelanguage.googleapis.com 주소로 가므로 폴백이 소용없고,
   짧은 네트워크 장애 구간 안에서 1·3·6초 재시도를 다 써버리면
   회복 전에 failed로 굳는다. attempt는 1부터 센다. */
export function draftRetryDelayMs(error, attempt = 1) {
  const raw = String(error?.message || error || "");
  const slowRecovery = error?.code === "ai_quota" || error?.code === "ai_overloaded"
    || error?.status === 429 || error?.status === 503
    || /429|quota|rate.?limit|resource.?exhausted|사용량 한도|503|high demand|overloaded|과부하|fetch failed|network|연결 실패/i.test(raw);
  const table = slowRecovery ? [5000, 10000, 20000] : [1000, 3000, 6000];
  return table[Math.min(Math.max(attempt, 1), table.length) - 1];
}

export function isAutoRecoverableDraft(row, state, now = Date.now()) {
  if (!row || row.draft_status !== "failed" || !row.draft_error) return false;
  if (Number(state?.autoRecoveries || 0) >= DRAFT_AUTO_RECOVERY_MAX) return false;
  if (!isRetryableDraftError(new Error(String(row.draft_error)))) return false;
  const failedAt = parseDbTime(row.updated_at);
  return failedAt > 0 && now - failedAt >= DRAFT_AUTO_RECOVERY_COOLDOWN_MS;
}
