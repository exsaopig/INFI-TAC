/**
 * Offline-first Service Worker for INFI-TAC PWA.
 * Caches app shell, vendored pdf.js, N5.3 rules/ITS18 data, and dynamically caches
 * every faction JSON as soon as it is loaded. Never intercepts external DeepSeek API calls.
 */
const CACHE_NAME = 'infi-tac-n53-v20';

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

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Only cache same-origin static assets & faction JSONs; bypass DeepSeek & external APIs
  if (url.origin !== self.location.origin) return;

  // Stale-while-revalidate for faction JSON and core files so offline works instantly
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
