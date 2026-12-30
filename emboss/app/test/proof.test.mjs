// The proof between Emboss's window, launcher and connector and its server (`lib/guard.mjs`,
// `launcher/window/proof.cjs`): another program on a port of ours is sent nothing it could use.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import { createRequire } from 'node:module'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import {
  helloProof, launcherKey, PROOF_HEADER, readAsk, signAnswer, signAsk, TOKEN_LEFT_OUT, windowKey
} from '../lib/guard.mjs'
import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { freePort } from './real-browsers.mjs'
import { standInBrowser } from './stand-in.mjs'

const require = createRequire(import.meta.url)
const { guardRequests } = require('../launcher/window/proof.cjs')
const { noteIn } = require('../launcher/window/notes.cjs')
const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
const env = { ...process.env, ...standInBrowser(root), EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data }
const ROUTE = '/__openpencil/app/'
const SECRET = 'f'.repeat(64)
let port, mcpPort, origin, server, token

/** The connector's stand-in, which also opens a line as the project's server does. */
const MCP = FAKE_CONNECTOR.replace(
  "  await new Promise((done, fail)",
  `  server.on('upgrade', (request, socket) => socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', '', ''].join('\\r\\n')))
  await new Promise((done, fail)`
).replace(
  "if (!request.headers.authorization)",
  `if (request.url === '/who') {
      // Read both ways, as the libraries of the real one do.
      const at = request.rawHeaders.findIndex((name) => name.toLowerCase() === 'authorization')
      const given = [request.headers.authorization, request.rawHeaders[at + 1]]
      return response.end(given.every((one) => one === 'Bearer ' + authToken) ? 'server' : given.every((one) => one === 'Bearer x') ? 'client' : 'nobody')
    }
    if (!request.headers.authorization)`
)

async function start() {
  const child = spawn(process.execPath, [join(APP, 'lib', 'server.mjs')], { env, windowsHide: true })
  child.log = ''
  for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (text) => (child.log += text))
  child.ended = new Promise((done) => child.once('exit', done))
  for (let i = 0; i < 600 && !child.log.includes('Serving build'); i++) await sleep(50)
  assert.match(child.log, /Serving build/)
  return child
}

/** Resolves to `{ status, headers, text }`, or to null when the line was dropped. */
function send(url, { method = 'GET', headers = {}, body } = {}) {
  const { port: to, host } = new URL(url)
  return new Promise((done) => {
    const path = url.slice(new URL(url).origin.length)
    const request = httpRequest({ host: '127.0.0.1', port: to, path, method, headers: { host, ...headers }, agent: false })
    const take = (response) => {
      let text = ''
      response.on('data', (more) => (text += more)).on('error', () => done(null))
      response.on('end', () => done({ status: response.statusCode, headers: response.headers, text }))
    }
    request.on('response', take).on('upgrade', (response, socket) => {
      socket.destroy()
      done({ status: response.statusCode, headers: response.headers, text: '' })
    })
    request.on('error', () => done(null)).end(body)
  })
}

/** The window's guard in a made-up runtime, which calls it as Electron does. */
function openWindow(key = windowKey(token)) {
  const listeners = {}
  const removed = []
  const webRequest = new Proxy({}, { get: (_, name) => (_filter, listener) => (listeners[name] = listener) })
  void guardRequests({ webRequest, cookies: { remove: async (...what) => void removed.push(what) } }, { origin, key, mcpPort })
  let ids = 0
  const before = (url, method = 'GET', requestHeaders = {}, id = ++ids) => {
    return new Promise((done) => listeners.onBeforeSendHeaders({ id, url, method, requestHeaders }, (said) => done({ id, ...said })))
  }
  const behind = (id, headers) => {
    const responseHeaders = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value].flat()]))
    return new Promise((done) => listeners.onHeadersReceived({ id, responseHeaders }, done))
  }
  return {
    listeners, removed, before, behind,
    async fetch(url, { method = 'GET', headers = {}, body } = {}) {
      const { id, cancel, requestHeaders } = await before(url, method, headers)
      if (cancel) return 'not sent'
      const answer = await send(url, { method, headers: requestHeaders, body })
      if (!answer) return 'dropped'
      return (await behind(id, answer.headers)).cancel ? 'not used' : answer
    }
  }
}

