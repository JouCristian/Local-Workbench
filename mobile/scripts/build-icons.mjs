import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import { splashScreens } from './splash-screens.mjs';

const publicDir = new URL('../public/', import.meta.url);
const logo = await readFile(new URL('../../src-tauri/icons/source.svg', import.meta.url), 'utf8');
const source = logo.match(/viewBox="([^"]+)"[^>]*>([\s\S]+)<\/svg>/);
if (!source) throw new Error('Could not read the Local Workbench SVG logo.');
const [, viewBox, artwork] = source;
const background = '#000000';

async function render(path, width, height, logoSize, fill) {
  const x = (width - logoSize) / 2;
  const y = (height - logoSize) / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${fill}"/>
    <svg x="${x}" y="${y}" width="${logoSize}" height="${logoSize}" viewBox="${viewBox}">${artwork}</svg>
  </svg>`;
  const png = new Resvg(svg).render().asPng();
  await writeFile(new URL(path.slice(1), publicDir), png);
}

await mkdir(new URL('icons/', publicDir), { recursive: true });
await mkdir(new URL('splash/', publicDir), { recursive: true });
await Promise.all([
  render('/icons/apple-touch-icon.png', 180, 180, 180, '#fff'),
  render('/icons/icon-192.png', 192, 192, 192, '#fff'),
  render('/icons/icon-512.png', 512, 512, 512, '#fff'),
  render('/icons/icon-maskable-512.png', 512, 512, 278, '#fff'),
  ...splashScreens.map(({ path, width, height, ratio }) =>
    render(path, width * ratio, height * ratio, 72 * ratio, background),
  ),
]);
