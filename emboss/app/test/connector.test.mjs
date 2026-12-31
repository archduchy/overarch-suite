// mcp.mjs, what Claude Code starts, against a made-up build; and the settings of an earlier version.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync
} from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { removeFolder } from './remove-folder.mjs'
import { standInBrowser } from './stand-in.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
const env = { ...process.env, ...standInBrowser(root), EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data }
const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
const run = (script, args, settings = env) =>
  spawnSync(process.execPath, [join(APP, script), ...args], { env: settings, encoding: 'utf8', windowsHide: true })
const open = (option) => run(join('lib', 'open.mjs'), [option])

/** A connector as Claude Code runs it. */
function connect(settings = {}) {
  const { cwd, ...more } = settings
  const child = spawn(process.execPath, [join(APP, 'mcp.mjs')], { cwd, env: { ...env, ...more }, windowsHide: true })
  const lines = []
  createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)))
  let ids = 0
  return {
    child,
    lines,
    ended: new Promise((done) => child.once('exit', done)),
    async ask(method, params = {}) {
      const id = ++ids
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      for (let i = 0; i < 400; i++) {
        const answer = lines.find((line) => line.id === id)
        if (answer) return answer
        await sleep(50)
      }
      throw new Error(`No answer to ${method}`)
    }
  }
}

before(async () => {
  const build = join(data, 'builds', 'one')
  mkdirSync(join(build, 'web'), { recursive: true })
  mkdirSync(join(build, 'mcp'))
  writeFileSync(join(build, 'web', 'index.html'), '')
  writeFileSync(join(build, 'mcp', 'server.mjs'), FAKE_CONNECTOR)
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ repo: '.', appPort: await freePort(), mcpPort: await freePort(), designs: 'designs' }))
})
after(() => {
  open('--stop')
  removeFolder(root)
})

test('it starts the server, lists every tool, and tells of a changed list after a restart', async () => {
  const client = connect()
  const hello = await client.ask('initialize', { protocolVersion: '2025-06-18' })
  assert.equal(hello.result.serverInfo.name, 'emboss')
  const list = await client.ask('tools/list')
  assert.deepEqual([list.result.tools.length, list.result.every, list.result.startsAgain], [3, true, true])
  assert.equal(client.lines.length, 2, 'nothing else is said')
  assert.equal(open('--stop').status, 0)
  assert.equal((await client.ask('tools/list')).result.tools.length, 3, 'it starts again by itself')
  assert.ok(client.lines.some((line) => line.method === 'notifications/tools/list_changed'))
  client.child.stdin.end()
  assert.equal(await client.ended, 0)
})

test('it says which project it was started in, and the server hears which other folders the owner chose', async () => {
  const settings = JSON.parse(readFileSync(env.EMBOSS_CONFIG, 'utf8'))
  const project = join(root, 'héro → game')
  mkdirSync(project)
  const file = join(project, 'plan.fig')
  const about = async (client) => {
    const { result } = await client.ask('tools/call', { name: 'get_authoring_reference', arguments: { file } })
    return result
  }
  const first = connect({ cwd: project, CLAUDE_PROJECT_DIR: '' })
  const clients = [first]
  try {
    await first.ask('initialize', { protocolVersion: '2025-06-18' })
    const told = await about(first)
    assert.equal(decodeURIComponent(told.project), project)
    assert.deepEqual([told.asked, told.more, told.kept], [true, [], true])
    assert.deepEqual(told.closed, [APP, data])
    assert.ok(told.howToAdd.includes(env.EMBOSS_CONFIG))
    // Without a restart.
    writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ ...settings, folders: ['art', '~/Pictures/game'] }))
    assert.deepEqual((await about(first)).more, [join(root, 'art'), join(homedir(), 'Pictures', 'game')])
    writeFileSync(env.EMBOSS_CONFIG, '{ half')
    assert.equal((await about(first)).more, 'SyntaxError')
    writeFileSync(env.EMBOSS_CONFIG, JSON.stringify(settings))
    // Started now, as a connector reads its settings when it starts.
    const second = connect({ CLAUDE_PROJECT_DIR: root })
    clients.push(second)
    await second.ask('initialize', { protocolVersion: '2025-06-18' })
    assert.equal(decodeURIComponent((await about(second)).project), root)
    assert.deepEqual(JSON.parse(readFileSync(join(data, 'run', 'given-files.json'), 'utf8')), [file])
  } finally {
    writeFileSync(env.EMBOSS_CONFIG, JSON.stringify(settings))
    for (const { child, ended } of clients) {
      child.stdin.end()
      await ended
    }
    assert.equal(open('--stop').status, 0)
  }
})

