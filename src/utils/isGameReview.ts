export function isGameReview(data: any) {
  return data?.category === '게임 리뷰' && Number.isFinite(Number(data?.appId));
}
