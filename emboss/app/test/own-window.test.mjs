// Emboss's own window as the launcher sees it: when it is used, what it is told, what happens when it
// does not open, and that the data goes along, with a stand-in that shows nothing.
//   node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { alsoInProcesses, pretend } from './stand-in/programs.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss own é-'))
const data = join(root, 'data')
process.env.EMBOSS_DATA = data
process.env.EMBOSS_CONFIG = join(root, 'config.json')
process.env.EMBOSS_READY_MS = '6000'
process.env.ELECTRON_RUN_AS_NODE = '1'
delete process.env.EMBOSS_WINDOW_ARGS
delete process.env.EMBOSS_EDGE_ARGS
// Not the one of `real-browsers.mjs`, which reads where the data is as it loads.
const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
const ports = { appPort: await freePort(), mcpPort: await freePort() }
writeFileSync(process.env.EMBOSS_CONFIG, JSON.stringify({ ...ports, designs: [], startGraceMs: 60_000, icon: join(APP, 'icon', 'emboss-2.ico') }))
const { ORIGIN, paths } = await import('../lib/config.mjs')
const { createCarryOver } = await import('../lib/carry-over.mjs')
const { WindowFailed } = await import('../lib/errors.mjs')
const { startHidden } = await import('../lib/hidden.mjs')
const { profileTaken, savedBrowser } = await import('../lib/profiles.mjs')
const { spawnWindow } = await import('../lib/window.mjs')

const program = pretend(join(root, 'own window', 'Emboss.exe'), 'window.mjs')
// It looks like a browser built on Chromium, as the real one does.
program.write('chrome_100_percent.pak', '')
mkdirSync(join(root, 'own window', 'resources', 'app'), { recursive: true })
const own = {
  exe: program.exe,
  starts: program.starts,
  mode: (words) => program.write('mode', words),
  close: () => program.write('close', ''),
  reopen: () => program.remove('close')
}
alsoInProcesses()
const URL_GIVEN = `${ORIGIN}/__openpencil/app/enter?ticket=secret`
const chrome = join(root, 'Chrome', 'chrome.exe')
const browser = pretend(chrome, 'recorder.mjs')
browser.write('chrome_100_percent.pak', '')
const edgeExe = join(root, 'Edge', 'msedge.exe')
mkdirSync(dirname(edgeExe), { recursive: true })
writeFileSync(edgeExe, '')
writeFileSync(join(dirname(edgeExe), 'msedge_100_percent.pak'), '')
const edge = pretend(edgeExe, 'recorder.mjs')
const inEdge = { id: 'edge', name: 'Microsoft Edge', engine: 'chromium', exe: edgeExe, profile: 'edge-profile' }

const onPC = (...installed) =>
  (process.env.EMBOSS_BROWSERS = JSON.stringify({ default: installed[0] ?? null, installed, window: own.exe }))
const database = `http_127.0.0.1_${ports.appPort}.indexeddb.leveldb`
const workIn = (profile) => join(data, profile, 'Default', 'IndexedDB', database, '000003.log')
const has = (profile) => readFileSync(workIn(profile), 'utf8')
const PLACE = { left: 100, top: 80, right: 1600, bottom: 1030, maximized: true, work_area_left: 0 }
function profile(name, work) {
  mkdirSync(dirname(workIn(name)), { recursive: true })
  mkdirSync(join(data, name, 'Default', 'Local Storage', 'leveldb'), { recursive: true })
  writeFileSync(join(data, name, 'Local State'), '{}')
  writeFileSync(workIn(name), work)
  const placement = { 127: { 0: { 0: { '1_/__openpencil/app/enter': PLACE } } } }
  writeFileSync(join(data, name, 'Default', 'Preferences'), JSON.stringify({ browser: { app_window_placement: placement } }))
}
const record = (value) => { for (const path of [paths.browser, paths.browserCopy]) writeFileSync(path, JSON.stringify(value)) }
const failures = () => JSON.parse(readFileSync(paths.windowFailed, 'utf8')).failures
const logged = []
const carryWith = (hasWindow) =>
  createCarryOver({ route: '/x/', farewell: { script: () => '', sayGoodbye() {} }, log: (line) => logged.push(line), hasWindow })
const carry = carryWith(true)