test('a program that took the MCP port gets no token, though it answers as Emboss would', async () => {
  assert.equal(open('--stop').status, 0)
  // From a start before; the token in it opens the next server too.
  mkdirSync(join(data, 'run'), { recursive: true })
  writeFileSync(join(data, 'run', 'mcp.json'), JSON.stringify({ clientToken: 'secret' }))
  // The answers kept by the sessions before, which need no server.
  const kept = join(data, 'run', 'first-answers')
  assert.equal(readdirSync(kept).length, 1)
  const seen = []
  const other = createHttpServer((request, response) => {
    seen.push(request.headers.authorization)
    response.end(JSON.stringify({ status: 'ok' }))
  })
  const { mcpPort } = JSON.parse(readFileSync(env.EMBOSS_CONFIG, 'utf8'))
  await new Promise((done) => other.listen(mcpPort, '127.0.0.1', done))
  const early = connect()
  await early.ask('initialize', { protocolVersion: '2025-06-18' })
  const called = await early.ask('tools/call', { name: 'get_codegen_prompt' })
  assert.match(JSON.stringify(called), /MCP server did not start/)
  assert.deepEqual(seen.filter(Boolean), [])
  early.child.stdin.end()
  await early.ended
  rmSync(kept, { recursive: true })
  const client = connect()
  try {
    for (let i = 0; i < 2; i++) {
      const answer = await client.ask('initialize', { protocolVersion: '2025-06-18' })
      assert.match(answer.error?.message ?? 'answered', /MCP server did not start/)
    }
    assert.deepEqual(seen.filter(Boolean), [])
  } finally {
    client.child.stdin.end()
    await client.ended
    await new Promise((done) => (other.close(done), other.closeAllConnections()))
    assert.equal(open('--stop').status, 0)
  }
})

test('--check says how many tools answer, and --quit ends every connector and the server', async () => {
  const client = connect()
  await client.ask('initialize', { protocolVersion: '2025-06-18' })
  const checked = run('mcp.mjs', ['--check'])
  assert.equal(checked.stdout.trim(), 'Emboss answers, with 3 tools.', checked.stderr)
  const quit = spawn(process.execPath, [join(APP, 'mcp.mjs'), '--quit'], { env, windowsHide: true })
  assert.equal(await new Promise((done) => quit.once('exit', done)), 0)
  assert.equal(await client.ended, 0)
  assert.match(open('--status').stdout, /Not running/)
  assert.equal(run('mcp.mjs', ['--other']).status, 1)
  const later = connect()
  assert.ok((await later.ask('initialize', { protocolVersion: '2025-06-18' })).result, 'the next one starts as usual')
  await sleep(2_000)
  assert.equal(later.child.exitCode, null, 'and stays')
  later.child.stdin.end()
  await later.ended
})

test('settings of an earlier version are taken over once, and not from under an open window', { skip: process.platform !== 'win32' }, () => {
  const home = join(root, 'home')
  const local = join(root, 'local')
  const old = join(local, 'Old', 'edge-profile')
  mkdirSync(join(old, 'Default', 'IndexedDB'), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(old, 'Local State'), '{}')
  writeFileSync(join(old, 'Default', 'IndexedDB', 'drafts'), 'one')
  writeFileSync(join(old, 'lockfile'), '')
  const config = join(root, 'friends.json')
  writeFileSync(config, JSON.stringify({ appPort: 4001, mcpPort: 4002, homeFolder: '.new', oldLocalFolder: 'Old' }))
  const code = `const { ensureDataDir } = await import(${JSON.stringify(new URL('../lib/config.mjs', import.meta.url).href)})
    const { takeOverOldData } = await import(${JSON.stringify(new URL('../lib/take-over.mjs', import.meta.url).href)})
    ensureDataDir(); await takeOverOldData()`
  const start = (more = {}) => {
    const settings = { ...process.env, EMBOSS_CONFIG: config, USERPROFILE: home, LOCALAPPDATA: local, ...more }
    delete settings[more.EMBOSS_DATA ? '' : 'EMBOSS_DATA']
    return spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: settings, encoding: 'utf8', windowsHide: true })
  }
  const kept = join(home, '.new', 'edge-profile', 'Default', 'IndexedDB', 'drafts')
  assert.match(start().stderr, /An older Emboss is still open/)
  assert.ok(!existsSync(join(home, '.new', 'edge-profile')))
  rmSync(join(old, 'lockfile'))
  assert.equal(start({ EMBOSS_DATA: join(root, 'trial') }).stderr, '')
  assert.ok(!existsSync(join(root, 'trial', 'edge-profile')), 'a trial takes nothing over')
  assert.equal(start().stderr, '')
  assert.equal(readFileSync(kept, 'utf8'), 'one')
  writeFileSync(join(old, 'Default', 'IndexedDB', 'drafts'), 'changed')
  assert.equal(start().stderr, '')
  assert.equal(readFileSync(kept, 'utf8'), 'one', 'only the first time')
  assert.deepEqual(readdirSync(join(home, '.new')).sort(), ['builds', 'edge-profile', 'logs', 'run'])
})

