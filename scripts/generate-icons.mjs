// public/favicon.svg(메타스펙 M 심볼)에서 검색·브라우저용 PNG/ICO 아이콘을 생성한다.
// 빌드 때 실행되며, 생성물은 커밋하지 않는다(.gitignore 참고).
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const svg = readFileSync('public/favicon.svg', 'utf8');
const outputs = [
  ['favicon-48x48.png', 48],
  ['favicon-96x96.png', 96],
  ['apple-touch-icon.png', 180],
  ['icon-192x192.png', 192],
  ['icon-512x512.png', 512],
];

let png48;
for (const [name, size] of outputs) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } })
    .render()
    .asPng();
  writeFileSync(`public/${name}`, png);
  if (size === 48) png48 = png;
  console.log(`generated public/${name} (${size}x${size})`);
}

// favicon.ico: 48x48 PNG를 임베드한 ICO (검색엔진·브라우저 기본 요청용)
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(1, 4); // image count
header[6] = 48; // width
header[7] = 48; // height
header.writeUInt16LE(1, 10); // color planes
header.writeUInt16LE(32, 12); // bits per pixel
header.writeUInt32LE(png48.length, 14); // image size
header.writeUInt32LE(22, 18); // image offset
writeFileSync('public/favicon.ico', Buffer.concat([header, png48]));
console.log('generated public/favicon.ico (48x48)');