after(async () => {
  own.close()
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })
})
beforeEach(async () => {
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })
  mkdirSync(join(data, 'run'), { recursive: true })
  mkdirSync(join(data, 'logs'))
  own.reopen()
  own.mode('ready')
  own.starts()
  browser.starts()
  edge.starts()
  logged.length = 0
  onPC()
})
/** Until the window that was opened has ended. */
async function closeWindow(ours) {
  own.close()
  for (let i = 0; i < 100 && profileTaken(ours); i++) await sleep(50)
  assert.equal(profileTaken(ours), false)
  own.reopen()
}

test('the data and the place of the window come along from Edge, whose folder stays as it was', async () => {
  profile('edge-profile', 'work')
  record(inEdge)
  const before = readdirSync(join(data, 'edge-profile'), { recursive: true }).sort()
  const ready = await carry.ready()
  assert.deepEqual([ready.id, ready.profile, ready.exe], ['window', 'window-profile', own.exe])
  assert.equal(has('window-profile'), 'work')
  assert.deepEqual(ready.firstPlace, { rect: [100, 80, 1600, 1030], maximized: true })
  // Without its program, since nothing starts that any more.
  assert.deepEqual(ready.before, { ...inEdge, exe: null })
  assert.deepEqual(savedBrowser(), ready)
  assert.deepEqual(readdirSync(join(data, 'edge-profile'), { recursive: true }).sort(), before)
  assert.equal(has('edge-profile'), 'work')
  // Another start before the window ever opened copies nothing.
  assert.deepEqual(await carry.ready(), ready)
  assert.ok(!existsSync(join(data, 'window-profile-2')))
})

test('it gets its order on its input alone, and what was before is forgotten once it opened', async () => {
  profile('edge-profile', 'work')
  record(inEdge)
  const ours = await carry.ready()
  process.env.EMBOSS_WINDOW_ARGS = '["--headless=new","--extra"]'
  try {
    assert.equal(await spawnWindow(URL_GIVEN), true)
  } finally {
    delete process.env.EMBOSS_WINDOW_ARGS
  }
  const [{ mode, args, order, strange }] = own.starts()
  assert.equal(mode, 'ready')
  assert.deepEqual(strange, [], 'nothing of ours changes how it runs')
  assert.deepEqual(order, {
    url: URL_GIVEN, origin: ORIGIN, place: join(data, 'run', 'window-profile-place.json'),
    firstPlace: { rect: [100, 80, 1600, 1030], maximized: true }, name: 'Emboss', icon: join(APP, 'icon', 'emboss-2.ico'),
    appId: order.appId, starter: join(APP, 'Emboss.exe'), hidden: false, quiet: true, refusesFonts: false
  })
  assert.ok(order.appId)
  assert.equal(args.filter((arg) => arg === `--user-data-dir=${join(data, 'window-profile')}`).length, 1)
  assert.ok(args.includes('--extra') && args.includes('--disable-sync'))
  assert.doesNotMatch(args.join(' '), /ticket|secret|headless/)
  assert.equal(savedBrowser().before, undefined)
  assert.ok(savedBrowser().firstPlace)
  assert.ok(profileTaken(ours), 'it stays open')
  // A second one finds it in its way.
  assert.equal(await spawnWindow(URL_GIVEN), false)
  await closeWindow(ours)
})

test('without a window it ends when its server lets go, the clean way', async () => {
  const ours = await carry.ready()
  const run = await startHidden(ours, () => URL_GIVEN)
  assert.equal(own.starts()[0].order.hidden, true)
  assert.ok(profileTaken(ours))
  assert.equal(await run.close(), true)
  assert.equal(await run.ended, 0)
  assert.equal(own.starts()[0].mode, 'closed')
  assert.equal(profileTaken(ours), false)
})

test('one that is done with the profile is not waited for, though Windows still ends it', async () => {
  const ours = await carry.ready()
  own.mode('linger ready')
  const run = await startHidden(ours, () => URL_GIVEN)
  let isOver = false
  void run.ended.then(() => (isOver = true))
  own.starts()
  assert.equal(await run.close(), true)
  // The next one would find nothing in a database that is still held.
  assert.deepEqual(own.starts().map(({ mode }) => mode), ['closed', 'let go'])
  assert.deepEqual([isOver, profileTaken(ours)], [false, false])
  await (await startHidden(ours, () => URL_GIVEN)).close()
  assert.equal(await run.ended, 0, 'nor ended by force')
})

