/* SNS 발행 전체 중단 (2026-12-30 사용자 지시).
   기사 자동 발행은 계속하고 인스타그램, X, Buffer, Discord 웹훅,
   SNS 영상과 카드뉴스 자동 제작만 멈춘다. 템플릿 코드와 기존 큐 데이터,
   게시 기록은 보존한다. 복원 지시가 있을 때만 true로 바꾼다. */
export const SNS_PUBLISHING_ENABLED = false;
export const SNS_STOPPED_REASON = "sns_publishing_stopped:SNS 발행 중단(사용자 지시)";
export function socialStoppedResult(extra = {}) {
  return { disabled: true, stopped: true, status: "sns_publishing_stopped", reason: SNS_STOPPED_REASON, ...extra };
}
