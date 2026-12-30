// Which editor runs, and how one gives way to the other, with made-up pages:  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
writeFileSync(join(root, 'config.json'), '{"appPort":4001,"mcpPort":4002}')
process.env.EMBOSS_CONFIG = join(root, 'config.json')
process.env.EMBOSS_DATA = join(root, 'data')
const { ensureDataDir, paths } = await import('../lib/config.mjs')
const { createEditor } = await import('../lib/editor.mjs')
ensureDataDir()
beforeEach(() => rmSync(paths.openDocuments, { force: true }))
after(() => rmSync(root, { recursive: true, force: true }))

const saved = () => existsSync(paths.openDocuments) && JSON.parse(readFileSync(paths.openDocuments, 'utf8'))

/** An editor whose program is made up: `open` pages answer as the real one does unless told not to. */
function setup({ settles = true, leaves = true, held = false, keepsCopies, needsWindow, lingers, stuck = 0, getReady } = {}) {
  const said = { started: 0, closed: 0, arrived: [], leave: [], log: [] }
  let calls = 0
  let live = null
  const page = (isHidden) => {
    const stream = new EventEmitter()
    stream.write = (news) => {
      said.leave.push(news)
      if (leaves && news.startsWith('event: leave')) setTimeout(() => editor.left({ documents: [`of ${said.started}`] }), 5)
    }
    if (lingers) {
      editor.admit('one')
      editor.claim('one', 'one', true)
    }
    editor.hold(stream, isHidden, lingers && 'one')
    said.arrived.push(editor.arrive(isHidden))
    if (settles) editor.settled(isHidden, `session ${said.started}`, keepsCopies)
    return stream
  }
  const editor = createEditor({
    ticketUrl: () => 'x',
    getReady,
    needsWindow,
    leaveMs: leaves ? undefined : 50,
    quietMs: stuck > 0 ? 100 : undefined,
    running: () => calls,
    log: (text) => said.log.push(text),
    start: async (makeUrl, stillNeeded) => {
      if (held) {
        while (stillNeeded()) await sleep(5)
        return null
      }
      said.started++
      let end
      const ended = new Promise((done) => (end = done))
      const stop = () => (lingers || live?.stream?.emit('close'), end())
      live = { stop }
      await sleep(5)
      const mine = live
      if (said.started > stuck) setTimeout(() => (mine.stream = page(true)), 5)
      return { pid: 1, ended, close: async () => (said.closed++, stop()), hurry: () => undefined }
    }
  })
  return { editor, said, page, crash: () => live.stop(), work: (count) => (calls = count) }
}

test('one is started for all who ask at once, and stays for the next', async () => {
  const { editor, said } = setup()
  await Promise.all([editor.ensure(), editor.ensure(), editor.ensure()])
  await editor.ensure()
  assert.deepEqual([said.started, editor.isHidden(), editor.shown(), editor.moving()], [1, true, 0, null])
})

test('one that says nothing is started once more, and the call waits for that', async () => {
  const { editor, said } = setup({ stuck: 1 })
  await Promise.all([editor.ensure(), editor.ensure(), sleep(300)])
  assert.deepEqual([said.started, said.closed, editor.isHidden(), editor.moving()], [2, 1, true, null])
  assert.match(said.log.join(), /went quiet \(last heard: nothing\)/)
})

test('a window asked for while one says nothing is not kept waiting by it', async () => {
  const { editor, said, page } = setup({ stuck: 9 })
  const call = editor.ensure()
  await sleep(60)
  await editor.toWindow()
  page(false)
  await Promise.all([call, sleep(200)])
  assert.deepEqual([said.started, said.closed, editor.shown(), editor.isHidden()], [1, 1, 1, false])
})