test('without a window it waits for one that still has the profile, as long as it is needed', async () => {
  const ours = await carry.ready()
  own.mode('busy busy ready')
  const run = await startHidden(ours, () => URL_GIVEN)
  assert.deepEqual(own.starts().map(({ mode }) => mode), ['busy', 'busy', 'ready'])
  await run.close()
  own.mode('busy')
  let asked = 0
  assert.equal(await startHidden(ours, () => URL_GIVEN, { stillNeeded: () => ++asked < 4 }), null)
  assert.ok(!existsSync(paths.windowFailed), 'that is no failure')
})

test('one bad start is tried again at once, and two of them count', async () => {
  const ours = await carry.ready()
  own.mode('fail ready')
  await (await startHidden(ours, () => URL_GIVEN)).close()
  assert.ok(!existsSync(paths.windowFailed))
  own.starts()
  own.mode('fail')
  await assert.rejects(spawnWindow(URL_GIVEN), (error) => error instanceof WindowFailed && /no screen é/.test(error.message))
  assert.equal(own.starts().length, 2)
  own.mode('die')
  await assert.rejects(startHidden(ours, () => URL_GIVEN), /code 5/)
  assert.equal(own.starts().length, 2)
  assert.equal(failures(), 2)
})

test('one slow start does no harm: that program is ended, and the next gets an address of its own', async () => {
  const ours = await carry.ready()
  own.mode('hang ready')
  let asked = 0
  assert.equal(await spawnWindow(URL_GIVEN, async () => `${URL_GIVEN}-${++asked}`), true)
  const [slow, good] = own.starts()
  assert.deepEqual([slow.mode, good.mode, slow.order.url, good.order.url], ['hang', 'ready', URL_GIVEN, `${URL_GIVEN}-1`])
  assert.throws(() => process.kill(slow.pid, 0), 'it is gone')
  assert.ok(!existsSync(paths.windowFailed))
  await closeWindow(ours)
  own.starts()
  own.mode('hang ready')
  await (await startHidden(ours, () => URL_GIVEN)).close()
  assert.deepEqual(own.starts().map(({ mode }) => mode), ['hang', 'ready', 'closed'])
  assert.ok(!existsSync(paths.windowFailed))
  own.mode('hang')
  await assert.rejects(spawnWindow(URL_GIVEN), /not ready after 6 s/)
  assert.deepEqual([own.starts().length, failures()], [2, 1])
})

test('when it cannot open, a browser goes on with the data; a day later it is tried again, not for ever', async () => {
  profile('edge-profile', 'work')
  record(inEdge)
  onPC(chrome)
  const failing = (failures, hours) => {
    own.mode('die')
    return spawnWindow(URL_GIVEN).catch(() => {
      const known = JSON.parse(readFileSync(paths.windowFailed, 'utf8'))
      writeFileSync(paths.windowFailed, JSON.stringify({ ...known, failures, at: Date.now() - hours * 3_600_000 }))
    })
  }
  await carry.ready()
  await failing(1, 1)
  // Never opened, so the data is taken from where it was.
  writeFileSync(workIn('window-profile'), 'must not be used')
  const now = await carry.ready()
  assert.deepEqual([now.id, now.profile, now.before, now.firstPlace], ['chrome', 'chrome-profile', undefined, undefined])
  assert.equal(has('chrome-profile'), 'work')
  assert.equal((await carry.ready()).id, 'chrome')
  writeFileSync(workIn('chrome-profile'), 'newer')
  writeFileSync(paths.windowFailed, JSON.stringify({ ...JSON.parse(readFileSync(paths.windowFailed, 'utf8')), at: Date.now() - 25 * 3_600_000 }))
  const again = await carry.ready()
  assert.deepEqual([again.id, again.profile, again.before.id], ['window', 'window-profile-2', 'chrome'])
  assert.equal(has('window-profile-2'), 'newer')
  // It fails for the last time. Chrome has the data already.
  await failing(3, 100)
  assert.equal((await carry.ready()).profile, 'chrome-profile')
  assert.ok(!existsSync(join(data, 'chrome-profile-2')), 'nothing is copied back')
  // Another version of the program.
  writeFileSync(paths.windowFailed, JSON.stringify({ edition: 'other', failures: 9, at: Date.now() }))
  assert.equal((await carry.ready()).id, 'window')
})

