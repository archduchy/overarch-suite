// A new Claude session hears its hello and its list of tools without a server, the very same ones, and
// the server is asked again whenever they may have changed. Against a made-up build.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { removeFolder } from './remove-folder.mjs'
import { standInBrowser } from './stand-in.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
const run = join(data, 'run')
const kept = join(run, 'first-answers')
const settingsFile = join(run, 'mcp-settings.json')
const env = { ...process.env, ...standInBrowser(root), EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data }
const PROTOCOL = '2025-06-18'

const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
const node = (script, option) =>
  spawnSync(process.execPath, [join(APP, script), option], { env, encoding: 'utf8', windowsHide: true })
const isRunning = () => !node(join('lib', 'open.mjs'), '--status').stdout.includes('Not running')
const stop = () => assert.equal(node(join('lib', 'open.mjs'), '--stop').status, 0)
const keptFile = (name = `one_0.19.0_${PROTOCOL}.json`) => join(kept, name)

const connectors = new Set()
/** A connector as Claude Code runs it, past its hello. */
async function connect(protocolVersion = PROTOCOL) {
  const child = spawn(process.execPath, [join(APP, 'mcp.mjs')], { env, windowsHide: true })
  connectors.add(child)
  const lines = []
  let said = ''
  createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)))
  child.stderr.on('data', (text) => (said += text))
  const ended = new Promise((done) => child.once('exit', done))
  void ended.then(() => connectors.delete(child))
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  let ids = 0
  const client = {
    lines,
    said: () => said,
    async ask(method, params = {}) {
      const id = ++ids
      send({ id, method, params })
      for (let i = 0; i < 600; i++) {
        const answer = lines.find((line) => line.id === id)
        if (answer) return answer
        await sleep(50)
      }
      throw new Error(`No answer to ${method}: ${said}`)
    },
    changes: () => lines.filter((line) => line.method === 'notifications/tools/list_changed').length,
    async end() {
      child.stdin.end()
      assert.equal(await ended, 0)
    }
  }
  client.hello = (await client.ask('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result
  send({ method: 'notifications/initialized' })
  return client
}

/** What one session hears at first, and whether a server runs after it. */
async function first(protocolVersion) {
  const client = await connect(protocolVersion)
  const list = (await client.ask('tools/list')).result
  await client.end()
  return { hello: client.hello, list, server: isRunning(), said: client.said() }
}
const names = ({ list }) => list.tools.map(({ name }) => name)

function makeBuild(id, code = FAKE_CONNECTOR) {
  const build = join(data, 'builds', id)
  mkdirSync(join(build, 'web'), { recursive: true })
  mkdirSync(join(build, 'mcp'), { recursive: true })
  writeFileSync(join(build, 'web', 'index.html'), '')
  writeFileSync(join(build, 'mcp', 'server.mjs'), code)
}
const use = (id) => writeFileSync(join(data, 'builds', 'current.json'), JSON.stringify({ id }))

before(async () => {
  makeBuild('one')
  use('one')
  writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ repo: '.', appPort: await freePort(), mcpPort: await freePort(), designs: 'designs' }))
})
/** Each test starts with the answers of now kept, and without a server. */
beforeEach(async () => {
  stop()
  removeFolder(kept)
  await first()
  stop()
  assert.ok(existsSync(keptFile()))
})
after(() => {
  for (const child of connectors) child.kill()
  stop()
  removeFolder(root)
})

test('the kept answers are the ones the server gives, and no server starts for them', async () => {
  rmSync(keptFile())
  const live = await first()
  assert.equal(live.server, true, 'nothing was kept, so the server answered')
  assert.deepEqual(names(live), ['one', 'two', 'show_window'])
  stop()
  const log = readFileSync(join(data, 'logs', 'server.log'), 'utf8')
  const started = statSync(join(run, 'serving.json')).mtimeMs
  const now = await connect()
  const list = (await now.ask('tools/list')).result
  assert.deepEqual((await now.ask('ping')).result, {})
  assert.equal(JSON.stringify([now.hello, list]), JSON.stringify([live.hello, live.list]))
  assert.deepEqual((await now.ask('tools/list')).result, live.list, 'the same when asked twice')
  await now.end()
  assert.equal(isRunning(), false)
  assert.equal(statSync(join(run, 'serving.json')).mtimeMs, started)
  assert.equal(readFileSync(join(data, 'logs', 'server.log'), 'utf8'), log)
  assert.equal(now.said(), '')
})

test('the first call starts the server, and the client hears of no change when there is none', async () => {
  const client = await connect()
  await client.ask('tools/list')
  assert.equal(isRunning(), false)
  const { result } = await client.ask('tools/call', { name: 'get_codegen_prompt' })
  assert.equal(result.content[0].text, 'get_codegen_prompt')
  assert.equal(result.resumed, 'none', 'it is a session of its own')
  assert.equal(isRunning(), true)
  assert.equal(client.changes(), 0)
  // From here on as before: the server answers, and a new one says that its tools may be others.
  stop()
  await client.ask('tools/list')
  assert.equal(client.changes(), 1)
  await client.end()
})