test('the window waits while the data goes along to another browser, however often it is asked for', async () => {
  let moved
  const { editor, page } = setup({ getReady: () => new Promise((done) => (moved = done)) })
  const done = []
  const first = editor.toWindow().then(() => done.push('first'))
  const second = editor.toWindow().then(() => done.push('second'))
  await sleep(50)
  assert.deepEqual([done, editor.moving(), editor.claim('any', undefined, false)], [[], 'window', false])
  moved()
  await Promise.all([first, second])
  assert.equal(editor.moving(), 'window', 'until its page is ready')
  page(false)
  assert.equal(editor.moving(), null)
})

test('data that cannot go along is said to the person, and holds nobody up', async () => {
  const { editor } = setup({ getReady: async () => { throw new Error('gone') } })
  await assert.rejects(editor.toWindow(), /gone/)
  assert.equal(editor.moving(), null)
})

test('with the window open none is started', async () => {
  const { editor, said, page } = setup()
  const window = page(false)
  await editor.ensure()
  assert.deepEqual([said.started, editor.shown()], [0, 1])
  window.emit('close')
  await editor.ensure()
  assert.equal(said.started, 1, 'and once it is closed, one is')
})

test('the line of an editor that ended keeps the next one out no longer', async () => {
  const { editor, crash } = setup({ lingers: true })
  await editor.ensure()
  editor.admit('next')
  assert.equal(editor.claim('two', 'next', true), false, 'it runs')
  crash()
  await sleep(5)
  editor.admit('next')
  assert.equal(editor.claim('two', 'next', true), true)
})

test('a build that knows only windows starts none, and its window is ready without saying so', async () => {
  const { editor, said, page } = setup({ settles: false, needsWindow: true })
  await assert.rejects(editor.ensure(), { name: 'Error', message: /in its window only/ })
  page(false)
  await editor.ensure()
  assert.equal(said.started, 0)
})

test('the window gets what was open, after the running calls, and calls wait until it has it', async () => {
  const { editor, said, page, work } = setup()
  await editor.ensure()
  work(1)
  const cleared = editor.toWindow()
  await sleep(120)
  assert.deepEqual([said.leave.length, said.closed, editor.moving()], [0, 0, 'window'], 'the call may finish')
  work(0)
  await cleared
  assert.deepEqual([said.closed, editor.isHidden()], [1, false], 'the profile is free')
  let went = false
  const waiting = editor.steady().then(() => (went = true))
  await sleep(20)
  assert.equal(went, false)
  assert.deepEqual(saved(), { list: { documents: ['of 1'] } })
  page(false)
  await waiting
  assert.deepEqual([said.arrived.at(-1).list, editor.brought()], [{ documents: ['of 1'] }, 1])
  assert.deepEqual(saved(), { session: 'session 1', window: true }, 'opened once')
  await editor.ensure()
  assert.equal(said.started, 1)
})

test('a page that does not say what it has open goes, since its recovery copies stay', async () => {
  const { editor, said } = setup({ leaves: false, keepsCopies: true })
  await editor.ensure()
  await editor.toWindow()
  assert.deepEqual([said.closed, editor.isHidden(), saved()], [1, false, { session: 'session 1' }])
})

test('without recovery copies such a page stays, and works on, until it says it', async () => {
  const { editor, said } = setup({ leaves: false, keepsCopies: false })
  await editor.ensure()
  await assert.rejects(editor.toWindow(), /unsaved work/)
  assert.deepEqual([said.closed, editor.isHidden(), editor.moving()], [0, true, null])
  await editor.ensure()
  assert.equal(await editor.end(), false)
  assert.deepEqual([said.started, said.closed, editor.isHidden()], [1, 0, true])
  assert.equal(editor.left({ documents: [] }), false, 'too late, which the page hears')
  editor.keepsCopies(true)
  assert.equal(await editor.end(), true)
  assert.equal(said.closed, 1)
})

test('a page that does not say what it has open leaves its session, for its recovery copies', async () => {
  const { editor, crash, said } = setup()
  await editor.ensure()
  crash()
  await sleep(10)
  assert.deepEqual([editor.isHidden(), saved()], [false, { session: 'session 1' }])
  await editor.ensure()
  assert.equal(said.arrived.at(-1).session, 'session 1')
})

