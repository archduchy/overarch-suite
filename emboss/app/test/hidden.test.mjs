// Claude at work with no window, in a real browser, which shows nothing: `mcp.mjs`, the server, and a
// small page that keeps its documents the way the editor does. TEST_BROWSER picks one of
// `real-browsers.mjs`; otherwise it is the first there is.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { launcherPath } from '../lib/launcher.mjs'
import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { describe, freePort, installed, onPC } from './real-browsers.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const wanted = process.env.TEST_BROWSER
const browser = describe(wanted ? installed[wanted] : Object.values(installed).find(Boolean))
/** How often the test below ends the browser; more when asked, since each takes some seconds. */
const KILLS = Number(process.env.KILLS) || 4
const skip = !browser && `needs ${wanted ?? 'a browser'}`
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
// No window can open in here, whatever goes wrong: the browser would run it without one too.
const env = {
  ...process.env, EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data, FAKE_HEALTH: 'ok',
  EMBOSS_BROWSERS: onPC(browser?.exe),
  EMBOSS_WINDOW_ARGS: browser?.engine === 'firefox' ? '["-headless"]' : '["--headless=new"]'
}
let port

/** The editor as far as the server knows it: its documents are the number of starts so far. */
const PAGE = `<script type="module">
let pass = ''
const tell = (action, body = {}) => fetch('/__openpencil/app/' + action, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-emboss-page': pass }, body: JSON.stringify(body)
}).then((answer) => answer.json())
const key = new URL(location).searchParams.get('emboss_page')
pass = (await tell('claim', { page: crypto.randomUUID(), key })).pass
if (!pass) throw new Error('Not the editor')
const open = await tell('arrive')
const documents = [...(open.list?.documents ?? []), document.cookie.includes('emboss_editor=hidden') ? 'hidden' : 'window']
new EventSource('/__openpencil/app/presence?page=' + pass).addEventListener('leave', () => tell('left', { documents }))
await tell('settled', { session: 'mine' })
await tell('open', { session: 'mine', open: 'word' })
</script>`

const run = (script, ...args) =>
  spawnSync(process.execPath, [join(APP, script), ...args], { env, encoding: 'utf8', windowsHide: true })
const status = () => JSON.parse(run('lib/open.mjs', '--status').stdout)
const opened = () => JSON.parse(readFileSync(join(data, 'run', 'open-documents.json'), 'utf8'))
const log = () => readFileSync(join(data, 'logs', 'server.log'), 'utf8')

/**
 * How many windows are open. The server ends itself soon after the last one went, on a busy PC
 * before anyone can ask; that is no window too, but only when it left for that reason.
 */
function windowsOpen() {
  const { stdout } = run('lib/open.mjs', '--status')
  if (stdout.trim() !== 'Not running') return JSON.parse(stdout).windows
  assert.match(log(), /Stopping: no window open and Claude is idle\n$/)
  return 0
}

function connect() {
  const child = spawn(process.execPath, [join(APP, 'mcp.mjs')], { env, windowsHide: true })
  const lines = []
  createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)))
  let ids = 0
  return {
    end: () => (child.stdin.end(), new Promise((done) => child.once('exit', done))),
    async ask(method, params = {}) {
      const id = ++ids
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (let i = 0; i < 2400; i++) {
        const answer = lines.find((line) => line.id === id)
        if (answer) return answer
        await sleep(50)
      }
      throw new Error(`No answer to ${method}`)
    }
  }
}
const hello = { protocolVersion: '2025-06-18' }

