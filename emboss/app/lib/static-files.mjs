// Serves one build. The files are listed once at start and a request can only name one of them,
// so no path, however written, reaches anything else on the disk.
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.fig': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
}

export function listFiles(root) {
  const files = new Map()
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const url = `/${relative(root, path).split(sep).join('/')}`
    if (url.startsWith('/.') || url === '/_redirects') continue
    const { size, mtimeMs } = statSync(path)
    files.set(url, {
      path,
      size,
      etag: `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`,
      type: TYPES[extname(url).toLowerCase()] ?? 'application/octet-stream'
    })
  }
  return files
}

/** The file a request gets: its own, the editor's page for one of its routes, or null. */
export function findFile(files, rawUrl, headers) {
  let path
  try {
    path = decodeURIComponent(rawUrl.split(/[?#]/, 1)[0])
  } catch {
    return null
  }
  if (path === '/') return files.get('/index.html') ?? null
  const file = files.get(path)
  if (file) return file
  const page = headers['sec-fetch-mode']
    ? headers['sec-fetch-mode'] === 'navigate'
    : (headers.accept ?? '').includes('text/html')
  const route = page && /^\/[\w/-]+$/.test(path) && !path.startsWith('/__openpencil')
  return route ? (files.get('/index.html') ?? null) : null
}

export function sendFile(request, response, file) {
  const url = request.url ?? ''
  const headers = {
    ETag: file.etag,
    // Built files carry a hash in their name; everything else is asked about again each time.
    'Cache-Control':
      url.startsWith('/assets/') && !file.type.startsWith('text/html')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache'
  }
  if (request.headers['if-none-match'] === file.etag) {
    response.writeHead(304, headers).end()
    return
  }
  response.writeHead(200, { ...headers, 'Content-Type': file.type, 'Content-Length': file.size })
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  createReadStream(file.path)
    .on('error', () => response.destroy())
    .pipe(response)
}
