// The goodbye of Emboss's window (`launcher/window/goodbye.cjs`): the page's databases have written all
// of it before the page is closed, and closing never waits for a page that does not answer.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const { GOODBYE, sayGoodbye } = createRequire(import.meta.url)('../launcher/window/goodbye.cjs')

/** As long as the window gives it. */
const LIMIT = 2500
const WRITE_MS = 40
const READ_MS = 10

/** What the window sees of a page: its frame runs a script, and an event tells that its process ended. */
const pageThat = (executeJavaScript) => Object.assign(new EventEmitter(), { mainFrame: { executeJavaScript } })

/** How long it waited for a page that did not say goodbye. */
async function timeOf(page, limit) {
  const begun = performance.now()
  assert.equal(await sayGoodbye(page, limit), false)
  assert.equal(page.listenerCount('render-process-gone'), 0, 'it still listens to the page')
  return performance.now() - begun
}

/** A database whose transactions run one after another, each write taking its time, as IndexedDB's do. */
function database(name, stores, log) {
  let line = Promise.resolve()
  const transaction = (_stores, mode) => {
    const asked = []
    const self = { objectStore: () => ({ get: (key) => ask('get', key), put: (value) => ask('put', value) }) }
    const ask = (what, value) => {
      const request = {}
      asked.push({ what, value, request })
      return request
    }
    line = line.then(async () => {
      for (let next = asked.shift(); next; next = asked.shift()) {
        await sleep(next.what === 'put' ? WRITE_MS : READ_MS)
        if (next.what === 'put') log.push(`${name}: ${next.value}`)
        next.request.onsuccess?.()
      }
      if (mode === 'readwrite') self.oncomplete?.()
    })
    return self
  }
  return { objectStoreNames: stores, transaction, close: () => log.push(`${name} let go`) }
}

/** The page's side: its databases, and what it does when it is told goodbye. */
function pageWith(databases, onGoodbye, { missing = [] } = {}) {
  const indexedDB = {
    databases: async () => [...Object.keys(databases), ...missing].map((name) => ({ name, version: 1 })),
    open(name) {
      const request = { result: databases[name], error: new Error(`${name} cannot be opened`) }
      setImmediate(() => (databases[name] ? request.onsuccess() : request.onerror()))
      return request
    }
  }
  class PageTransitionEvent {
    constructor(type, { persisted }) {
      Object.assign(this, { type, persisted })
    }
  }
  const globals = { indexedDB, MessageChannel, PageTransitionEvent, dispatchEvent: onGoodbye }
  return pageThat((script) => runInNewContext(script, globals))
}

test('the page is closed only when everything it wrote is stored', async () => {
  const log = []
  const copies = database('copies', ['documents'], log)
  const chats = database('chats', ['replies', 'index'], log)
  const page = pageWith({ copies, chats }, () => {
    copies.transaction(['documents'], 'readwrite').objectStore().put('the document')
    chats.transaction(['replies'], 'readwrite').objectStore().put('the reply')
  })
  assert.equal(await sayGoodbye(page, LIMIT), true)
  assert.ok(log.includes('copies: the document') && log.includes('chats: the reply'), log.join(', '))
})

test('it also waits for what the page writes after it has read something', async () => {
  const log = []
  const chats = database('chats', ['replies'], log)
  const page = pageWith({ chats }, () => {
    const store = chats.transaction(['replies'], 'readwrite').objectStore()
    store.get('index').onsuccess = () => {
      const next = chats.transaction(['replies'], 'readwrite').objectStore()
      next.put('the reply')
    }
  })
  assert.equal(await sayGoodbye(page, LIMIT), true)
  assert.ok(log.includes('chats: the reply'), log.join(', '))
})

test('the page hears one goodbye, as one that does not come back', async () => {
  const heard = []
  const page = pageWith({}, ({ type, persisted }) => heard.push({ type, persisted }))
  assert.equal(await sayGoodbye(page, LIMIT), true)
  assert.deepEqual(heard, [{ type: 'pagehide', persisted: false }])
})

test('a database that cannot be opened or has nothing in it holds up neither the others nor the end', async () => {
  const log = []
  const copies = database('copies', ['documents'], log)
  const write = () => copies.transaction(['documents'], 'readwrite').objectStore().put('the document')
  const page = pageWith({ empty: database('empty', [], log), copies }, write, { missing: ['broken'] })
  assert.equal(await sayGoodbye(page, LIMIT), true)
  assert.ok(log.includes('copies: the document'), log.join(', '))
})

test('a page that does not answer is waited for as long as the limit, and no longer', async () => {
  const took = await timeOf(pageThat(() => new Promise(() => {})), 200)
  assert.ok(took >= 190 && took < 1500, `${took} ms`)
})

test('a page that crashes in it, or cannot run it, is not waited for', async () => {
  const crashing = pageThat(() => new Promise(() => {}))
  setTimeout(() => crashing.emit('render-process-gone'), 20)
  assert.ok(await timeOf(crashing, LIMIT) < LIMIT / 2)
  assert.ok(await timeOf(pageThat(async () => { throw new Error('no') }), LIMIT) < LIMIT / 2)
  const gone = Object.defineProperty(new EventEmitter(), 'mainFrame', { get() { throw new Error('gone') } })
  assert.ok(await timeOf(gone, LIMIT) < LIMIT / 2)
})

test('what runs in the page is one expression whose end can be waited for', () => {
  const page = pageWith({}, () => {})
  assert.equal(typeof page.mainFrame.executeJavaScript(GOODBYE).then, 'function')
})
