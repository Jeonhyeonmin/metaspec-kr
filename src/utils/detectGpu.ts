import { GPUS } from '../data/hardware';
export interface DetectedGpu { id: string; name: string; renderer: string }
const RULES: [RegExp, string][] = [
  [/RTX\s*4080\s*SUPER/i, 'rtx4080s'], [/RTX\s*4070\s*SUPER/i, 'rtx4070s'],
  [/RTX\s*4060\s*TI/i, 'rtx4060ti'], [/RTX\s*4060/i, 'rtx4060'],
  [/RTX\s*3070/i, 'rtx3070'], [/RTX\s*3060/i, 'rtx3060'],
  [/GTX\s*1660\s*SUPER/i, 'gtx1660s'], [/RX\s*7800\s*XT/i, 'rx7800xt'],
  [/STEAM\s*DECK|AMD\s*VANGOGH|AMD\s*SEPHIROTH/i, 'steamdeck'],
  // 근접 매핑: 상위/하위 모델은 가장 가까운 프리셋으로
  [/RTX\s*40(80|90)|RTX\s*50/i, 'rtx4080s'], [/RTX\s*4070|RTX\s*3080/i, 'rtx4070s'],
  [/RTX\s*30(60\s*TI|70\s*TI)|RX\s*6[789]00/i, 'rtx3070'],
  [/RTX\s*20|GTX\s*16|RX\s*5[67]00/i, 'gtx1660s'],
  [/APPLE\s*M[1-9]|APPLE\s*GPU/i, 'rtx3060'],
  [/RADEON|AMD/i, 'rx7800xt'],
];
export function mapRendererToGpu(renderer: string): DetectedGpu | null {
  if (!renderer || /webkit webgl|swiftshader|llvmpipe|microsoft basic/i.test(renderer)) return null;
  for (const [re, id] of RULES) if (re.test(renderer)) {
    const preset = GPUS.find((g) => g.id === id)!;
    const model = renderer.match(/(RTX\s*\d{4}(?:\s*(?:Ti|SUPER))?|GTX\s*\d{4}(?:\s*SUPER)?|RX\s*\d{4}\s*XT|Apple\s*M\w+(?:\s*Pro|\s*Max)?)/i)?.[1] ?? preset.name;
    return { id, name: model.replace(/\s+/g, ' '), renderer };
  }
  return null;
}
export function detectGpu(): DetectedGpu | null {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
    return mapRendererToGpu(renderer);
  } catch { return null; }
}