test('--check asks the server itself', () => {
  assert.equal(node('mcp.mjs', '--check').stdout.trim(), 'Emboss answers, with 3 tools.')
  assert.equal(isRunning(), true)
})

/** Runs `change`, after which the server has to be asked once, and never again. */
async function isAskedAgain(change, { file = keptFile(), protocol = PROTOCOL } = {}) {
  await change()
  const live = await first(protocol)
  assert.equal(live.server, true, 'the server was asked')
  stop()
  assert.ok(existsSync(file), 'its answers are kept')
  const next = await first(protocol)
  assert.equal(next.server, false, 'the next session needs none')
  assert.deepEqual([next.hello, next.list], [live.hello, live.list])
  return live
}

test('a missing file: the server answers and it is written', () => isAskedAgain(() => rmSync(keptFile())))

test('a damaged file: the server answers and it is written anew', async () => {
  const whole = readFileSync(keptFile(), 'utf8')
  for (const damaged of ['', '{', whole.slice(0, whole.length / 2), 'null', '[]', '{}', whole.replace('two', 'tow')]) {
    const live = await isAskedAgain(() => writeFileSync(keptFile(), damaged))
    assert.deepEqual(names(live), ['one', 'two', 'show_window'], damaged)
    assert.equal(readFileSync(keptFile(), 'utf8'), whole)
    stop()
  }
})

test('tools switched off or on again are listed as the server would', async () => {
  try {
    const off = await isAskedAgain(() => writeFileSync(settingsFile, JSON.stringify({ disabledTools: ['two'], scope: 'document' })))
    assert.deepEqual(names(off), ['one', 'show_window'])
    await isAskedAgain(() => writeFileSync(settingsFile, JSON.stringify({ disabledTools: [], scope: 'selection' })))
    const damaged = await isAskedAgain(() => writeFileSync(settingsFile, '{ half'))
    assert.deepEqual(names(damaged), ['one', 'two', 'show_window'], 'the server goes on with all of them')
  } finally {
    rmSync(settingsFile, { force: true })
  }
  assert.deepEqual(names(await isAskedAgain(() => {})), ['one', 'two', 'show_window'])
})

test('a change in config.json, or in the files of the build or the server: it is asked again', async () => {
  const settings = readFileSync(env.EMBOSS_CONFIG, 'utf8')
  const built = join(data, 'builds', 'one', 'mcp', 'server.mjs')
  try {
    await isAskedAgain(() => writeFileSync(env.EMBOSS_CONFIG, JSON.stringify({ ...JSON.parse(settings), folders: ['art'], projectFolder: false })))
    const other = await isAskedAgain(() => writeFileSync(built, FAKE_CONNECTOR.replace("'two'", "'three'")))
    assert.deepEqual(names(other), ['one', 'three', 'show_window'])
  } finally {
    writeFileSync(env.EMBOSS_CONFIG, settings)
    writeFileSync(built, FAKE_CONNECTOR)
  }
})

test('without its folder for designs the server is asked, since it may offer no files then', async () => {
  rmSync(join(root, 'designs'), { recursive: true })
  await isAskedAgain(() => {})
})

test('another build, version or protocol has a file of its own, and those of builds gone by are removed', async () => {
  const record = join(data, 'builds', 'two', 'build.json')
  makeBuild('two', FAKE_CONNECTOR.replace("'two'", "'four'"))
  try {
    writeFileSync(record, JSON.stringify({ id: 'two', version: '2.0.0' }))
    const newer = await isAskedAgain(() => use('two'), { file: keptFile(`two_2.0.0_${PROTOCOL}.json`) })
    assert.deepEqual(names(newer), ['one', 'four', 'show_window'])
    const older = '2024-11-05'
    const live = await isAskedAgain(() => {}, { file: keptFile(`two_2.0.0_${older}.json`), protocol: older })
    assert.equal(live.hello.protocolVersion, older)
    assert.deepEqual(readdirSync(kept).sort(), [`two_2.0.0_${older}.json`, `two_2.0.0_${PROTOCOL}.json`])
    await isAskedAgain(() => writeFileSync(record, JSON.stringify({ id: 'two', version: '2.0.1' })), { file: keptFile(`two_2.0.1_${PROTOCOL}.json`) })
    assert.deepEqual(readdirSync(kept), [`two_2.0.1_${PROTOCOL}.json`])
  } finally {
    use('one')
  }
  await isAskedAgain(() => {})
})

test('a protocol that is no date never becomes a file name', async () => {
  assert.equal((await first('../../../x')).server, true)
  assert.deepEqual(readdirSync(kept), [`one_0.19.0_${PROTOCOL}.json`])
})

