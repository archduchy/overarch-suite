// The server's safety rules and its lifetime, against a made-up build:  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { connect, createServer as createNetServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { helloProof, helloSeal, windowKey } from '../lib/guard.mjs'
import { makeLink } from './hostile.mjs'
import { standInBrowser } from './stand-in.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
let port, mcpPort, origin, own, server, token, pass
const offered = []

/** Stands in for the project's MCP server: health, and a call that takes as long as it is told. */
const FAKE_MCP = `
import { createServer } from 'node:http'
export async function startServer({ httpPort, authToken, disabledTools }) {
  if (disabledTools.includes('broken')) throw new Error('No start with these')
  const server = createServer((request, response) => {
    if (request.url === '/health') return response.end(JSON.stringify({ status: 'no_app', disabledTools }))
    if (request.headers.authorization !== 'Bearer ' + authToken) return response.writeHead(401).end()
    setTimeout(() => response.end('done'), Number(new URL(request.url, 'http://x').searchParams.get('ms') ?? 0))
  })
  await new Promise((done, fail) => server.once('error', fail).listen(httpPort, '127.0.0.1', done))
  return { server, close: () => new Promise((done) => { server.close(done); server.closeAllConnections() }) }
}`

const freePort = () =>
  new Promise((done) => {
    const probe = createNetServer().listen(0, '127.0.0.1', () => {
      const { port: free } = probe.address()
      probe.close(() => done(free))
    })
  })

/** A request exactly as written, since fetch() tidies paths and refuses some headers. */
function send(path, { method = 'GET', headers = {}, body, to = port, host = '127.0.0.1' } = {}) {
  return new Promise((done, fail) => {
    const request = httpRequest({ host, port: to, path, method, headers: { host: `127.0.0.1:${to}`, ...headers }, agent: false }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => done({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString() }))
    })
    request.on('error', fail)
    request.end(body)
  })
}

const noBrowser = standInBrowser(root)
const env = () => ({ ...process.env, ...noBrowser, EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data })

async function start() {
  const child = spawn(process.execPath, [join(APP, 'lib', 'server.mjs')], { env: env(), windowsHide: true })
  child.log = ''
  child.stdout.on('data', (text) => (child.log += text))
  child.stderr.on('data', (text) => (child.log += text))
  child.ended = new Promise((done) => child.once('exit', done))
  for (let i = 0; i < 600 && !child.log.includes('Serving build'); i++) await sleep(50)
  assert.match(child.log, /Serving build/)
  return child
}

/** An open window: the page's presence stream, held until `close()`. */
function openPage() {
  return new Promise((done, fail) => {
    const request = httpRequest({ host: '127.0.0.1', port, path: '/__openpencil/app/presence', headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', cookie: pass }, agent: false }, (response) => {
      const page = { status: response.statusCode, text: '', close: () => request.destroy() }
      response.on('error', () => undefined).on('data', (chunk) => (page.text += chunk))
      done(page)
    })
    request.on('error', fail)
    request.end()
  })
}

const session = (headers = {}, body = '{"disabledTools":[],"scope":"document"}') =>
  send('/__openpencil/app/session', { method: 'POST', headers: { ...own, cookie: pass, ...headers }, body })
const status = async () =>
  JSON.parse((await send('/__openpencil/app/status', { headers: { authorization: `Bearer ${token}` } })).text)

/** What `open.mjs` asks for before it starts the browser. */
const ticket = async (authorization = `Bearer ${token}`) =>
  JSON.parse((await send('/__openpencil/app/ticket', { method: 'POST', headers: { authorization } })).text).ticket
