// Emboss's own window with the real editor in it, see-through: its server is killed, another program
// takes both ports, and the server comes back.  node --test test/window-proof.test.mjs
// Needs a build and a window made here (`build.mjs`). EMBOSS_TEST_APP names another copy of the program.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { freePort, installed, onPC } from './real-browsers.mjs'

const HERE = resolve(fileURLToPath(import.meta.url), '..', '..')
const APP = process.env.EMBOSS_TEST_APP ?? HERE
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
const env = {
  ...process.env, EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data,
  EMBOSS_BROWSERS: onPC(installed.window), EMBOSS_WINDOW: join(APP, 'window'), EMBOSS_WINDOW_ARGS: '["--headless=new"]'
}
const builds = join(HERE, 'data', 'builds')
const skip = !(installed.window && existsSync(join(builds, 'current.json'))) && 'needs a build and its window'

const open = (...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(APP, 'lib', 'open.mjs'), ...args], { env, encoding: 'utf8', windowsHide: true })
  return { status, stdout, stderr }
}
const status = () => {
  try {
    return JSON.parse(open('--status').stdout)
  } catch {
    return {}
  }
}
const windowPid = () => Number(readFileSync(join(data, 'run', 'window-pid'), 'utf8'))
const runs = (pid) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
async function until(what, holds, patience = 120_000) {
  for (const deadline = Date.now() + patience; ; await sleep(300)) {
    if (await holds()) return
    assert.ok(Date.now() < deadline, `${what}\n${existsSync(join(data, 'logs', 'server.log')) ? readFileSync(join(data, 'logs', 'server.log'), 'utf8').slice(-1500) : ''}`)
  }
}

/** Another program on `port` that answers whatever it is asked, as well as it can, and writes all down. */
async function standIn(port, hello) {
  const seen = []
  const sockets = new Set()
  const note = (request) => seen.push(`${request.method} ${request.url}\n${request.rawHeaders.join('\n')}`)
  const other = createServer((request, response) => {
    note(request)
    request.on('data', (more) => seen.push(String(more)))
    const origin = request.headers.origin ?? '*'
    response.writeHead(200, {
      'content-type': 'application/json', 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type'
    })
    response.end(JSON.stringify(hello))
  })
  other.on('connection', (socket) => sockets.add(socket.on('error', () => {})))
  other.on('upgrade', (request, socket) => {
    note(request)
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    socket.on('data', (frame) => {
      const start = (frame[1] & 127) === 126 ? 4 : 2
      const mask = frame.subarray(start, start + 4)
      seen.push(`said: ${Buffer.from(frame.subarray(start + 4).map((byte, i) => byte ^ mask[i % 4]))}`)
    })
  })
  await until('the port is free', () => new Promise((done) => {
    other.once('error', () => done(false)).listen(port, '127.0.0.1', () => done(true))
  }), 20_000)
  return {
    seen,
    end: () => new Promise((done) => {
      other.close(done)
      for (const socket of sockets) socket.destroy()
    })
  }
}

after(async () => {
  if (existsSync(join(data, 'run', 'window-pid')) && runs(windowPid())) process.kill(windowPid())
  for (let i = 0; i < 40 && open('--stop').status !== 0; i++) await sleep(500)
  await rm(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 300 })
})

test('killed under an open window: a program on its ports gets nothing, and the window goes on after', { skip, timeout: 600_000 }, async () => {
  const [port, mcpPort] = [await freePort(), await freePort()]
  const { id } = JSON.parse(readFileSync(join(builds, 'current.json'), 'utf8'))
  mkdirSync(join(data, 'builds'), { recursive: true })
  cpSync(join(builds, id), join(data, 'builds', id), { recursive: true })
  writeFileSync(join(data, 'builds', 'current.json'), JSON.stringify({ id }))
  writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ repo: '.', appPort: port, mcpPort, designs: join(root, 'designs'), startGraceMs: 300_000 }))
  const health = () => fetch(`http://127.0.0.1:${mcpPort}/health`).then((answer) => answer.json()).then((is) => is.status, () => null)
  /** The page holds its line to the server, and its editor answers through the MCP server. */
  const isWhole = async () => (await health()) === 'ok' && status().windows === 1

  const opened = open('--window')
  assert.equal(opened.status, 0, opened.stderr)
  await until('the window is at work', isWhole)
  const claude = spawnSync(process.execPath, [join(APP, 'mcp.mjs'), '--check'], { env, encoding: 'utf8', windowsHide: true })
  assert.match(claude.stdout, /Emboss answers, with \d+ tools/, claude.stderr)
  const [pid, token] = [windowPid(), readFileSync(join(data, 'run', 'token'), 'utf8')]
  const hello = await fetch(`http://127.0.0.1:${port}/__openpencil/app/hello?n=${'0'.repeat(32)}`).then((answer) => answer.json())

  process.kill(status().pid)
  const others = [await standIn(port, hello), await standIn(mcpPort, hello)]
  try {
    await until('it asks for something', () => others[0].seen.length > 0, 60_000)
    await sleep(10_000)
  } finally {
    for (const { end } of others) await end()
  }
  const all = others.flatMap(({ seen }) => seen)
  const secrets = all.filter((one) => one.includes(token) || /emboss-window|x-emboss-page|bearer|page=/i.test(one))
  assert.equal(secrets.length, 0, `it saw ${secrets.length} with a secret in them, such as ${secrets[0]?.split('\n')[0].replace(/=.*/, '=...')}`)
  assert.ok(others[0].seen.length > 2, 'it goes on asking who is there')
  for (const one of all) assert.match(one, /^GET \/__openpencil\/app\/hello\?n=[0-9a-f]{32}\n/)

  assert.equal(open().status, 0)
  await until('the window goes on by itself', isWhole)
  assert.equal(windowPid(), pid, 'no other was opened')
  assert.ok(runs(pid), 'and it is the same one')
  const errors = join(data, 'run', 'window-errors.log')
  assert.match(readFileSync(errors, 'utf8'), /another program answers on port/)
  assert.doesNotMatch(readFileSync(errors, 'utf8'), /was not from Emboss/)
})