test('while the server of the build before still runs, it answers, and nothing of it is kept for the new one', async () => {
  makeBuild('new', FAKE_CONNECTOR.replace("'two'", "'five'"))
  const client = await connect()
  await client.ask('tools/call', { name: 'get_codegen_prompt' })
  try {
    use('new')
    assert.deepEqual(names(await first()), ['one', 'two', 'show_window'])
    assert.ok(!existsSync(keptFile(`new_0.19.0_${PROTOCOL}.json`)))
    // The other way round: the kept ones of the build in use wait for its own server.
    use('one')
    stop()
    use('new')
    const live = await first()
    assert.deepEqual(names(live), ['one', 'five', 'show_window'])
  } finally {
    await client.end()
    use('one')
  }
  assert.deepEqual(names(await first()), ['one', 'five', 'show_window'], 'the one that runs')
})

test('tools switched off after the list was read: the client hears of it at its first call', async () => {
  const client = await connect()
  assert.equal((await client.ask('tools/list')).result.tools.length, 3)
  try {
    writeFileSync(settingsFile, JSON.stringify({ disabledTools: ['two'], scope: 'document' }))
    await client.ask('tools/call', { name: 'get_codegen_prompt' })
    assert.equal(client.changes(), 1)
    assert.deepEqual(names({ list: (await client.ask('tools/list')).result }), ['one', 'show_window'])
    await client.end()
    stop()
    const next = await first()
    assert.deepEqual([next.server, names(next)], [false, ['one', 'show_window']], 'and the file has it already')
  } finally {
    rmSync(settingsFile, { force: true })
  }
})

/** Has the kept list name a tool the server has not. */
function keepWrongList() {
  const record = JSON.parse(readFileSync(keptFile(), 'utf8'))
  const answers = record.answers.replace('two', 'old')
  writeFileSync(keptFile(), JSON.stringify({ ...record, answers, sum: createHash('sha256').update(answers).digest('hex') }))
}

test('a kept list that is wrong all the same is noticed and put right at the first call', async () => {
  keepWrongList()
  const client = await connect()
  assert.deepEqual(names({ list: (await client.ask('tools/list')).result }), ['one', 'old', 'show_window'])
  await client.ask('tools/call', { name: 'get_codegen_prompt' })
  assert.equal(client.changes(), 1)
  await client.end()
  stop()
  assert.deepEqual(names(await first()), ['one', 'two', 'show_window'])
})

test('a list that could not be compared with the kept one is announced', async () => {
  // The connector's own questions have such an id, and this server breaks off at that for the list.
  const breaksOff = FAKE_CONNECTOR.replace(
    'const headers =',
    "if (method === 'tools/list' && String(id).startsWith('emboss-')) return request.socket.destroy()\n      const headers ="
  )
  assert.notEqual(breaksOff, FAKE_CONNECTOR)
  await isAskedAgain(() => makeBuild('one', breaksOff))
  keepWrongList()
  const client = await connect()
  try {
    assert.deepEqual(names({ list: (await client.ask('tools/list')).result }), ['one', 'old', 'show_window'])
    assert.ok((await client.ask('tools/call', { name: 'get_codegen_prompt' })).error)
    assert.equal(client.changes(), 1)
    assert.deepEqual(names({ list: (await client.ask('tools/list')).result }), ['one', 'two', 'show_window'])
  } finally {
    await client.end()
    stop()
    makeBuild('one')
  }
})

test('what a server says with settings other than those on the disk is not kept', async () => {
  const client = await connect()
  await client.ask('tools/call', { name: 'get_codegen_prompt' })
  try {
    // As in the moment between the page writing them and the server starting anew with them.
    writeFileSync(settingsFile, JSON.stringify({ disabledTools: ['two'], scope: 'document' }))
    const before = readFileSync(keptFile(), 'utf8')
    assert.deepEqual(names(await first()), ['one', 'two', 'show_window'])
    assert.equal(readFileSync(keptFile(), 'utf8'), before)
    rmSync(settingsFile)
    const later = new Date(Date.now() + 5_000)
    utimesSync(env.EMBOSS_CONFIG, later, later)
    rmSync(keptFile())
    await first()
    assert.ok(!existsSync(keptFile()), 'nor of one that started before config.json changed')
  } finally {
    rmSync(settingsFile, { force: true })
    utimesSync(env.EMBOSS_CONFIG, new Date(), new Date())
    await client.end()
  }
})

test('many sessions at the same moment hear the same and leave one whole file', async () => {
  const whole = readFileSync(keptFile(), 'utf8')
  for (const start of [() => rmSync(keptFile()), () => writeFileSync(keptFile(), '{')]) {
    stop()
    start()
    const heard = await Promise.all(Array.from({ length: 8 }, () => first()))
    assert.equal(new Set(heard.map(({ hello, list }) => JSON.stringify([hello, list]))).size, 1)
    assert.deepEqual(names(heard[0]), ['one', 'two', 'show_window'])
    assert.deepEqual(readdirSync(kept), [`one_0.19.0_${PROTOCOL}.json`])
    assert.equal(readFileSync(keptFile(), 'utf8'), whole)
  }
})