const enter = (code, headers = {}) =>
  send(`/__openpencil/app/enter?ticket=${code}`, { headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', ...headers } })
const passOf = (answer) => answer.headers['set-cookie'][0].split(';')[0]

before(async () => {
  port = await freePort()
  mcpPort = await freePort()
  origin = `http://127.0.0.1:${port}`
  own = { 'sec-fetch-site': 'same-origin', origin, 'content-type': 'application/json' }
  const build = join(data, 'builds', 'one')
  mkdirSync(join(build, 'web', 'assets'), { recursive: true })
  mkdirSync(join(build, 'web', 'oauth'), { recursive: true })
  mkdirSync(join(build, 'web', '.vite'), { recursive: true })
  mkdirSync(join(build, 'mcp'), { recursive: true })
  writeFileSync(join(build, 'web', 'index.html'), '<title>editor</title>')
  writeFileSync(join(build, 'web', 'oauth', 'back.html'), 'back')
  writeFileSync(join(build, 'web', 'assets', 'a.js'), 'export {}')
  writeFileSync(join(build, 'web', 'assets', 'a.wasm'), 'wasm')
  writeFileSync(join(build, 'web', '.vite', 'manifest.json'), '{}')
  writeFileSync(join(build, 'mcp', 'server.mjs'), FAKE_MCP)
  writeFileSync(join(build, 'build.json'), 'SECRET')
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  writeFileSync(join(root, 'config.json'), JSON.stringify({ repo: '.', appPort: port, mcpPort, designs: 'designs', lingerMs: 800, startGraceMs: 60_000, claudeIdleMs: 1500 }))
  server = await start()
  token = readFileSync(join(data, 'run', 'token'), 'utf8')
  pass = passOf(await enter(await ticket()))
})

after(async () => {
  server?.kill()
  await server?.ended
  rmSync(root, { recursive: true, force: true })
})

test('serves the page, its files with their types, and its routes', async () => {
  const page = await send('/')
  assert.equal(page.status, 200)
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'self'/)
  assert.equal(page.headers['cache-control'], 'no-cache')
  assert.equal((await send('/assets/a.wasm')).headers['content-type'], 'application/wasm')
  assert.match((await send('/assets/a.js')).headers['cache-control'], /immutable/)
  assert.match((await send('/rooms/abc', { headers: { 'sec-fetch-mode': 'navigate' } })).text, /editor/)
  assert.equal((await send('/rooms/abc')).status, 404)
  assert.equal((await send('/assets/missing.js', { headers: { accept: 'text/html' } })).status, 404)
  assert.equal((await send('/', { headers: { 'if-none-match': page.headers.etag } })).status, 304)
})

test('no path leaves the build, and no folder is listed', async () => {
  const escapes = ['/../build.json', '/%2e%2e/build.json', '/..%2fbuild.json', '/..%5cbuild.json', '/..\\build.json', '/assets/../../build.json', '//build.json', '/C:/Windows/win.ini', '/%00', '/%', '/.vite/manifest.json', '/assets', '/assets/', '/index.html/../../build.json']
  for (const path of escapes) {
    const answer = await send(path)
    assert.equal(answer.status, 404, path)
    assert.doesNotMatch(answer.text, /SECRET|a\.wasm/, path)
  }
})

test('refuses other names for this computer (DNS rebinding)', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, `localhost:${port}`, '127.0.0.1', '127.0.0.1:1', `[::1]:${port}`]) {
    for (const path of ['/', '/__openpencil/app/presence', `/__openpencil/app/hello?n=${'0'.repeat(32)}`]) {
      assert.equal((await send(path, { headers: { host } })).status, 403, `${host} ${path}`)
    }
    assert.equal((await session({ host })).status, 403)
    assert.equal((await send('/health', { to: mcpPort, headers: { host } })).status, 403)
  }
})

