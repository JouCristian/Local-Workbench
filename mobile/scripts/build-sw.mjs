import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function writeServiceWorker(
  distDir = fileURLToPath(new URL('../dist', import.meta.url)),
) {
  const assets = await readdir(join(distDir, 'assets'));
  const precache = [
    'index.html',
    'manifest.webmanifest',
    ...assets.sort().map((name) => `assets/${name}`),
    ...(await readdir(join(distDir, 'icons'))).sort().map((name) => `icons/${name}`),
    ...(await readdir(join(distDir, 'contact'))).sort().map((name) => `contact/${name}`),
  ];
  const worker = await readFile(new URL('../src/service-worker.js', import.meta.url), 'utf8');
  const htmlPath = join(distDir, 'index.html');
  const releaseTag = /(<meta name="workbench-release" content=")[^"]+/;
  const html = (await readFile(htmlPath, 'utf8')).replace(releaseTag, '$1development');
  const hash = createHash('sha256').update(worker);
  const versionedPaths = [
    ...precache,
    '_headers',
    'security-check.html',
    'security-check.js',
    'privacy.html',
    'terms.html',
    'beta.html',
    'site-info.css',
  ];
  for (const path of versionedPaths) {
    hash.update(path).update(path === 'index.html' ? html : await readFile(join(distDir, path)));
  }
  const release = hash.digest('hex').slice(0, 16);
  await writeFile(
    htmlPath,
    html.replace(releaseTag, (_tag, prefix) => prefix + release),
  );
  await writeFile(
    join(distDir, 'sw.js'),
    `const CACHE = 'workbench-mobile-${release}';\nconst PRECACHE = ${JSON.stringify(precache.map((path) => (path === 'index.html' ? '/' : `/${path}`)))};\n${worker}`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writeServiceWorker();
}
