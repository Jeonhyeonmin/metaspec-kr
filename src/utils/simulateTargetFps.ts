export interface TargetFpsInput { gpuScore: number; resolutionFactor: number; targetFps: number; recommendedScore: number; benchmarkFps?: number }
export interface TargetFpsResult { low: number; high: number; verdict: string; prescription: string }
export function simulateTargetFps({ gpuScore, resolutionFactor, targetFps, recommendedScore, benchmarkFps }: TargetFpsInput): TargetFpsResult {
  const base = benchmarkFps && benchmarkFps > 0 ? benchmarkFps : 60 * gpuScore / Math.max(1, recommendedScore * resolutionFactor);
  const low = Math.max(1, Math.round(base * 0.93));
  const high = Math.max(low, Math.round(base * 1.07));
  if (low >= targetFps) return { low, high, verdict: '목표 달성 가능', prescription: '높음 프리셋 유지, 업스케일링 없이 네이티브 해상도를 우선하세요.' };
  if (high * 1.35 >= targetFps) return { low, high, verdict: '업스케일링 병행 시 달성', prescription: '중간 프리셋 + DLSS/FSR 품질 모드 적용을 권장합니다.' };
  return { low, high, verdict: '옵션 하향 필요', prescription: '낮음에서 중간 프리셋 + DLSS/FSR 성능 모드, 그림자와 볼류메트릭 옵션을 먼저 낮추세요.' };
}
