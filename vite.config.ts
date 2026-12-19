import { createHash } from 'node:crypto'
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...walk(path))
    else out.push(path)
  }
  return out
}

/** Writes a small offline worker next to the built files. Dev keeps Vite's own reload. */
function logicsimPwa(): Plugin {
  return {
    name: 'logicsim-pwa',
    apply: 'build',
    closeBundle() {
      const dist = join(root, 'dist')
      const files = walk(dist)
        .map((file) => relative(dist, file).split('\\').join('/'))
        .filter((file) => file !== 'sw.js')
        .sort()
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12)
      const assets = files.map((file) => JSON.stringify(`./${file}`)).join(',\n  ')
      const source = `const CACHE = 'logicsim-${version}';
const ASSETS = [
  ${assets}
];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await cache.addAll(ASSETS);
    const index = await cache.match('./index.html');
    if (index) await cache.put('./', index.clone());
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(event.request);
    if (cached) return cached;
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch (error) {
      if (event.request.mode === 'navigate') {
        const home = (await cache.match('./')) || (await cache.match('./index.html'));
        if (home) return home;
      }
      throw error;
    }
  })());
});
`
      writeFileSync(join(dist, 'sw.js'), source)
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), logicsimPwa()],
})
