/**
 * Offline-first Service Worker for INFI-TAC PWA.
 * - App shell (HTML / JS / CSS): Network-First with cache fallback so ES module graphs never
 *   tear across mismatched versions during upgrades, while remaining 100% offline-capable.
 * - Data & vendored assets (JSON / pdf.js / icons): Stale-While-Revalidate for instant loads.
 * - Never intercepts external DeepSeek API calls.
 */
const CACHE_NAME = 'infi-tac-n53-v21';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/app.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './data/meta.json',
  './data/fp_index.json',
  './data/rules_n5.json',
  './data/its18_missions.json',
  './data/glossary_zh.json',
  './vendor/pdfjs/pdf.min.mjs',
  './vendor/pdfjs/pdf.worker.min.mjs',
  './src/main.js',
  './src/version.js',
  './src/data/db.js',
  './src/parsers/pdf-extract.js',
  './src/parsers/army-code.js',
  './src/parsers/list-parser.js',
  './src/parsers/semantic-aligner.js',
  './src/parsers/vision-importer.js',
  './src/engine/match-state.js',
  './src/engine/lt-analyzer.js',
  './src/engine/marker-solver.js',
  './src/engine/rules-search.js',
  './src/engine/vector-search.js',
  './src/harness/deepseek-client.js',
  './src/harness/tools.js',
  './src/harness/red-team-auditor.js',
  './src/harness/orchestrator.js',
  './src/ui/markdown.js',
  './src/ui/onboarding.js',
  './src/ui/updater.js',
  './src/ui/render-import.js',
  './src/ui/render-intel.js',
  './src/ui/render-query.js',
  './src/ui/render-rules.js',
  './src/ui/render-settings.js',
];

function isAppShellRequest(url) {
  const p = url.pathname;
  return (
    p.endsWith('/') ||
    p.endsWith('.html') ||
    p.endsWith('.js') ||
    p.endsWith('.css') ||
    p.endsWith('.webmanifest')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          CORE_ASSETS.map((asset) =>
            fetch(asset, { cache: 'reload' })
              .then((resp) => (resp.ok ? cache.put(asset, resp) : null))
              .catch(() => null)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Network-First for HTML / JS / CSS so module exports stay 100% version-consistent
  if (isAppShellRequest(url)) {
    event.respondWith(
      fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return networkResp;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Stale-While-Revalidate for faction JSONs, rules JSONs, vendor pdf.js, and icons
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.ok) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return networkResp;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