test('after it was in use, a browser gets what is in it', async () => {
  profile('edge-profile', 'work')
  record(inEdge)
  const ours = await carry.ready()
  await spawnWindow(URL_GIVEN)
  await closeWindow(ours)
  writeFileSync(workIn('window-profile'), 'newest')
  own.mode('die')
  await assert.rejects(spawnWindow(URL_GIVEN), WindowFailed)
  onPC(chrome)
  assert.equal((await carry.ready()).id, 'chrome')
  assert.equal(has('chrome-profile'), 'newest')
})

test('with Edge as the default and its own window failing, it opens in Chrome, or tries again', async () => {
  const saved = { id: 'window', name: 'Emboss', engine: 'chromium', exe: own.exe, profile: 'window-profile' }
  for (const record_ of [saved, { ...saved, id: 'emboss', profile: 'emboss-profile' }]) {
    for (const hasWindow of [true, false]) {
      await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 })
      mkdirSync(join(data, 'run'), { recursive: true })
      profile(record_.profile, 'work')
      record(record_)
      const { size, mtimeMs } = statSync(own.exe)
      // For good, but for when there is nothing else.
      writeFileSync(paths.windowFailed, JSON.stringify({ edition: `${size}-${Math.round(mtimeMs)}`, failures: 9, at: Date.now() }))
      onPC(edgeExe)
      if (hasWindow) {
        const ours = await carry.ready()
        assert.equal(ours.id, 'window')
        assert.equal(has(ours.profile), 'work')
        assert.equal(await spawnWindow(URL_GIVEN), true)
        assert.ok(!existsSync(paths.windowFailed))
        await closeWindow(ours)
      } else await assert.rejects(carryWith(false).ready(), /found no browser on this PC/)
      record(record_)
      writeFileSync(paths.windowFailed, JSON.stringify({ edition: `${size}-${Math.round(mtimeMs)}`, failures: 9, at: Date.now() }))
      onPC(edgeExe, chrome)
      const now = await carryWith(hasWindow).ready()
      assert.deepEqual([now.id, now.profile, has(now.profile)], ['chrome', 'chrome-profile', 'work'])
      assert.equal(await spawnWindow(URL_GIVEN), true)
    }
  }
  assert.ok(own.starts().every(({ order }) => order === undefined || order.url === URL_GIVEN), 'never without its order')
  assert.deepEqual(edge.starts(), [])
})

test('a server from before an update may name Edge, which is not started all the same', async () => {
  profile('edge-profile', 'work')
  for (const named of [inEdge, { ...inEdge, id: 'emboss', exe: own.exe }]) {
    onPC(edgeExe, chrome)
    record(named)
    await assert.rejects(spawnWindow(URL_GIVEN), /just updated\. Wait a minute/)
    await assert.rejects(startHidden(named, () => URL_GIVEN), /does not start/)
  }
  await sleep(300)
  assert.deepEqual([edge.starts(), own.starts()], [[], []])
})

test('with no browser on the PC it is tried each time, and Edge is not started', async () => {
  profile('edge-profile', 'work')
  record(inEdge)
  onPC(edgeExe)
  await carry.ready()
  own.mode('die')
  await assert.rejects(spawnWindow(URL_GIVEN), /install a browser such as Chrome/)
  assert.equal((await carry.ready()).id, 'window')
  own.mode('ready')
  assert.equal(await spawnWindow(URL_GIVEN), true)
  assert.ok(!existsSync(paths.windowFailed), 'it works again')
  assert.deepEqual(edge.starts(), [])
  await closeWindow(savedBrowser())
})

test('a build from before it had the window opens in a browser, with the data', async () => {
  profile('window-profile', 'work')
  const saved = { id: 'window', name: 'Emboss', engine: 'chromium', exe: own.exe, profile: 'window-profile' }
  record(saved)
  onPC(chrome)
  assert.equal((await carryWith(false).ready()).profile, 'chrome-profile')
  assert.equal(has('chrome-profile'), 'work')
  assert.equal(has('window-profile'), 'work')
  // Lost records do not lead back to older data either.
  rmSync(paths.browser)
  record(saved)
  assert.equal((await carry.ready()).profile, 'window-profile')
})

const open = (...args) =>
  spawnSync(process.execPath, [join(APP, 'lib', 'open.mjs'), ...args], { env: process.env, encoding: 'utf8', windowsHide: true })
