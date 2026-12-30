/* 초안 생성 상태 판정. 서버(candidates.ts)와 테스트가 같은 기준을 쓴다.
   한 advance 요청은 아래 단계 마감 안에 반드시 응답한다. 예전에는
   첫 AI 호출 120초 뒤에 재작성 마감 150초를 새로 시작해 작성·편집
   한 단계가 최대 270초까지 늘어났고, 화면 180초·stale 180초를
   넘겨 시간 초과로 굳었다. 이제 초기 호출과 재작성이 같은 단계
   예산을 나눠 쓴다. */
/* Cloudflare 동기 응답 제한(약 125초) 아래에서 한 advance 요청이
   반드시 응답해야 한다. 작성 총예산 112초에 저장·수리 여유를 더해도
   제한을 넘지 않게 단계 마감은 118초, stale 판정은 화면과 같은
   150초로 둔다. 145초 예산은 폴백 몫은 지켰지만 응답 자체가
   524로 끊겨 후보 상태가 바뀌지 않았다(후보 365 재검증). */
export const DRAFT_STAGE_DEADLINE_MS = 118000;
export const DRAFT_STALE_MS = 150000;
/* 헤지 경주 시작 시점. 헬륨을 중간에 끊지 않고, 이 시간이 지나도
   끝나지 않으면 폴백을 옆에서 같이 시작해 먼저 끝난 결과를 쓴다. */
export const HEDGE_DELAY_MS = 40000;
/* 2026-12-25 시간 초과 기록: 기획 35초·작성 50초를 모델 5개에
   쪼개 나눠 주면 첫 모델 17~30초, 폴백 12초만 받아 긴 시스템
   프롬프트(v3.0 전문+분량 규칙+편집 규칙)와 3,000자 이상(상한 없음) JSON
   출력을 끝내지 못했다. 조사·사실 검증은 프롬프트를 줄인 만큼
   예산을 기획·작성·편집으로 옮겼다. 합계는 단계 마감(90초) 안이다. */
/* 작성·편집은 예산을 초기/재작성으로 쪼개지 않는다. 45초를 헬륨
   29초+폴백 16초로 나눠 둘 다 시간 초과하던 것이 2026-12-25
   작성 단계가 10분을 넘긴 직접 원인이다. 한 단계 92초를 한 풀로
   두고 첫 모델(헬륨)이 전부 쓴다. 할당량처럼 빨리 실패하면 남은
   시간을 폴백이 그대로 이어받는다. 게이트 재작성은 첫 호출이
   일찍 끝났을 때만 남은 풀 안에서 돈다. */
export const AGENT_TIME_BUDGETS = {
  research: { initialMs: 30000, rewriteMs: 0, maxOutputTokens: 2048 },
  writing: { initialMs: 112000, rewriteMs: 0, maxOutputTokens: 6144 },
  fact_check: { initialMs: 45000, rewriteMs: 0, maxOutputTokens: 2048 },
  editing: { initialMs: 112000, rewriteMs: 0, maxOutputTokens: 6144 },
};
/* 한 번의 AI 호출에 줄 시간. 폴백 모델 전부에 몫을 예약하면
   어느 모델도 끝낼 시간을 받지 못한다. 첫 모델에 예산의 약 65%를
   주고, 시간 초과로 죽으면 남은 시간 전부를 다음 모델에 준다.
   할당량·과부하처럼 빨리 실패하면 남은 시간이 커서 그다음 모델도
   시도할 수 있다. */
