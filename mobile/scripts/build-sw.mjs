import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const assets = await readdir(new URL('assets/', dist));
const precache = [
  'index.html',
  'manifest.webmanifest',
  ...assets.sort().map((name) => `assets/${name}`),
  ...(await readdir(new URL('icons/', dist))).sort().map((name) => `icons/${name}`),
];
const worker = await readFile(new URL('../src/service-worker.js', import.meta.url), 'utf8');
const hash = createHash('sha256').update(worker);
for (const path of precache) hash.update(path).update(await readFile(new URL(path, dist)));
const release = hash.digest('hex').slice(0, 16);
await writeFile(
  new URL('sw.js', dist),
  `const CACHE = 'workbench-mobile-${release}';\nconst PRECACHE = ${JSON.stringify(precache.map((path) => (path === 'index.html' ? '/' : `/${path}`)))};\n${worker}`,
);