/** A window as the person has it, made up of its requests. */
async function openWindow() {
  const token = readFileSync(join(data, 'run', 'token'), 'utf8')
  const own = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  const send = (path, headers, body, keep) =>
    new Promise((done, fail) => {
      const request = httpRequest({ host: '127.0.0.1', port, path: `/__openpencil/app/${path}`, method: body ? 'POST' : 'GET', headers, agent: false }, (response) => {
        response.on('error', () => undefined)
        if (keep) return done({ close: () => request.destroy() })
        let text = ''
        response.on('data', (chunk) => (text += chunk)).on('end', () => done({ headers: response.headers, text }))
      })
      request.on('error', fail)
      request.end(body)
    })
  const { ticket } = JSON.parse((await send('ticket', { host: own.host, authorization: `Bearer ${token}` }, '{}')).text)
  const { headers } = await send(`enter?ticket=${ticket}`, { host: own.host, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' })
  const cookie = headers['set-cookie'].map((line) => line.split(';')[0]).join('; ')
  own.cookie = cookie
  const key = new URL(headers.location, own.origin).searchParams.get('emboss_page')
  const claim = JSON.stringify({ page: randomUUID(), key })
  own['x-emboss-page'] = JSON.parse((await send('claim', own, claim)).text).pass
  const page = await send(`presence?page=${own['x-emboss-page']}`, own, null, true)
  const { list } = JSON.parse((await send('arrive', own, '{}')).text)
  return { list, close: page.close, settle: () => send('settled', own, '{"session":"window"}') }
}

before(async () => {
  const build = join(data, 'builds', 'one')
  mkdirSync(join(build, 'web'), { recursive: true })
  mkdirSync(join(build, 'mcp'))
  writeFileSync(join(build, 'web', 'index.html'), PAGE)
  writeFileSync(join(build, 'mcp', 'server.mjs'), FAKE_CONNECTOR)
  writeFileSync(join(build, 'build.json'), '{"id":"one","version":"3.2.1","hasWindow":true}')
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  port = await freePort()
  writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({
    repo: '.', appPort: port, mcpPort: await freePort(), designs: 'designs', lingerMs: 1_000, claudeIdleMs: 4_000
  }))
})
after(async () => {
  run('mcp.mjs', '--quit')
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('asking what there is starts no editor, and the first call starts one without a window', { skip }, async () => {
  const client = connect()
  const { result } = await client.ask('initialize', hello)
  assert.match(result.instructions, /works without a window/)
  const { tools } = (await client.ask('tools/list')).result
  assert.equal(tools.at(-1).name, 'show_window')
  await client.ask('tools/call', { name: 'get_authoring_reference' })
  assert.equal(status().hidden, false)
  await Promise.all([client.ask('tools/call', { name: 'one' }), client.ask('tools/call', { name: 'two' })])
  const now = status()
  assert.deepEqual([now.hidden, now.windows, now.moving], [true, 0, null])
  for (let i = 0; i < 100 && !opened().open; i++) await sleep(50)
  assert.deepEqual(opened(), { session: 'mine', open: 'word' })
  assert.equal(log().split('Editor without a window started').length, 2, 'one for both calls')
  await client.end()
})

test('the window gets its documents, and calls wait until it has opened them', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  await client.ask('tools/call', { name: 'one' })
  const window = await openWindow()
  assert.deepEqual(window.list, { documents: ['hidden'] })
  const now = status()
  assert.deepEqual([now.hidden, now.windows, now.moving], [false, 1, 'window'])
  let answered = false
  const call = client.ask('tools/call', { name: 'two' }).then((answer) => (answered = answer))
  await sleep(500)
  assert.equal(answered, false)
  await window.settle()
  assert.equal((await call).result.content[0].text, 'two')
  assert.equal(status().hidden, false, 'Claude works in the window')
  // The launcher, where there is one, looks for a real window and would open its own.
  if (!launcherPath()) {
    const shown = await client.ask('tools/call', { name: 'show_window', arguments: {} })
    assert.match(shown.result.content[0].text, /window is open/)
  }
  window.close()
  await client.end()
})

test('unused it closes everything, and the next call goes on where it was', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  await client.ask('tools/call', { name: 'one' })
  const [, pid] = /started \((\d+)\)(?![\s\S]*started \()/.exec(log())
  for (let i = 0; i < 600 && run('lib/open.mjs', '--status').stdout.trim() !== 'Not running'; i++) await sleep(100)
  assert.throws(() => process.kill(Number(pid), 0), 'no browser is left')
  assert.deepEqual(opened().list, { documents: ['hidden'] })
  const again = await client.ask('tools/call', { name: 'two' })
  assert.equal(again.result.content[0].text, 'two')
  assert.match(again.result.resumed, /^s\d+-\d+$/, 'the new session goes on with the last one\'s document')
  await client.end()
})

test('an editor that broke off is started again by the next call', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  await client.ask('tools/call', { name: 'one' })
  const [, pid] = /started \((\d+)\)(?![\s\S]*started \()/.exec(log())
  process.kill(Number(pid))
  // A busy PC takes its time to end a program.
  for (let i = 0; i < 300 && status().hidden; i++) await sleep(100)
  assert.match(log(), /ended by itself/)
  assert.ok((await client.ask('tools/call', { name: 'two' })).result)
  assert.equal(status().hidden, true)
  await client.end()
})

test('a call right after the editor was killed starts another, every time', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  await client.ask('tools/call', { name: 'one' })
  for (let i = 0; i < KILLS; i++) {
    const [, pid] = /started \((\d+)\)(?![\s\S]*started \()/.exec(log())
    process.kill(Number(pid))
    // At once, and then again while its processes are ending.
    for (const wait of [0, 200, 1500]) {
      await sleep(wait)
      const answer = await client.ask('tools/call', { name: `after ${i}` })
      assert.equal(answer.result?.content[0].text, `after ${i}`, `${JSON.stringify(answer.error)}\n${log()}`)
    }
    for (let j = 0; j < 600 && log().endsWith(`(${pid})\n`); j++) {
      await client.ask('tools/call', { name: 'again' })
      await sleep(100)
    }
    // Its end may have been noticed only after that call.
    await client.ask('tools/call', { name: 'once more' })
    const now = status()
    assert.deepEqual([now.hidden, now.moving], [true, null], `kill ${i}`)
  }
  await client.end()
})

test('a window that was killed is not opened again beside the one Claude gets', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  assert.equal(run('lib/open.mjs', '--window').status, 0)
  const profile = join(data, `${browser.id}-profile`)
  const pages = join(profile, ...(browser.engine === 'firefox' ? ['sessionstore-backups'] : ['Default', 'Sessions']))
  for (let i = 0; i < 600 && !(status().windows === 1 && status().moving === null); i++) await sleep(100)
  // The browser writes down what it shows some seconds after it opened it; Emboss's own window does not.
  const written = () => browser.id === 'window' || (existsSync(pages) && readdirSync(pages).length > 0)
  for (let i = 0; i < 300 && !written(); i++) await sleep(100)
  assert.ok(written())
  await sleep(3_000)
  const kill = `Get-CimInstance Win32_Process -Filter "Name='${basename(browser.exe)}'" | Where-Object { $_.CommandLine -like '*${profile}*' } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId -ErrorAction SilentlyContinue }`
  spawnSync('powershell', ['-NoProfile', '-Command', kill], { windowsHide: true })
  for (let i = 0; i < 100 && windowsOpen() > 0; i++) await sleep(50)
  const asked = log().split('A page that is not the editor').length
  await client.ask('tools/call', { name: 'after' })
  await sleep(2_000)
  const now = status()
  assert.deepEqual([now.hidden, now.windows, now.moving], [true, 0, null])
  assert.equal(log().split('A page that is not the editor').length, asked, 'no other page asked to be the editor')
  await client.end()
})

test('--quit ends the editor without a window, but nothing while a window is open', { skip }, async () => {
  const client = connect()
  await client.ask('initialize', hello)
  await client.ask('tools/call', { name: 'one' })
  const window = await openWindow()
  await window.settle()
  const refused = run('mcp.mjs', '--quit')
  assert.deepEqual([refused.status, /still open/.test(refused.stderr)], [1, true], refused.stderr)
  assert.ok((await client.ask('tools/call', { name: 'two' })).result, 'the connector still runs')
  window.close()
  for (let i = 0; i < 100 && windowsOpen() > 0; i++) await sleep(50)
  await client.ask('tools/call', { name: 'three' })
  assert.equal(status().hidden, true)
  const done = run('mcp.mjs', '--quit')
  assert.equal(done.status, 0, done.stderr)
  assert.ok(opened().list, 'what was open waits for the next start')
  assert.equal(run('lib/open.mjs', '--status').stdout.trim(), 'Not running')
})

test('unsaved work that the editor cannot hand over keeps it running', { skip }, async () => {
  const other = join(root, 'stays')
  const build = join(other, 'builds', 'one')
  cpSync(join(data, 'builds'), join(other, 'builds'), { recursive: true })
  const config = JSON.parse(readFileSync(env.EMBOSS_CONFIG, 'utf8'))
  const settings = { ...env, EMBOSS_CONFIG: join(root, 'stays.json'), EMBOSS_DATA: other }
  writeFileSync(settings.EMBOSS_CONFIG, JSON.stringify({
    ...config, appPort: await freePort(), mcpPort: await freePort(), leaveMs: 1_000, claudeIdleMs: 60_000
  }))
  // Twice it answers with a list that breaks off, which counts as no answer.
  writeFileSync(join(build, 'web', 'index.html'), PAGE.replace("tell('left', { documents })", `(window.asked = (window.asked ?? 0) + 1) > 2
    ? tell('left', { documents })
    : fetch('/__openpencil/app/left', { method: 'POST', body: '{"documents":[' })`))
  const tell = (option) =>
    spawnSync(process.execPath, [join(APP, 'lib', 'open.mjs'), option], { env: settings, encoding: 'utf8', windowsHide: true })
  const now = () => JSON.parse(tell('--status').stdout)
  assert.equal(tell('--hidden').status, 0)
  try {
    const refused = tell('--window')
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /unsaved work that it could not hand over/)
    assert.equal(tell('--stop').status, 5)
    const { hidden, moving, stopping, windows } = now()
    assert.deepEqual({ hidden, moving, stopping, windows }, { hidden: true, moving: null, stopping: false, windows: 0 })
    assert.equal(tell('--hidden').status, 0, 'and it goes on')
  } finally {
    assert.equal(tell('--stop').status, 0, 'once it hands them over, it ends')
  }
})

