// public/favicon.svg(메타스펙 M 심볼)에서 검색·브라우저용 PNG/ICO 아이콘을 생성한다.
// 빌드 때 실행되며, 생성물은 커밋하지 않는다(.gitignore 참고).
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const svg = readFileSync('public/favicon.svg', 'utf8');
const outputs = [
  ['favicon-48x48.png', 48],
  ['favicon-96x96.png', 96],
  ['favicon-192x192.png', 192],
  ['apple-touch-icon.png', 180],
  ['icon-192x192.png', 192],
  ['icon-512x512.png', 512],
];

for (const [name, size] of outputs) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } })
    .render()
    .asPng();
  writeFileSync(`public/${name}`, png);
  console.log(`generated public/${name} (${size}x${size})`);
}

// favicon.ico: 16/32/48 PNG를 임베드한 멀티 사이즈 ICO (구글 검색 48px 규격 포함)
const icoImages = [16, 32, 48].map((size) => ({
  size,
  png: new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng(),
}));
const header = Buffer.alloc(6 + icoImages.length * 16);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(icoImages.length, 4); // image count
let offset = header.length;
icoImages.forEach(({ size, png }, i) => {
  const entry = 6 + i * 16;
  header[entry] = size; // width
  header[entry + 1] = size; // height
  header.writeUInt16LE(1, entry + 4); // color planes
  header.writeUInt16LE(32, entry + 6); // bits per pixel
  header.writeUInt32LE(png.length, entry + 8); // image size
  header.writeUInt32LE(offset, entry + 12); // image offset
  offset += png.length;
});
writeFileSync('public/favicon.ico', Buffer.concat([header, ...icoImages.map((i) => i.png)]));
console.log('generated public/favicon.ico (16x16, 32x32, 48x48)');
