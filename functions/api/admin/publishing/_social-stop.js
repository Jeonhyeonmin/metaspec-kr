/* SNS 발행 상태.
   2026-12-30 전체 중단 뒤 2027-01-03 사용자 지시로 인스타그램만 재개한다.
   X, Buffer, Discord 웹훅은 중단 상태를 유지한다. 템플릿 코드와 기존 큐
   데이터, 게시 기록은 보존한다. */
export const INSTAGRAM_PUBLISHING_ENABLED = true;
export const SNS_PUBLISHING_ENABLED = false;
export const SNS_STOPPED_REASON = "sns_publishing_stopped:X·Buffer·Discord 발행 중단(사용자 지시)";
export function socialStoppedResult(extra = {}) {
  return { disabled: true, stopped: true, status: "sns_publishing_stopped", reason: SNS_STOPPED_REASON, ...extra };
}