export function modelAttemptMs(remainingMs, isFirstModel, agentName) {
  const remaining = Math.floor(Number(remainingMs) || 0);
  if (remaining <= 0) return 0;
  if (!isFirstModel) {
    if (agentName === "writing" || agentName === "editing") return remaining;
    /* 빨리 실패한 경우에만 세 번째 모델 몫 12초를 남긴다. */
    return remaining > 35000 ? remaining - 12000 : remaining;
  }
  /* 작성·편집은 헬륨을 중간에 끊지 않는다. 68초 하드 컷은 그때까지
     한 추론을 버리고 폴백이 처음부터 다시 시작하게 만든다. 헬륨은
     남은 시간 전부를 쓰고, 40초를 넘기면 폴백이 옆에서 경주한다
     (_runner.ts 헤지 경주). 사고 수준 HIGH는 그대로 둔다. */
  if (agentName === "writing" || agentName === "editing") {
    return remaining;
  }
  const reserve = Math.min(25000, Math.max(12000, Math.floor(remaining * 0.35)));
  return Math.min(25000, Math.max(12000, remaining - reserve));
}
export const DRAFT_STAGE_LABELS = {
  material: "출처 재료 수집",
  research: "조사",
  planning: "기획",
  writing: "작성",
  fact_check: "사실 검증",
  editing: "품질 게이트",
  gate: "발행",
  publish: "발행",
  expand: "분량 보강",
  reresearch: "재서치",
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

/* 단계 전체 나이 상한. 단계 한 번의 호출은 90초 마감으로 bounded지만,
   실패·자동 복구·stale 복구가 횟수를 초기화하며 같은 단계에서
   맴돌면 heartbeat만 갱신돼 1시간 넘게 "생성 중"으로 보였다.
   단계에 처음 들어간 시각(stageStartedAt)을 상태에 기록하고,
   재시도·복구로 연장하지 않는다. 같은 단계가 10분을 넘기면
   자동 복구로 되살리지 않고 실패로 확정해 단계명과 마지막
   원인을 남긴다. 사람이 다시 누르면 그 단계부터 새 나이로 재개된다.
   정상 단계는 재시도 3회·대기를 다 써도 약 6분 안에 끝나므로
   10분은 정상 진행을 자르지 않는다. */
export const DRAFT_STAGE_AGE_LIMIT_MS = 600000;
export function stampStageStart(state, now = Date.now()) {
  if (!state) return state;
  state.stageStartedStage = state.stage || "material";
  state.stageStartedAt = now;
  state.stageTimedOut = false;
  return state;
}
export function ensureStageStart(state, now = Date.now()) {
  if (!state) return state;
  if (state.stageStartedStage !== (state.stage || "material") || !Number(state.stageStartedAt)) {
    return stampStageStart(state, now);
  }
  return state;
}
export function stageAgeExceeded(state, now = Date.now()) {
  if (!state || state.stageStartedStage !== (state.stage || "material")) return false;
  const startedAt = Number(state.stageStartedAt || 0);
  return startedAt > 0 && now - startedAt > DRAFT_STAGE_AGE_LIMIT_MS;
}
export function stageAgeError(state) {
  const stageLabel = DRAFT_STAGE_LABELS[state?.stage] || state?.stage || "준비";
  const cause = String(state?.lastRetryError || "").trim();
  return stageLabel + " 단계가 10분을 넘겨 초안 생성을 중단했습니다."
    + (cause ? " 마지막 원인: " + cause : "")
    + " '기사 초안 다시 만들기'를 누르면 이 단계부터 이어서 생성합니다.";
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
  /* 단계 나이 상한으로 확정된 실패는 자동 복구로 되살리지 않는다.
     되살리면 같은 단계에서 다시 맴돌아 상한이 무의미해진다.
     사람이 다시 누를 때만 그 단계부터 재개된다. */
  if (state?.stageTimedOut) return false;
  /* AI 시간 초과는 자동 복구로 되살리지 않는다. 같은 호출을 다시
     돌리면 같은 시간 초과만 반복돼 화면에는 이유 없이 오래 걸리는
     것처럼 보인다. 사람이 다시 누를 때만 재개한다. */
  if (/timeout|timed out|aborted|시간 초과/i.test(String(row.draft_error))) return false;
  if (Number(state?.autoRecoveries || 0) >= DRAFT_AUTO_RECOVERY_MAX) return false;
  if (!isRetryableDraftError(new Error(String(row.draft_error)))) return false;
  const failedAt = parseDbTime(row.updated_at);
  return failedAt > 0 && now - failedAt >= DRAFT_AUTO_RECOVERY_COOLDOWN_MS;
}