test('--quit ends a copy in another folder that has the ports, window or not', { skip }, async () => {
  // As an older one: with its own data, and so its own token.
  const folder = join(root, 'older copy')
  for (const part of ['lib', 'mcp.mjs', 'version.json']) cpSync(join(APP, part), join(folder, part), { recursive: true })
  cpSync(env.EMBOSS_CONFIG, join(folder, 'config.json'))
  cpSync(join(data, 'builds'), join(folder, 'data', 'builds'), { recursive: true })
  const older = { ...env, EMBOSS_CONFIG: '', EMBOSS_DATA: '' }
  const start = () =>
    spawnSync(process.execPath, [join(folder, 'lib', 'open.mjs'), '--hidden'], { env: older, encoding: 'utf8', windowsHide: true })
  const started = start()
  assert.equal(started.status, 0, started.stderr)
  const refused = run('lib/open.mjs')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /Another copy of Emboss is running, from ".*older copy"[^]*--quit/)
  const done = run('mcp.mjs', '--quit')
  assert.equal(done.status, 0, done.stderr)
  assert.match(readFileSync(join(folder, 'data', 'logs', 'server.log'), 'utf8'), /Editor without a window closed/)
  const ours = run('lib/open.mjs')
  assert.equal(ours.status, 0, 'the ports are free')
})

