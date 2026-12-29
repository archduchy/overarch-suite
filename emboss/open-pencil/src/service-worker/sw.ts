/// <reference lib="webworker" />
/**
 * The web editor's service worker, which vite-plugin-pwa builds with the precache manifest
 * (`vite/pwa.ts`). It keeps the editor's files for offline use and serves the editor's page for
 * every navigation the server does not own (`servedByServer`).
 */
import { ExpirationPlugin } from 'workbox-expiration'
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute
} from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'

import { servedByServer } from './routes'

declare let self: ServiceWorkerGlobalScope

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

registerRoute(
  ({ request, url }) => request.mode === 'navigate' && !servedByServer(url.pathname),
  createHandlerBoundToURL('/index.html')
)

// Shiki's grammars and themes are cached on first use, not precached (`chunkFileNames`).
registerRoute(
  ({ url }) => url.pathname.startsWith('/assets/shiki/'),
  new CacheFirst({ cacheName: 'shiki', plugins: [new ExpirationPlugin({ maxEntries: 100 })] })
)

// The spelling dictionary is only read once a text is edited with spell check on.
registerRoute(
  ({ url }) => /^\/assets\/[\w-]+\.(?:aff|dic)$/.test(url.pathname),
  new CacheFirst({ cacheName: 'dictionary', plugins: [new ExpirationPlugin({ maxEntries: 4 })] })
)