/** At once: asked to stop, it would wait a minute for the page that no stand-in opens. */
function stopServer() {
  if (existsSync(paths.serving)) process.kill(JSON.parse(readFileSync(paths.serving, 'utf8')).pid)
}
const serverLog = () => readFileSync(paths.serverLog, 'utf8')

function makeBuild(more) {
  const build = join(data, 'builds', 'one')
  mkdirSync(join(build, 'web'), { recursive: true })
  mkdirSync(join(build, 'mcp'))
  writeFileSync(join(build, 'web', 'index.html'), '<title>editor</title>')
  writeFileSync(join(build, 'mcp', 'server.mjs'), FAKE_CONNECTOR)
  writeFileSync(join(build, 'build.json'), JSON.stringify({ id: 'one', version: '3.2.1', ...more }))
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
}

test('the whole way: it opens, and when it cannot, the same start opens a browser', { timeout: 120_000 }, async () => {
  makeBuild({ hasWindow: true })
  profile('edge-profile', 'work')
  record(inEdge)
  onPC(chrome)
  try {
    const good = open('--window')
    assert.equal(good.status, 0, good.stderr)
    const [{ order }] = own.starts()
    assert.match(order.url, /enter\?ticket=[\w-]{20,}$/)
    assert.deepEqual(browser.starts(), [])
    await closeWindow(savedBrowser())
    own.mode('fail')
    const bad = open('--window')
    assert.equal(bad.status, 0, bad.stderr)
    const orders = own.starts().filter(({ mode }) => mode === 'fail')
    assert.equal(orders.length, 2)
    for (let i = 0; i < 100 && !existsSync(join(dirname(chrome), 'starts')); i++) await sleep(50)
    const [{ args }] = browser.starts()
    const ticket = /--app=\S+enter\?ticket=([\w-]+)/.exec(args.join(' '))?.[1]
    assert.ok(ticket && !orders[0].order.url.includes(ticket), 'with a ticket of its own')
    assert.ok(args.includes(`--user-data-dir=${join(data, 'chrome-profile')}`))
    assert.equal(savedBrowser().id, 'chrome')
    assert.equal(has('chrome-profile'), 'work')
    assert.match(serverLog(), /own window could not open: no screen é/)
    assert.doesNotMatch(serverLog(), new RegExp(ticket))
  } finally {
    stopServer()
  }
})

test('the whole way when the first start is too slow: the next ones have a ticket of their own', { timeout: 120_000 }, async () => {
  makeBuild({ hasWindow: true })
  onPC(chrome)
  // The second finds the profile in use, and the third must not go back to the first one's ticket.
  own.mode('hang busy ready')
  try {
    const run = open('--window')
    assert.equal(run.status, 0, run.stderr)
    const [slow, busy, good] = own.starts()
    assert.deepEqual([slow.mode, busy.mode, good.mode], ['hang', 'busy', 'ready'])
    assert.equal(good.order.url, busy.order.url)
    assert.match(good.order.url, /enter\?ticket=[\w-]{20,}$/)
    assert.notEqual(good.order.url, slow.order.url)
    assert.match(serverLog(), /too slow to open; it is started once more/)
    assert.doesNotMatch(serverLog(), /could not open/)
    assert.deepEqual([browser.starts(), savedBrowser().id], [[], 'window'])
    await closeWindow(savedBrowser())
  } finally {
    stopServer()
  }
})

test('the whole way for Claude: a browser without a window is tried when it cannot start', { timeout: 120_000 }, async () => {
  makeBuild({ hasWindow: true })
  onPC(chrome)
  own.mode('die')
  try {
    const run = open('--hidden')
    // The stand-in for the browser ends at once too, and the person hears of that one.
    assert.match(run.stderr, /Google Chrome ended at once/)
    assert.equal(savedBrowser().id, 'chrome')
    assert.ok(browser.starts()[0].args.includes('--headless=new'))
    assert.match(serverLog(), /own window could not open: it ended at once \(code 5\)/)
  } finally {
    stopServer()
  }
})

test('a build without the mark never opens it', { timeout: 60_000 }, async () => {
  makeBuild({})
  onPC(chrome)
  try {
    assert.equal(open('--window').status, 0)
    assert.equal(own.starts().length, 0)
    assert.equal(savedBrowser().id, 'chrome')
  } finally {
    stopServer()
  }
})