test('nothing that runs works in the program folder, so an update can rename it', { skip }, async () => {
  const folder = join(root, 'program')
  const other = join(root, 'program data')
  for (const part of ['lib', 'mcp.mjs', 'version.json']) cpSync(join(APP, part), join(folder, part), { recursive: true })
  cpSync(join(data, 'builds'), join(other, 'builds'), { recursive: true })
  const ports = { appPort: await freePort(), mcpPort: await freePort() }
  writeFileSync(join(folder, 'config.json'), JSON.stringify({ ...JSON.parse(readFileSync(env.EMBOSS_CONFIG, 'utf8')), ...ports }))
  const open = (option) =>
    spawnSync(process.execPath, [join(folder, 'lib', 'open.mjs'), option], {
      env: { ...env, EMBOSS_CONFIG: '', EMBOSS_DATA: other }, encoding: 'utf8', windowsHide: true, cwd: root
    })
  const started = open('--hidden')
  assert.equal(started.status, 0, started.stderr)
  try {
    renameSync(folder, `${folder} renamed`)
    renameSync(`${folder} renamed`, folder)
  } finally {
    assert.equal(open('--stop').status, 0)
  }
})

test('with a build from before there was an editor without a window, the launcher is told to open one', { skip }, async () => {
  run('mcp.mjs', '--quit')
  const builds = join(data, 'builds')
  cpSync(join(builds, 'one'), join(builds, 'old'), { recursive: true })
  writeFileSync(join(builds, 'old', 'build.json'), '{"id":"old"}')
  writeFileSync(join(builds, 'current.json'), '{"id":"old"}')
  const before = Date.now()
  assert.equal(run('lib/open.mjs', '--hidden').status, 6)
  assert.ok(Date.now() - before < 20_000, 'at once, not after the time an editor may take')
  assert.deepEqual([status().build, status().hidden], ['old', false])
  // Once the new build is there, it takes the server's place without a window.
  writeFileSync(join(builds, 'current.json'), '{"id":"one"}')
  assert.equal(run('lib/open.mjs', '--hidden').status, 0)
  assert.deepEqual([status().build, status().hidden], ['one', true])
})