/** Another program on `at`, which writes down all it receives. */
async function standIn(at, answer = (_request, response) => response.end('{}')) {
  const seen = []
  const other = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}\n${request.rawHeaders.join('\n')}`)
    request.on('data', (more) => seen.push(String(more)))
    void answer(request, response)
  }).on('upgrade', (request, socket) => (seen.push(request.url + request.rawHeaders.join('\n')), socket.destroy()))
  await new Promise((done, fail) => other.once('error', fail).listen(at, '127.0.0.1', done))
  return { seen, end: () => new Promise((done) => (other.close(done), other.closeAllConnections())) }
}
/** That it saw questions who it is, and not one thing more. */
function sawOnlyHello(seen) {
  assert.ok(seen.length > 0)
  for (const one of seen) assert.match(one, /^GET \/__openpencil\/app\/hello\?n=[0-9a-f]{32}\n/)
  assert.doesNotMatch(seen.join('\n'), /cookie|authorization|emboss-|bearer/i)
}

const own = () => ({ 'sec-fetch-site': 'same-origin', origin, 'content-type': 'application/json' })
const SETTINGS = '{"disabledTools":[],"scope":"document"}'
const bearer = (value) => ({ authorization: `Bearer ${value}` })

before(async () => {
  port = await freePort()
  mcpPort = await freePort()
  origin = `http://127.0.0.1:${port}`
  const build = join(data, 'builds', 'one')
  mkdirSync(join(build, 'web', 'assets'), { recursive: true })
  mkdirSync(join(build, 'mcp'))
  writeFileSync(join(build, 'web', 'index.html'), '<title>editor</title>')
  writeFileSync(join(build, 'web', 'assets', 'a.js'), 'export {}')
  writeFileSync(join(build, 'mcp', 'server.mjs'), MCP)
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ repo: '.', appPort: port, mcpPort, designs: 'designs', startGraceMs: 120_000 }))
  noteIn(root)
  server = await start()
  token = readFileSync(join(data, 'run', 'token'), 'utf8')
})
after(async () => {
  server?.kill()
  await server?.ended
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('a signature is good for its port, run, method and address alone, and shows who made it', () => {
  const keys = { window: windowKey(SECRET), launcher: launcherKey(SECRET) }
  const ask = { port: 1000, run: 'a'.repeat(32), nonce: 'b'.repeat(32), method: 'POST', path: '/x?y=1' }
  const read = (given, more = {}, at = 1000, run = ask.run) =>
    readAsk(keys, { method: 'POST', url: '/x?y=1', headers: { [PROOF_HEADER]: given }, ...more }, at, run)
  const signed = signAsk(keys.window, ask)
  assert.deepEqual(read(signed), { by: 'window', answer: signAnswer(keys.window, ask), isOld: false })
  assert.equal(read(signAsk(keys.launcher, ask)).by, 'launcher')
  assert.equal(read(signed, {}, 1000, 'c'.repeat(32)).isOld, true)
  for (const wrong of [
    read(signed, {}, 1001), read(signed, { method: 'GET' }), read(signed, { url: '/x?y=2' }), read(undefined), read(''),
    read(signed.replace('b', 'c')), read(signAnswer(keys.window, ask)), read(signAsk(windowKey('e'.repeat(64)), ask))
  ]) assert.equal(wrong, null)
  assert.doesNotMatch(signed, new RegExp(`${SECRET}|${keys.window}`))
  assert.notEqual(keys.window, keys.launcher)
})

test('the window is let in by what it signs, and its pass and token never leave it', async () => {
  const window = openWindow()
  assert.deepEqual(window.removed, [[`${origin}${ROUTE}`, 'emboss-window']], 'the pass of an older window goes')
  const sent = await window.before(`${origin}/`, 'GET', {
    Cookie: `emboss-window=${SECRET}; emboss_editor=window`, authorization: `Bearer ${SECRET}`, Accept: 'x'
  })
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(SECRET))
  assert.equal(sent.requestHeaders.Cookie, 'emboss_editor=window')
  assert.equal(sent.requestHeaders.authorization, TOKEN_LEFT_OUT)

  const answer = await window.fetch(`${origin}${ROUTE}session`, { method: 'POST', headers: own(), body: SETTINGS })
  assert.equal(answer.status, 200)
  assert.equal(JSON.parse(answer.text).token, token)
  const page = await window.fetch(`${origin}/assets/a.js`, { headers: { 'sec-fetch-site': 'same-origin' } })
  assert.equal(page.text, 'export {}')
  // A page of another website in one of its windows gets nowhere with the signature.
  for (const headers of [{ ...own(), 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }, { ...own(), 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await window.fetch(`${origin}${ROUTE}session`, { method: 'POST', headers, body: SETTINGS })).status, 403)
  }
  // Nor does the window with what is the launcher's.
  assert.equal((await window.fetch(`${origin}${ROUTE}status`)).status, 401)
  assert.equal((await window.fetch(`${origin}${ROUTE}stop`, { method: 'POST' })).status, 401)
  const stranger = openWindow(windowKey(SECRET))
  assert.equal(await stranger.fetch(`${origin}${ROUTE}session`, { method: 'POST', headers: own(), body: SETTINGS }), 'not sent')
})

test('a window that signs gets no pass to keep; an older one and a browser still do, and stay in', async () => {
  const ticket = async () =>
    JSON.parse((await send(`${origin}${ROUTE}ticket`, { method: 'POST', headers: bearer(token) })).text).ticket
  const url = async () => `${origin}${ROUTE}enter?ticket=${await ticket()}`
  const headers = { 'sec-fetch-site': 'none' }
  const signed = await openWindow().fetch(await url(), { headers })
  assert.equal(signed.status, 303)
  assert.doesNotMatch(String(signed.headers['set-cookie']), /emboss-window/)
  const older = await send(await url(), { headers })
  const cookie = older.headers['set-cookie'][0].split(';')[0]
  assert.match(cookie, /^emboss-window=/)
  assert.equal((await send(`${origin}${ROUTE}session`, { method: 'POST', headers: { ...own(), cookie }, body: SETTINGS })).status, 200)
  assert.equal((await send(`${origin}${ROUTE}session`, { method: 'POST', headers: own(), body: SETTINGS })).status, 403)
})

test('the MCP port proves itself too, and puts the token in for a page that had one', async () => {
  const window = openWindow()
  const who = `http://127.0.0.1:${mcpPort}/who`
  assert.equal((await window.fetch(who, { headers: { origin, ...bearer(token) } })).text, 'server')
  assert.equal((await window.fetch(who, { headers: { origin } })).text, 'nobody', 'as a picture on another website would ask')
  const line = { connection: 'Upgrade', upgrade: 'websocket', origin }
  const socket = `ws://127.0.0.1:${mcpPort}/`
  const { id, requestHeaders } = await window.before(socket, 'GET', line)
  const answer = await send(socket.replace('ws', 'http'), { headers: requestHeaders })
  assert.equal(answer.status, 101)
  assert.deepEqual(await window.behind(id, answer.headers), {}, 'its answer is signed')
  const again = await window.before(socket, 'GET', line)
  const { [PROOF_HEADER]: _, ...unsigned } = answer.headers
  assert.deepEqual(await window.behind(again.id, unsigned), { cancel: true })
})

test('an answer that is not signed for this very question is not used', async () => {
  const window = openWindow()
  const [one, two] = [await window.before(`${origin}/`), await window.before(`${origin}/`)]
  const answer = await send(`${origin}/`, { headers: one.requestHeaders })
  assert.deepEqual(await window.behind(two.id, answer.headers), { cancel: true })
  assert.deepEqual(await window.behind(one.id, answer.headers), {})
  assert.deepEqual(await window.behind(99, {}), {}, 'one that was kept, and never asked for')
  // Files that never change may come from what the window kept.
  const file = await window.before(`${origin}/assets/a.js`)
  const kept = await send(`${origin}/assets/a.js`, { headers: file.requestHeaders })
  const later = await window.before(`${origin}/assets/a.js`)
  assert.deepEqual(await window.behind(later.id, kept.headers), {})
  const other = await window.before(`${origin}/assets/b.js`)
  assert.deepEqual(await window.behind(other.id, kept.headers), askedAgain(`${origin}/assets/b.js`), 'not used, but asked for')
  await window.before(`${origin}/assets/b.js`, 'GET', {}, other.id)
  assert.deepEqual(await window.behind(other.id, kept.headers), { cancel: true })
})

/** What the window says instead of a kept file it does not use: the same address, and nothing of that file. */
const askedAgain = (address) => ({
  statusLine: 'HTTP/1.1 307 Temporary Redirect', responseHeaders: { Location: [address], 'Cache-Control': ['no-store'] }
})

test('a kept file without a valid proof is asked for anew, once, and only the server itself can answer that', async () => {
  const window = openWindow()
  const address = `${origin}/assets/a.js`
  const first = await window.before(address)
  assert.equal(first.requestHeaders['Cache-Control'], undefined, 'as a rule it may come from what was kept')
  const good = await send(address, { headers: first.requestHeaders })
  const { [PROOF_HEADER]: proof, ...unsigned } = good.headers
  const [nonce, mac] = proof.split('.')
  const flipped = mac.replace(/^./, (one) => (one === '0' ? '1' : '0'))
  const ask = { port, run: 'a'.repeat(32), nonce, method: 'GET', path: '/assets/a.js' }
  const kept = {
    'of a version from before the proof': unsigned,
    'with a proof for another key': { ...unsigned, [PROOF_HEADER]: signAnswer(windowKey(SECRET), ask) },
    'with a proof for another port': { ...unsigned, [PROOF_HEADER]: signAnswer(windowKey(token), { ...ask, port: port + 1 }) },
    'with a damaged proof': { ...unsigned, [PROOF_HEADER]: `${nonce}.${flipped}` },
    'with half a proof': { ...unsigned, [PROOF_HEADER]: nonce },
    'with more than its proof': { ...unsigned, [PROOF_HEADER]: '', 'set-cookie': 'a=b', refresh: '0;url=http://example.com' }
  }
  const cacheOf = ({ requestHeaders }) => requestHeaders['Cache-Control']
  for (const [what, headers] of Object.entries(kept)) {
    const { id } = await window.before(address)
    assert.deepEqual(await window.behind(id, headers), askedAgain(address), what)
    // The runtime follows that under the same number, or for a worker's file under another one.
    for (const number of [id, undefined]) {
      const again = await window.before(address, 'GET', { 'Cache-Control': 'max-age=0' }, number)
      assert.equal(cacheOf(again), 'no-cache', 'past what was kept')
      assert.deepEqual(await window.behind(again.id, headers), { cancel: true }, `${what}: not a third time`)
      const replayed = await window.before(address, 'GET', {}, number)
      assert.deepEqual(await window.behind(replayed.id, good.headers), { cancel: true }, 'nor is a kept proof enough then')
    }
    const other = await window.before(`${origin}/assets/b.js`)
    assert.equal(cacheOf(other), undefined, 'the other files come from what was kept')
    const last = await window.before(address)
    assert.equal(cacheOf(last), 'no-cache', 'until the right answer came')
    const answer = await send(address, { headers: last.requestHeaders })
    assert.equal(answer.status, 200)
    assert.deepEqual(await window.behind(last.id, answer.headers), {}, what)
    const usual = await window.before(address)
    assert.equal(cacheOf(usual), undefined, 'which is kept now')
    assert.deepEqual(await window.behind(usual.id, answer.headers), {})
  }
  const { id } = await window.before(address, 'HEAD')
  assert.deepEqual(await window.behind(id, unsigned), { cancel: true }, 'for files that are read alone')
  const page = await window.before(`${origin}/`)
  assert.deepEqual(await window.behind(page.id, unsigned), { cancel: true }, 'and not for what the server is asked about each time')
})

test('one connection that Windows refuses costs no request; a server that is gone is not waited for', async () => {
  const http = require('node:http')
  const { get } = http
  const window = openWindow()
  const asked = []
  const breaks = (code, times) => (http.get = (options, ...rest) => {
    asked.push(options.path)
    if (asked.length > times) return get(options, ...rest)
    const agent = new http.Agent()
    agent.createConnection = () => {
      const socket = new Socket()
      process.nextTick(() => socket.destroy(Object.assign(new Error(`connect ${code}`), { code, syscall: 'connect' })))
      return socket
    }
    return get({ ...options, agent }, ...rest)
  })
  const ask = () => window.fetch(`${origin}/assets/a.js`, { headers: { 'sec-fetch-site': 'same-origin' } })
  try {
    for (const code of ['EADDRINUSE', 'ECONNRESET']) {
      asked.length = 0
      breaks(code, 2)
      assert.equal((await ask()).text, 'export {}', code)
      assert.equal(new Set(asked).size, 3, 'each hello asks anew')
    }
    asked.length = 0
    breaks('ECONNREFUSED', 1)
    assert.equal(await ask(), 'not sent')
    assert.equal(asked.length, 1)
  } finally {
    http.get = get
  }
})

test('who takes the port after a kept file was refused is sent nothing, and gets nothing in', async () => {
  const window = openWindow()
  const address = `${origin}/assets/a.js`
  const { id } = await window.before(address)
  assert.deepEqual(await window.behind(id, {}), askedAgain(address))
  server.kill()
  await server.ended
  const other = await standIn(port, (_request, response) => response.end(JSON.stringify({ run: 'a'.repeat(32), seal: 'b'.repeat(64) })))
  try {
    assert.equal((await window.before(address, 'GET', {}, id)).cancel, true)
  } finally {
    await other.end()
  }
  sawOnlyHello(other.seen)
  server = await start()
})

test('another program on the MCP port that passes hello on to our server learns nothing', async () => {
  const next = await freePort()
  const relay = await standIn(next, async (request, response) => {
    const answer = await send(`${origin}${request.url}`)
    response.end(answer.text)
  })
  const real = mcpPort
  try {
    mcpPort = next
    const answer = await openWindow().fetch(`http://127.0.0.1:${next}/health`, { headers: { origin, ...bearer(token) } })
    assert.equal(answer, 'not sent')
  } finally {
    mcpPort = real
    await relay.end()
  }
  sawOnlyHello(relay.seen)
})

test('killed while a window is open: who takes the ports gets nothing, and the window goes on after', async () => {
  const window = openWindow()
  const session = () => window.fetch(`${origin}${ROUTE}session`, { method: 'POST', headers: own(), body: SETTINGS })
  assert.equal((await session()).status, 200)
  // The most another program can have: a hello of the server that was, and a request signed for it.
  const old = JSON.parse((await send(`${origin}${ROUTE}hello?n=${'0'.repeat(32)}`)).text)
  const caught = await window.before(`${origin}${ROUTE}session`, 'POST', own())
  server.kill()
  await server.ended
  const pretend = (_request, response) => response.end(JSON.stringify(old))
  const others = [await standIn(port, pretend), await standIn(mcpPort, pretend)]
  try {
    assert.equal(await session(), 'not sent')
    assert.equal(await window.fetch(`${origin}${ROUTE}presence?page=x`), 'not sent')
    assert.equal(await window.fetch(`http://127.0.0.1:${mcpPort}/health`, { headers: { origin, ...bearer(token) } }), 'not sent')
    assert.equal((await window.before(`ws://127.0.0.1:${mcpPort}/`)).cancel, true)
  } finally {
    for (const { end } of others) await end()
  }
  for (const { seen } of others) sawOnlyHello(seen)
  assert.match(readFileSync(join(root, 'window-errors.log'), 'utf8'), /another program answers on port/)
  assert.equal(await session(), 'not sent', 'nor is anything when nobody is there')
  server = await start()
  const replayed = await send(`${origin}${ROUTE}session`, { method: 'POST', headers: caught.requestHeaders, body: SETTINGS })
  assert.equal(replayed, null, 'signed for the run before: dropped, as if nobody were there')
  assert.equal((await session()).status, 200, 'without a new ticket')
})

test('the connector signs its calls, and one taken port in the middle of its work gets no token', async () => {
  const child = spawn(process.execPath, [join(APP, 'mcp.mjs')], { env, windowsHide: true })
  let said = ''
  child.stdout.on('data', (more) => (said += more))
  const ended = new Promise((done) => child.once('exit', done))
  const ask = async (id, method, params = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    for (let i = 0; i < 600; i++, await sleep(50)) {
      const line = said.split('\n').slice(0, -1).map((one) => JSON.parse(one)).find((one) => one.id === id)
      if (line) return line
    }
    throw new Error(`No answer to ${method}`)
  }
  let other
  try {
    assert.ok((await ask(1, 'initialize', { protocolVersion: '2025-06-18' })).result)
    assert.equal((await ask(2, 'tools/list')).result.tools.length, 3)
    server.kill()
    await server.ended
    other = await standIn(port, (request, response) =>
      response.end(JSON.stringify({ app: 'emboss', proof: helloProof(SECRET, request.url.slice(-32)), mcpReady: true })))
    assert.match((await ask(3, 'tools/list')).error.message, /Another program is using port/)
    sawOnlyHello(other.seen)
  } finally {
    await other?.end()
    child.stdin.end()
    await ended
  }
  server = await start()
})

test('a server from before the update is still asked its old way', async () => {
  server.kill()
  await server.ended
  const asked = []
  const older = await standIn(port, (request, response) => {
    const [, nonce] = /hello\?n=(.*)$/.exec(request.url) ?? []
    if (nonce) return response.end(JSON.stringify({ app: 'emboss', proof: helloProof(token, nonce) }))
    asked.push(request.headers)
    response.end('{"build":"old"}')
  })
  const child = spawn(process.execPath, [join(APP, 'lib', 'open.mjs'), '--status'], { env, windowsHide: true })
  let said = ''
  child.stdout.on('data', (more) => (said += more))
  await new Promise((done) => child.once('close', done))
  await older.end()
  assert.match(said, /"build":"old"/)
  assert.deepEqual(asked.map(({ authorization, [PROOF_HEADER]: proof }) => [authorization, proof]), [[`Bearer ${token}`, undefined]])
  server = await start()
})

test('the window has these same files, and does nothing of this without a key', { skip: !existsSync(join(APP, 'window')) && 'no window was built' }, () => {
  for (const name of ['proof.cjs', 'order.cjs', 'main.cjs']) {
    assert.ok(readFileSync(join(APP, 'launcher', 'window', name)).equals(readFileSync(join(APP, 'window', 'resources', 'app', name))), name)
  }
  assert.deepEqual(openWindow(null).listeners, {})
})
