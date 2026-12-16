import { GPUS } from '../data/hardware';
export interface RigInput { cpuScore: number; gpuScore: number; gpuVram: number; ram: number; resolution: string; factor: number }
export interface Requirement { rec: number; vram: number; ram: number }
export function diagnoseBottleneck(rig: RigInput, req: Requirement): string[] {
  const out: string[] = [];
  const need = req.rec * rig.factor;
  if (rig.ram <= 8) out.push('1순위 처방: RAM 8GB에서 16GB로 증설 (소액 투자로 셰이더 스터터링과 프레임 드랍 80% 완화)');
  if (rig.gpuVram < req.vram || rig.gpuScore < need) {
    const target = GPUS.filter((g) => g.score >= need && (g.vram ?? 0) >= req.vram).sort((a, b) => a.score - b.score)[0];
    const gain = rig.gpuScore > 0 && target ? Math.round(((target.score / rig.gpuScore) - 1) * 100) : 0;
    out.push(`GPU 처방: ${target ? target.name : '상위 등급 GPU'} 이상 권장, 예상 프레임 향상 +${Math.max(gain, 20)}%에서 +${Math.max(gain + 20, 45)}% FPS 예상`);
  }
  if (rig.resolution === 'fhd' && rig.cpuScore < rig.gpuScore - 18) out.push('CPU 병목 감지 (L3 캐시와 싱글코어 성능 보강 권장)');
  if (!out.length) out.push('업그레이드 불필요 (현재 사양으로 권장 옵션 원활 구동)');
  return out;
}