test('after a window that crashed Claude goes on with its session, and a person is asked there', async () => {
  const { editor, page, said } = setup()
  page(false).emit('close')
  await editor.ensure()
  assert.deepEqual([said.arrived.at(-1).session, said.arrived.at(-1).window], ['session 0', true])
  page(false)
  const open = { documents: [], sessions: [] }
  writeFileSync(paths.openDocuments, JSON.stringify({ session: 'one', window: true, open }))
  page(false)
  const home = { session: 'one', window: true, closed: undefined, home: true, open }
  assert.deepEqual([said.arrived.at(-1), editor.brought()], [home, 0], 'left on Home')
})

test('a window that finds its server again is worked in, though none could start beside it', async () => {
  const { editor, page, said } = setup({ held: true })
  const waiting = editor.ensure()
  await sleep(20)
  page(false)
  await waiting
  assert.deepEqual([said.started, editor.isHidden(), editor.moving()], [0, false, null])
})

test('it ends when nobody needs it, and what was open waits for the next start', async () => {
  const { editor, said } = setup()
  await editor.ensure()
  await editor.end()
  assert.match(said.leave[0], /"idle":true/)
  assert.deepEqual([editor.isHidden(), saved().list], [false, { documents: ['of 1'] }])
  await editor.ensure()
  assert.deepEqual(said.arrived.at(-1).list, { documents: ['of 1'] })
})

test('a window asked for while one starts takes over at once', async () => {
  const { editor, said, page } = setup({ settles: false })
  writeFileSync(paths.openDocuments, '{"list":{"documents":["earlier"]}}')
  const waiting = editor.ensure()
  await sleep(2)
  await editor.toWindow()
  assert.deepEqual([said.closed, said.leave.length], [1, 0], 'it had nothing of its own yet')
  page(false)
  assert.deepEqual(said.arrived.at(-1).list, { documents: ['earlier'] })
  editor.settled(false)
  await waiting
  assert.equal(said.started, 1)
})

test('documents that never open are given up, not tried for ever', async () => {
  const { editor, said } = setup()
  writeFileSync(paths.openDocuments, '{"list":{"documents":["bad"]}}')
  for (let i = 0; i < 3; i++) assert.ok(editor.arrive().list, `try ${i}`)
  assert.deepEqual(editor.arrive(), {})
  assert.equal(saved(), false)
  assert.match(said.log.join(), /recovered ones/)
})

test('one page is the editor: another gets in only once that one is gone', async () => {
  const { editor } = setup()
  assert.equal(editor.claims(), false)
  editor.admit('key')
  assert.equal(editor.claim('restored', 'old key', true), false, 'the browser opened it by itself')
  assert.equal(editor.claim('window', 'key', false), true)
  assert.equal(editor.claims(), true)
  assert.equal(editor.claim('second', 'key', false), false, 'not in while the first connects')
  const stream = new EventEmitter()
  editor.hold(stream, false, 'window')
  assert.deepEqual([editor.keeps('window'), editor.keeps('second')], [true, false])
  assert.equal(editor.claim('second', 'key', false), false)
  stream.emit('close')
  assert.equal(editor.keeps('window'), true, 'its line may break off')
  assert.equal(editor.claim('again', 'key', false), true, 'it was reloaded')
  assert.equal(editor.keeps('window'), false)
})

test("the line of a window that ended does not keep Emboss's own next window out", async () => {
  const { editor } = setup()
  editor.admit('first', true)
  assert.equal(editor.claim('window', 'first', false), true)
  const stream = new EventEmitter()
  editor.hold(stream, false, 'window', true)
  editor.admit('browser')
  assert.equal(editor.claim('beside', 'browser', false), false, 'a browser can have two')
  editor.admit('next', true)
  assert.deepEqual([editor.shown(), editor.hasLine(stream), editor.moving()], [0, false, 'window'])
  assert.equal(editor.claim('restored', 'first', true), false)
  assert.equal(editor.claim('next', 'next', false), true)
  const line = new EventEmitter()
  editor.hold(line, false, 'next', true)
  editor.settled(false, 'session')
  stream.emit('close')
  assert.deepEqual([editor.shown(), editor.moving(), editor.keeps('next'), editor.keeps('window')], [1, null, true, false])
})