test('refuses requests that come from other websites', async () => {
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await send('/', { headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate' } })).status, 403)
    assert.equal((await send('/__openpencil/app/presence', { headers: { 'sec-fetch-site': site } })).status, 403)
  }
  assert.equal((await send('/', { headers: { origin: 'https://evil.example' } })).status, 403)
  assert.equal((await send('/', { headers: { origin: 'null' } })).status, 403)
})

test('other origins get only the sandbox script and the sign-in return page', async () => {
  const script = { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'script', 'sec-fetch-mode': 'no-cors' }
  const visit = { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' }
  assert.equal((await send('/assets/a.js', { headers: script })).status, 200)
  assert.equal((await send('/assets/a.wasm', { headers: script })).status, 403)
  assert.equal((await send('/__openpencil/app/status', { headers: script })).status, 403)
  assert.equal((await send('/oauth/back.html?code=1', { headers: visit })).status, 200)
  assert.equal((await send('/oauth/back.html', { headers: { ...visit, 'sec-fetch-dest': 'iframe' } })).status, 403)
  assert.equal((await send('/', { headers: visit })).status, 403)
})

test('the token goes to the app\'s own page alone', async () => {
  const answer = await session()
  const entry = fileURLToPath(new URL('../mcp.mjs', import.meta.url))
  assert.deepEqual(JSON.parse(answer.text), { token, port: mcpPort, entry })
  assert.equal(answer.headers['access-control-allow-origin'], undefined)
  assert.equal(answer.headers['cache-control'], 'no-store')
  const refused = [
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' },
    { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://localhost:${port}` },
    { 'content-type': 'text/plain' }
  ]
  for (const headers of refused) {
    const no = await session(headers)
    assert.equal(no.status, 403, JSON.stringify(headers))
    assert.doesNotMatch(no.text, new RegExp(token))
  }
  assert.equal((await send('/__openpencil/app/session', { method: 'POST', body: '{}' })).status, 403)
  assert.equal((await send('/__openpencil/app/session', { method: 'GET', headers: { ...own, cookie: pass } })).status, 404)
  assert.equal((await send('/__openpencil/app/session', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).status, 403)
})

test('a program that forges the page\'s headers gets no token, only a window that had a ticket', async () => {
  const wrong = `emboss-window=${'0'.repeat(64)}`
  for (const cookie of ['', 'emboss-window=', wrong, `emboss-window=${token.slice(0, 8)}`, `x${pass}`]) {
    const answer = await session({ cookie })
    assert.equal(answer.status, 403, cookie)
    assert.doesNotMatch(answer.text, new RegExp(token))
    const presence = await send('/__openpencil/app/presence', { headers: { 'sec-fetch-site': 'same-origin', cookie } })
    assert.equal(presence.status, 403, cookie)
  }
  assert.equal((await session({ cookie: `other=1; ${wrong}; ${pass}` })).status, 200)
  for (const authorization of ['', 'Bearer ', `Bearer ${'0'.repeat(64)}`, pass]) {
    const answer = await send('/__openpencil/app/ticket', { method: 'POST', headers: { authorization } })
    assert.equal(answer.status, 401)
  }
})

test('a ticket lets one window in, once', async () => {
  const code = await ticket()
  assert.equal((await enter(code, { 'sec-fetch-site': 'cross-site' })).status, 403)
  const first = await enter(code)
  assert.equal(first.status, 303)
  assert.match(first.headers.location, /^\/\?emboss_page=[0-9a-f]{32}$/)
  assert.match(first.headers['set-cookie'][0], /; Path=\/__openpencil\/app\/; .*HttpOnly; SameSite=Strict$/)
  assert.doesNotMatch(first.headers['set-cookie'][0], new RegExp(token))
  const again = await enter(code)
  assert.equal(again.status, 403)
  assert.match(again.text, /open Emboss again/)
  assert.equal(again.headers['set-cookie'], undefined)
  // The browser restoring its last address in a window that was let in before.
  const restored = await enter(code, { cookie: pass })
  assert.deepEqual([restored.status, restored.headers.location], [303, '/'])
  assert.equal((await enter('0'.repeat(64))).status, 403)
})

test('a copy set up without the offer to connect an AI says so to the page', async () => {
  const off = join(root, 'ai-setup-off')
  const cookies = async () => (await enter(await ticket())).headers['set-cookie']
  const usual = await cookies()
  assert.deepEqual(usual.slice(1), ['emboss_editor=window; Path=/; SameSite=Strict'])
  writeFileSync(off, '')
  try {
    assert.deepEqual(await cookies(), [...usual, 'emboss_ai_setup=off; Path=/; SameSite=Strict'])
    const restored = await enter('0'.repeat(64), { cookie: pass })
    assert.deepEqual([restored.status, restored.headers['set-cookie']], [303, usual.slice(1)])
  } finally {
    rmSync(off)
  }
  assert.deepEqual(await cookies(), usual)
})

const offerLink = (link, authorization = `Bearer ${token}`) =>
  send('/__openpencil/app/link-offer', { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ link }) })
const takeLink = (headers = {}, method = 'POST') =>
  send('/__openpencil/app/link', { method, headers: { ...own, cookie: pass, ...headers }, body: method === 'POST' ? '{}' : undefined })

test('a clicked link reaches one window, once, and only the app\'s own', async () => {
  const link = makeLink()
  offered.push(link)
  assert.equal((await takeLink()).text, '{"link":null}')
  for (const authorization of ['', 'Bearer ', `Bearer ${'0'.repeat(64)}`, pass]) {
    assert.equal((await offerLink(link, authorization)).status, 401)
  }
  // The window itself cannot plant one with its pass.
  assert.equal((await send('/__openpencil/app/link-offer', { method: 'POST', headers: { ...own, cookie: pass }, body: JSON.stringify({ link }) })).status, 401)
  for (const bad of [null, '', 7, ['x'], `${link} `, `${link}" --x`, link.replace('/1/', '/2/')]) {
    assert.equal((await offerLink(bad)).status, 400, JSON.stringify(bad))
  }
  assert.equal((await takeLink()).text, '{"link":null}', 'nothing refused is kept')

  const answer = await offerLink(link)
  assert.deepEqual([answer.status, answer.text], [200, '{"windows":0}'])
  const refused = [
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' },
    { origin: 'https://evil.example' }, { origin: 'null' }, { 'content-type': 'text/plain' },
    { host: `localhost:${port}` }, { cookie: '' }, { cookie: `emboss-window=${'0'.repeat(64)}` }
  ]
  for (const headers of refused) {
    const no = await takeLink(headers)
    assert.equal(no.status, 403, JSON.stringify(headers))
    assert.ok(!no.text.includes(link))
  }
  assert.equal((await takeLink({}, 'GET')).status, 404)
  const taken = await takeLink()
  assert.deepEqual([JSON.parse(taken.text), taken.headers['cache-control']], [{ link }, 'no-store'])
  assert.equal((await takeLink()).text, '{"link":null}')
})

test('open windows hear that a link waits, but not which', async () => {
  const link = makeLink()
  offered.push(link)
  const pages = [await openPage(), await openPage()]
  assert.equal((await offerLink(link)).text, '{"windows":2}')
  // One that connects while it waits hears it too.
  pages.push(await openPage())
  await sleep(200)
  for (const page of pages) {
    assert.equal(page.text.split('event: join-link\ndata: {}\n\n').length, 2)
    assert.ok(!page.text.includes('emboss:'))
  }
  assert.equal(JSON.parse((await takeLink()).text).link, link)
  const later = await openPage()
  await sleep(200)
  assert.doesNotMatch(later.text, /join-link/)
  for (const page of [...pages, later]) page.close()
  await sleep(100)
  await send(`/__openpencil/app/enter?ticket=${await ticket()}`)
})

test('files Emboss is started with reach the window, once, and no page can add any', async () => {
  const file = realpathSync.native(join(root, 'config.json'))
  const offer = (files, headers = { authorization: `Bearer ${token}` }) =>
    send('/__openpencil/app/files-offer', { method: 'POST', headers, body: JSON.stringify({ files }) })
  const take = (headers = {}) =>
    send('/__openpencil/app/files', { method: 'POST', headers: { ...own, cookie: pass, ...headers }, body: '{}' })
  const authorization = `Bearer ${token}`
  assert.equal((await offer([file], { authorization: 'Bearer ' })).status, 401)
  // The page has the token, and any browser says that it is a page.
  assert.equal((await offer([file], { ...own, cookie: pass, authorization })).status, 401)
  assert.equal((await offer([file], { authorization, 'sec-fetch-site': 'same-origin' })).status, 401)
  assert.equal((await offer([join(root, 'gone.fig')])).status, 400)
  assert.equal((await take()).text, '{"files":[]}', 'nothing refused is kept')

  const page = await openPage()
  assert.equal((await offer([file])).text, '{"windows":1}')
  await sleep(200)
  assert.ok(page.text.includes('event: given-files\ndata: {}\n\n') && !page.text.includes('config.json'))
  assert.equal((await take({ origin: 'https://evil.example' })).status, 403)
  assert.deepEqual(JSON.parse((await take()).text), { files: [file] })
  assert.equal((await take()).text, '{"files":[]}')
  page.close()
  await sleep(100)
  await send(`/__openpencil/app/enter?ticket=${await ticket()}`)
})

test('a broken or too large list of open documents is refused, not taken for an empty one', async () => {
  const left = (body) => send('/__openpencil/app/left', { method: 'POST', headers: { ...own, cookie: pass }, body })
  for (const body of ['{"documents":', 'null', '{}', JSON.stringify({ documents: ['x'.repeat(2_000_001)] })]) {
    assert.equal((await left(body)).status, 400, body.slice(0, 20))
  }
  assert.equal((await left('{"documents":[]}')).status, 409, 'nobody asked for one')
})

test('refuses malformed tool settings and too large bodies', async () => {
  for (const body of ['', '[]', '{"disabledTools":["A B"],"scope":"document"}', '{"disabledTools":[],"scope":"all"}', `{"x":"${'x'.repeat(80_000)}"}`]) {
    assert.equal((await session({}, body)).status, 400)
  }
})

test('tool settings reach the MCP server', async () => {
  await session({}, '{"disabledTools":["render"],"scope":"document"}')
  assert.match((await send('/health', { to: mcpPort })).text, /render/)
  await session()
  assert.doesNotMatch((await send('/health', { to: mcpPort })).text, /render/)
})

test('an MCP server that does not restart is reported, and the next settings start it again', async () => {
  assert.equal((await session({}, '{"disabledTools":["broken"],"scope":"document"}')).status, 500)
  const failed = await status()
  assert.deepEqual([failed.mcpReady, failed.mcpFailed], [false, true])
  assert.match(server.log, /MCP server did not restart: No start with these/)
  assert.equal((await session()).status, 200)
  const working = await status()
  assert.deepEqual([working.mcpReady, working.mcpFailed], [true, false])
})

test('the launcher\'s calls need the token, and hello gives none away', async () => {
  for (const authorization of [undefined, '', 'Bearer ', `Bearer ${'0'.repeat(64)}`, token]) {
    const headers = authorization === undefined ? {} : { authorization }
    assert.equal((await send('/__openpencil/app/status', { headers })).status, 401)
    assert.equal((await send('/__openpencil/app/stop', { method: 'POST', headers })).status, 401)
  }
  const nonce = 'ab'.repeat(16)
  const hello = JSON.parse((await send(`/__openpencil/app/hello?n=${nonce}`)).text)
  const { run } = hello
  assert.match(run, /^[0-9a-f]{32}$/)
  assert.deepEqual(hello, { app: 'emboss', proof: helloProof(token, nonce), run, seal: helloSeal(windowKey(token), port, nonce, run) })
  assert.equal((await send('/__openpencil/app/hello?n=x')).status, 404)
})

test('the MCP port refuses websites, as requests and as sockets', async () => {
  const auth = { authorization: `Bearer ${token}` }
  assert.equal((await send('/mcp', { to: mcpPort, method: 'POST', headers: { ...auth, 'x-emboss-passive': '1' } })).status, 200)
  assert.equal((await send('/mcp', { to: mcpPort, method: 'POST', headers: { ...auth, origin: 'https://evil.example' } })).status, 403)
  const answer = await new Promise((done) => {
    const socket = connect(mcpPort, '127.0.0.1', () => {
      socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${mcpPort}\r\nOrigin: https://evil.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n`)
    })
    let text = ''
    socket.on('data', (chunk) => (text += chunk)).on('error', () => undefined).on('close', () => done(text))
  })
  assert.doesNotMatch(answer, /101/)
})

test('the way for data to another browser is shut unless a move is under way', async () => {
  const key = 'a'.repeat(64)
  assert.equal((await send(`/__openpencil/app/carry?key=${key}`, { headers: { 'sec-fetch-site': 'none' } })).status, 403)
  for (const action of ['give', 'take', 'done', 'failed']) {
    const headers = { ...own, cookie: pass, 'x-emboss-carry': key }
    assert.equal((await send(`/__openpencil/app/carry-${action}`, { method: 'POST', headers, body: '{}' })).status, 403, action)
  }
  const line = `/__openpencil/app/stay?for=${'0'.repeat(32)}.editor`
  assert.equal((await send(line, { headers: { 'sec-fetch-site': 'same-origin' } })).status, 403)
})

test('only this computer can connect', async () => {
  const other = Object.values(networkInterfaces()).flat().find((address) => address.family === 'IPv4' && !address.internal)
  if (!other) return
  for (const to of [port, mcpPort]) await assert.rejects(send('/', { host: other.address, to }))
})

test('only reading is allowed on files', async () => {
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await send('/', { method })).status, 405)
})

