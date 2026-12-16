export interface HardwarePreset { id: string; name: string; score: number; vram?: number }
export const CPUS: HardwarePreset[] = [
  { id: 'i5-12400f', name: 'Intel i5-12400F', score: 62 },
  { id: 'i5-13600k', name: 'Intel i5-13600K', score: 82 },
  { id: 'i7-14700k', name: 'Intel i7-14700K', score: 95 },
  { id: 'r5-5600', name: 'AMD Ryzen 5 5600', score: 60 },
  { id: 'r5-7500f', name: 'AMD Ryzen 5 7500F', score: 78 },
  { id: 'r7-7800x3d', name: 'AMD Ryzen 7 7800X3D', score: 100 },
];
export const GPUS: HardwarePreset[] = [
  { id: 'gtx1660s', name: 'GTX 1660 Super', score: 38, vram: 6 },
  { id: 'rtx3060', name: 'RTX 3060 12GB', score: 55, vram: 12 },
  { id: 'rtx3070', name: 'RTX 3070', score: 68, vram: 8 },
  { id: 'rtx4060', name: 'RTX 4060', score: 66, vram: 8 },
  { id: 'rtx4060ti', name: 'RTX 4060 Ti', score: 76, vram: 8 },
  { id: 'rtx4070s', name: 'RTX 4070 Super', score: 92, vram: 12 },
  { id: 'rtx4080s', name: 'RTX 4080 Super', score: 110, vram: 16 },
  { id: 'rx7800xt', name: 'RX 7800 XT', score: 88, vram: 16 },
  { id: 'steamdeck', name: 'Steam Deck OLED', score: 25, vram: 4 },
];
export const RAMS = [8, 16, 32, 64];
export const RESOLUTIONS = [
  { id: 'fhd', name: 'FHD 1080p', factor: 1 },
  { id: 'qhd', name: 'QHD 1440p', factor: 1.45 },
  { id: 'uhd', name: '4K 2160p', factor: 2.1 },
];