test("a page in a browser is not put aside for Emboss's own window", async () => {
  const { editor } = setup()
  editor.admit('browser')
  assert.equal(editor.claim('beside', 'browser', false), true)
  const line = new EventEmitter()
  editor.hold(line, false, 'beside')
  editor.admit('window', true)
  assert.deepEqual([editor.shown(), editor.hasLine(line)], [1, true])
  assert.equal(editor.claim('own', 'window', false), false)
  assert.equal(editor.keeps('beside'), true)
})

test('a window that could not open is made ready again, and calls wait for the one that opens', async () => {
  let made = 0
  const { editor, page, said } = setup({ getReady: async () => { made++; await sleep(20) } })
  await editor.toWindow()
  const waiting = editor.ensure()
  await editor.toWindow()
  assert.equal(made, 1, 'one that only asks as well waits for the first')
  const again = editor.toWindow({ again: true })
  // Another start at the same moment waits for that one.
  await Promise.all([again, editor.toWindow()])
  assert.deepEqual([made, said.started, editor.moving()], [2, 0, 'window'])
  page(false)
  await waiting
  assert.deepEqual([said.started, editor.shown(), editor.moving()], [0, 1, null])
  await editor.toWindow({ again: true })
  assert.equal(made, 2, 'one that is there after all stays')
})

test('while a page of ours is on its way no other window gets in, and one that went is not waited for', async () => {
  const { editor } = setup()
  await editor.toWindow()
  assert.equal(editor.claim('restored', undefined, false), false)
  editor.admit('first')
  assert.equal(editor.claim('window', 'first', false), true)
  editor.admit('second')
  assert.equal(editor.claim('another', 'second', false), true)
})

test('a window goes on with a server that started after its own ended, a hidden page does not', async () => {
  const { editor } = setup()
  assert.equal(editor.keeps('hidden', true), false)
  assert.equal(editor.keeps('window', false), true)
  assert.equal(editor.keeps('second', false), false)
  await editor.toWindow()
  const other = setup().editor
  const waiting = other.toWindow().then(() => other.steady())
  await sleep(5)
  assert.equal(other.keeps('window', false), true)
  await waiting
})

test('what the person closed stays on Home, also when Claude goes on without a window', async () => {
  const { editor, page, said } = setup()
  page(false).emit('close')
  editor.closed('another')
  assert.equal(saved().closed, undefined)
  editor.closed('session 0')
  await editor.ensure()
  const { session, closed, home } = said.arrived.at(-1)
  assert.deepEqual([session, closed, home], ['session 0', true, true])
})

test('nobody can hand over a list that was not asked for', () => {
  const { editor } = setup()
  assert.equal(editor.left({ documents: [] }), false)
  assert.equal(saved(), false)
})

test('the page after a crash hears what was open, from the page that was last', () => {
  const { editor } = setup()
  const open = { documents: [{ id: 'tab-1' }], sessions: [['agent', {}]] }
  editor.settled(true, 'one', true, { documents: [], sessions: [] })
  editor.has('one', open)
  editor.has('earlier', { documents: [], sessions: [] })
  editor.has(undefined, null)
  assert.deepEqual(saved(), { session: 'one', open })
  assert.deepEqual(editor.arrive(true).open, open)
  writeFileSync(paths.openDocuments, '{"list":{"documents":["moved"]}}')
  editor.has('one', open)
  assert.deepEqual(saved(), { list: { documents: ['moved'] } }, 'a list handed over stays')
})
