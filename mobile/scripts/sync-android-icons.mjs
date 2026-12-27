import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const root = resolve(import.meta.dirname, '..');
const svg = readFileSync(resolve(root, '..', 'src-tauri/icons/source.svg'), 'utf8');
const resRoot = resolve(root, 'android/app/src/main/res');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '');
const viewBoxMatch = svg.match(/viewBox="([^"]+)"/);
const vbParts = (viewBoxMatch ? viewBoxMatch[1] : '0 0 1024 1024').split(/\s+/).map(Number);
const vbSize = vbParts[2] || 1024;
const scale = 68 / vbSize;

const densities = [
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
];

for (const [d, iconSz, fgSz] of densities) {
  const dir = resolve(resRoot, `mipmap-${d}`);
  if (!existsSync(dir)) continue;
  const iconPng = new Resvg(svg, { fitTo: { mode: 'width', value: iconSz } }).render().asPng();
  const fgSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><g transform="translate(20,20) scale(${scale})">${inner}</g></svg>`;
  const fgPng = new Resvg(fgSvg, { fitTo: { mode: 'width', value: fgSz } }).render().asPng();
  writeFileSync(resolve(dir, 'ic_launcher.png'), iconPng);
  writeFileSync(resolve(dir, 'ic_launcher_round.png'), iconPng);
  writeFileSync(resolve(dir, 'ic_launcher_foreground.png'), fgPng);
}
console.log('ANDROID_ICONS_SYNCED=OK');