test('starts at the same moment take the old settings over once, and whole', { skip: process.platform !== 'win32' }, async () => {
  const home = join(root, 'home-2')
  const local = join(root, 'local-2')
  const old = join(local, 'Old', 'edge-profile')
  mkdirSync(join(old, 'Default'), { recursive: true })
  mkdirSync(join(home, '.new'), { recursive: true })
  writeFileSync(join(old, 'Local State'), '{}')
  const names = Array.from({ length: 1_500 }, (_, index) => `file-${index}`).sort()
  for (const name of names) writeFileSync(join(old, 'Default', name), name)
  // One that a start stopped halfway left, and one of a program that still runs.
  mkdirSync(join(home, '.new', 'taking-over-999999999'))
  mkdirSync(join(home, '.new', `taking-over-${process.pid}`))
  const config = join(root, 'friends-2.json')
  writeFileSync(config, JSON.stringify({ appPort: 4001, mcpPort: 4002, homeFolder: '.new', oldLocalFolder: 'Old' }))
  const code = `const { takeOverOldData } = await import(${JSON.stringify(new URL('../lib/take-over.mjs', import.meta.url).href)})
    await takeOverOldData()`
  const settings = { ...process.env, EMBOSS_CONFIG: config, USERPROFILE: home, LOCALAPPDATA: local }
  delete settings.EMBOSS_DATA
  const ends = await Promise.all(Array.from({ length: 5 }, () => new Promise((done) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: settings, windowsHide: true })
    let said = ''
    child.stderr.on('data', (text) => (said += text))
    child.once('exit', (status) => done(`${status}${said}`))
  })))
  assert.deepEqual(ends, ['0', '0', '0', '0', '0'])
  assert.deepEqual(readdirSync(join(home, '.new', 'edge-profile', 'Default')).sort(), names)
  assert.deepEqual(readdirSync(join(home, '.new')).sort(), ['edge-profile', `taking-over-${process.pid}`])
})

test('the old settings arrive although a virus scanner still reads the copy', { skip: process.platform !== 'win32' }, async () => {
  const home = join(root, 'home-3', '.new')
  const local = join(root, 'local-3')
  const old = join(local, 'Old', 'edge-profile')
  mkdirSync(join(old, 'Default'), { recursive: true })
  mkdirSync(home, { recursive: true })
  writeFileSync(join(old, 'Local State'), '{}')
  for (let index = 0; index < 300; index++) writeFileSync(join(old, 'Default', `file-${index}`), 'one')
  const config = join(root, 'friends-3.json')
  writeFileSync(config, JSON.stringify({ appPort: 4001, mcpPort: 4002, homeFolder: '.new', oldLocalFolder: 'Old' }))
  const code = `const { takeOverOldData } = await import(${JSON.stringify(new URL('../lib/take-over.mjs', import.meta.url).href)})
    await takeOverOldData()`
  const settings = { ...process.env, EMBOSS_CONFIG: config, USERPROFILE: join(root, 'home-3'), LOCALAPPDATA: local }
  delete settings.EMBOSS_DATA
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: settings, windowsHide: true })
  let said = ''
  child.stderr.on('data', (text) => (said += text))
  const ended = new Promise((done) => child.once('exit', done))
  let reading = null
  while (reading === null && child.exitCode === null) {
    const copy = readdirSync(home).find((name) => name.startsWith('taking-over-'))
    try {
      if (copy) reading = openSync(join(home, copy, 'Default', 'file-0'), 'r')
    } catch {
      // Not copied yet.
    }
    await sleep(1)
  }
  assert.notEqual(reading, null, `the copy was never seen: ${said}`)
  await sleep(1_000)
  assert.ok(!existsSync(join(home, 'edge-profile')), 'Windows moves no folder with a file being read')
  closeSync(reading)
  assert.equal(await ended, 0, said)
  assert.equal(readdirSync(join(home, 'edge-profile', 'Default')).length, 300)
})