test('will not stop while a window is open, and says so', async () => {
  const page = await openPage()
  assert.equal(page.status, 200)
  assert.equal((await status()).windows, 1)
  const stop = await send('/__openpencil/app/stop', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  assert.equal(stop.status, 409)
  await sleep(1500)
  assert.equal(server.exitCode, null)
  page.close()
})

test('after the last window it waits for a running save, then for Claude, then stops', async () => {
  const page = await openPage()
  const save = send('/files/a.fig?ms=2000', { to: mcpPort, method: 'PUT', headers: { authorization: `Bearer ${token}` } })
  await sleep(100)
  page.close()
  await sleep(1500)
  assert.equal(server.exitCode, null, 'stopped during a save')
  assert.equal((await save).text, 'done')
  await send('/mcp', { to: mcpPort, method: 'POST', headers: { authorization: `Bearer ${token}` } })
  await sleep(1000)
  assert.equal(server.exitCode, null, 'stopped while Claude was at work')
  // An editor without a window goes on asking whether its saved files changed.
  const asking = setInterval(() => {
    const headers = { authorization: `Bearer ${token}`, origin: `http://127.0.0.1:${port}` }
    send('/files/a.fig', { to: mcpPort, method: 'HEAD', headers }).catch(() => undefined)
  }, 200)
  const code = await Promise.race([server.ended, sleep(6000, 'still running')])
  clearInterval(asking)
  assert.equal(code, 0)
  assert.match(server.log, /Stopping: no window open/)
})

test('no link is in a log or a file', () => {
  assert.equal(offered.length, 2)
  const written = readdirSync(data, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  const texts = [server.log, ...written.map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))]
  for (const link of offered) assert.ok(!texts.some((text) => text.includes(link.slice(39, 82))))
})

test('the opener refuses what is not a link, says so, and starts nothing', async () => {
  const bad = `${makeLink()}" --background`
  for (const [args, input] of [[[bad]], [['--link-stdin'], bad], [['--window', '--link-stdin'], 'x'.repeat(5_000)], [['--link-stdin'], '']]) {
    const opener = spawn(process.execPath, [join(APP, 'lib', 'open.mjs'), ...args], { env: env(), windowsHide: true })
    let text = ''
    opener.stderr.on('data', (chunk) => (text += chunk))
    opener.stdin.on('error', () => undefined).end(input)
    assert.equal(await new Promise((done) => opener.once('exit', done)), 1)
    assert.match(text, /not a complete Emboss invitation/)
    assert.doesNotMatch(text, /emboss:/)
  }
  await assert.rejects(send('/'), 'no server was started')
})

test('the opener gives a link from its input to the server', async () => {
  const again = await start()
  const link = makeLink()
  const opener = spawn(process.execPath, [join(APP, 'lib', 'open.mjs'), '--link-stdin'], { env: env(), windowsHide: true })
  opener.stdin.end(`\uFEFF${link}`)
  assert.equal(await new Promise((done) => opener.once('exit', done)), 0)
  assert.equal(JSON.parse((await takeLink()).text).link, link)
  assert.doesNotMatch(again.log, /emboss:/)
  await send('/__openpencil/app/stop', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  assert.equal(await again.ended, 0)
})

test('the opener gives a file to the server, and says when there is none', async () => {
  const again = await start()
  const run = async (...args) => {
    const opener = spawn(process.execPath, [join(APP, 'lib', 'open.mjs'), ...args], { env: env(), windowsHide: true })
    let text = ''
    opener.stderr.on('data', (chunk) => (text += chunk))
    return { code: await new Promise((done) => opener.once('exit', done)), text }
  }
  const file = realpathSync.native(join(root, 'config.json'))
  assert.deepEqual(await run('--file', file), { code: 0, text: '' })
  const taken = await send('/__openpencil/app/files', { method: 'POST', headers: { ...own, cookie: pass }, body: '{}' })
  assert.deepEqual(JSON.parse(taken.text), { files: [file] })
  const lost = await run('--window', '--file', join(root, 'gone.fig'))
  assert.equal(lost.code, 1)
  assert.match(lost.text, /There is no file ".*gone\.fig"/)
  await send('/__openpencil/app/stop', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  assert.equal(await again.ended, 0)
})

test('one page is the editor: the token and what is open are for no other', async () => {
  const again = await start()
  const ask = (action, body, given) =>
    send(`/__openpencil/app/${action}`, {
      method: 'POST',
      headers: { ...own, cookie: pass, ...(given ? { 'x-emboss-page': given } : {}) },
      body: JSON.stringify(body)
    })
  const settings = { disabledTools: [], scope: 'document' }
  const { location } = (await enter(await ticket())).headers
  const key = new URL(location, origin).searchParams.get('emboss_page')
  assert.equal((await ask('claim', { page: 'x', key })).status, 400)
  assert.equal((await send('/__openpencil/app/claim', { method: 'POST', headers: own, body: '{}' })).status, 403)
  const mine = await ask('claim', { page: 'my-page-1', key })
  assert.equal(mine.status, 200)
  const { pass: shown } = JSON.parse(mine.text)
  assert.equal((await ask('claim', { page: 'my-page-2', key })).status, 409)
  for (const given of [undefined, 'my-page-2', shown.replace('my-page-1', 'my-page-2')]) {
    assert.equal((await ask('session', settings, given)).status, 409, given)
    for (const action of ['arrive', 'settled', 'open', 'closed', 'copies', 'left', 'link']) {
      assert.equal((await ask(action, {}, given)).status, 409, `${action} ${given}`)
    }
    const presence = await send(`/__openpencil/app/presence${given ? `?page=${given}` : ''}`, { headers: { 'sec-fetch-site': 'same-origin', cookie: pass } })
    assert.equal(presence.status, 409, given)
  }
  assert.equal(JSON.parse((await ask('session', settings, shown)).text).token, token)
  again.kill()
  await again.ended

  const next = await start()
  assert.equal((await ask('settled', { session: 'one' }, shown)).status, 200, 'it goes on with the next server')
  assert.equal((await ask('claim', { page: 'my-page-2' })).status, 409)
  await send('/__openpencil/app/stop', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  assert.equal(await next.ended, 0)
})

test('it waits for a window that got its ticket when the line of the one before closes only then', async () => {
  const again = await start()
  const before = await openPage()
  await ticket()
  before.close()
  assert.equal(await Promise.race([again.ended, sleep(4_000, 'waits')]), 'waits')
  const next = await openPage()
  next.close()
  assert.equal(await Promise.race([again.ended, sleep(10_000, 'waits')]), 0, 'and no longer than usual after that one')
})

test('the token is in no log, and stays the same for a window that waits', async () => {
  assert.doesNotMatch(server.log, new RegExp(token))
  const again = await start()
  assert.equal(readFileSync(join(data, 'run', 'token'), 'utf8'), token)
  assert.equal((await session()).status, 200, 'a window open since before the restart is let in')
  const second = spawn(process.execPath, [join(APP, 'lib', 'server.mjs')], { env: env(), windowsHide: true })
  assert.equal(await new Promise((done) => second.once('exit', done)), 3, 'a second server must give way')
  await send('/__openpencil/app/stop', { method: 'POST', headers: { authorization: `Bearer ${token}` } })
  assert.equal(await again.ended, 0)
})

test('the opener sends nothing secret to another program on the port', async () => {
  const seen = []
  const stranger = createServer((request, response) => {
    seen.push(request.url + JSON.stringify(request.headers))
    response.end('{"app":"emboss","proof":"no"}')
  })
  await new Promise((done) => stranger.listen(port, '127.0.0.1', done))
  const opener = spawn(process.execPath, [join(APP, 'lib', 'open.mjs')], { env: env(), windowsHide: true })
  let text = ''
  opener.stderr.on('data', (chunk) => (text += chunk))
  assert.equal(await new Promise((done) => opener.once('exit', done)), 1)
  assert.match(text, /Another program is using port/)
  assert.ok(seen.length > 0)
  assert.doesNotMatch(seen.join(), new RegExp(token))
  stranger.closeAllConnections()
  await new Promise((done) => stranger.close(done))
  assert.ok(!readdirSync(data).some((name) => name.endsWith('-profile')), 'no browser was started')
})

test('the opener starts all the same when it is unclear who answers on the port', async () => {
  // Breaks off the first question, then the port is free: like an answer lost on a busy PC.
  let asked = 0
  const vanishing = createServer((request) => {
    asked++
    vanishing.close()
    request.socket.destroy()
  })
  await new Promise((done) => vanishing.listen(port, '127.0.0.1', done))
  const opener = spawn(process.execPath, [join(APP, 'lib', 'open.mjs')], { env: env(), windowsHide: true })
  assert.equal(await new Promise((done) => opener.once('exit', done)), 0)
  assert.equal(asked, 1)
  const stopper = spawn(process.execPath, [join(APP, 'lib', 'open.mjs'), '--stop'], { env: env(), windowsHide: true })
  assert.equal(await new Promise((done) => stopper.once('exit', done)), 0)
})
