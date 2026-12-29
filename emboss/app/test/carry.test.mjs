// The data goes along when the default browser changes: real browsers without a window, one after the
// other, with made-up data. Needs at least two on this PC.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FAKE_CONNECTOR } from './fake-mcp.mjs'
import { describe, freePort, installed, onPC } from './real-browsers.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const { chrome, brave, firefox, window } = installed
const chromiums = [chrome, brave].filter(Boolean)
const root = mkdtempSync(join(tmpdir(), 'emboss-carry-'))
let reports
const heard = []

/** Fills an empty browser with one of everything the editor keeps, then says what it finds there. */
const PAGE = (report) => `<!doctype html><title>Emboss</title><script type="module">
const wait = (request) => new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error) })
const open = (name, stores) => new Promise((done, fail) => {
  const request = indexedDB.open(name, 3)
  request.onupgradeneeded = () => {
    for (const [store, options, index] of stores) {
      const made = request.result.createObjectStore(store, options)
      if (index) made.createIndex('by', index, { unique: false })
    }
  }
  request.onsuccess = () => done(request.result)
  request.onerror = () => fail(request.error)
})
const put = (db, store, value, key) => wait(db.transaction(store, 'readwrite').objectStore(store).put(value, key))
const get = (db, store, key) => wait(db.transaction(store).objectStore(store).get(key))
const hash = async (part) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', part))].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16)
const big = new Uint8Array(3_000_000).map((_, at) => at * 7 + (at >> 8))
const say = (value) => fetch('${report}', { method: 'POST', mode: 'no-cors', body: JSON.stringify(value) })
try {
  const isNew = localStorage.getItem('open-pencil:theme') === null
  const keys = await open('open-pencil-credentials', [['credentials'], ['metadata']])
  const work = await open('open-pencil-recovery', [['meta', { keyPath: 'id' }, 'when'], ['fig'], ['numbered', { autoIncrement: true }]])
  const history = await open('open-pencil-versions', [['versions', { keyPath: 'id' }, 'documentId']])
  const additionalData = new TextEncoder().encode('provider-ä')
  if (isNew) {
    localStorage.setItem('open-pencil:theme', 'dark "é" 漢字')
    localStorage.setItem('open-pencil:empty', '')
    const master = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12)).buffer
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, master, new TextEncoder().encode('a made-up secret'))
    await put(keys, 'metadata', master, 'master-key')
    await put(keys, 'credentials', { iv, ciphertext }, 'provider-ä')
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('kept.fig', { create: true })
    await put(work, 'meta', { id: 'one', when: new Date(86_400_000), handle, size: 12.5, zero: -0, none: undefined, big: 9n, tags: new Set(['a', 'b']), map: new Map([['k', [1, null, { t: 'date', v: 1 }]]]), bytes: new Uint16Array([1, 65535]) })
    await put(work, 'fig', new Blob([big], { type: 'application/x-fig' }), 'one')
    await put(work, 'fig', big.buffer.slice(0, 1000), ['two', 2])
    await put(work, 'numbered', 'first')
    await put(history, 'versions', { id: 'v1', documentId: 'browser-file:abc', documentName: 'kept.fig' })
  }
  const saved = await get(keys, 'credentials', 'provider-ä')
  const master = await get(keys, 'metadata', 'master-key')
  const secret = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv, additionalData }, master, saved.ciphertext))
  const meta = await get(work, 'meta', 'one')
  const blob = await get(work, 'fig', 'one')
  const cut = await get(work, 'fig', ['two', 2])
  const sheet = new OffscreenCanvas(300, 300).getContext('2d')
  sheet.fillStyle = 'rgb(10 200 30)'
  sheet.fillRect(0, 0, 300, 300)
  const { data } = sheet.getImageData(0, 0, 300, 300)
  await say({
    exact: data.every((value, at) => value === [10, 200, 30, 255][at % 4]), isNew, secret, locked: !master.extractable, settings: Object.entries(localStorage).sort(),
    meta: [meta.when.getTime(), meta.size, Object.is(meta.zero, -0), 'none' in meta, String(meta.big), [...meta.tags], [...meta.map], meta.bytes.constructor.name, [...meta.bytes]],
    handle: meta.handle?.name ?? null, blob: [blob.type, blob.size, await hash(await blob.arrayBuffer())], cut: [cut.byteLength, await hash(cut)],
    index: await wait(work.transaction('meta').objectStore('meta').index('by').count()), numbered: await get(work, 'numbered', 1),
    version: (await get(history, 'versions', 'v1')).documentId
  })
} catch (error) { await say({ error: String(error) }) }
const tell = (action, body = {}, pass = '') => fetch('/__openpencil/app/' + action, { method: 'POST', headers: { 'content-type': 'application/json', 'x-emboss-page': pass }, body: JSON.stringify(body) }).then((answer) => answer.json())
const { pass } = await tell('claim', { page: crypto.randomUUID(), key: new URL(location).searchParams.get('emboss_page') })
new EventSource('/__openpencil/app/presence?page=' + pass).addEventListener('leave', () => tell('left', { documents: [] }, pass))
await tell('settled', { session: 'mine', keepsCopies: true }, pass)
</script>`

async function place(name) {
  const data = join(root, name)
  mkdirSync(join(data, 'builds', 'one', 'web'), { recursive: true })
  mkdirSync(join(data, 'builds', 'one', 'mcp'))
  writeFileSync(join(data, 'builds', 'one', 'web', 'index.html'), PAGE(`http://127.0.0.1:${reports.address().port}/`))
  writeFileSync(join(data, 'builds', 'one', 'mcp', 'server.mjs'), FAKE_CONNECTOR)
  writeFileSync(join(data, 'builds', 'one', 'build.json'), '{"id":"one","version":"3.2.1","hasWindow":true}')
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  const config = join(root, `${name}.json`)
  writeFileSync(config, JSON.stringify({ repo: '.', appPort: await freePort(), mcpPort: await freePort(), designs: 'designs', claudeIdleMs: 60_000 }))
  const env = { ...process.env, EMBOSS_CONFIG: config, EMBOSS_DATA: data, FAKE_HEALTH: 'ok', EMBOSS_WINDOW_ARGS: '["--no-window-in-tests"]' }
  const open = (option, found) => {
    const browsers = found && { EMBOSS_BROWSERS: onPC(...found) }
    // Not the kind that waits: this process also hears what the page says.
    return new Promise((done) =>
      execFile(process.execPath, [join(APP, 'lib', 'open.mjs'), option], { env: { ...env, ...browsers }, windowsHide: true }, (error, _, stderr) =>
        done({ status: error?.code ?? 0, stderr })
      )
    )
  }
  const askForWindow = async (found, body) => {
    assert.equal((await open('', found)).status, 0)
    const { appPort } = JSON.parse(readFileSync(config, 'utf8'))
    const authorization = `Bearer ${readFileSync(join(data, 'run', 'token'), 'utf8').trim()}`
    const answer = await fetch(`http://127.0.0.1:${appPort}/__openpencil/app/ticket`, {
      method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body
    })
    const { error } = await answer.json()
    const stopped = await open('--stop')
    assert.equal(stopped.status, 0, stopped.stderr)
    return error ?? null
  }
  return {
    data,
    saved: () => JSON.parse(readFileSync(join(data, 'browser.json'), 'utf8')),
    log: () => readFileSync(join(data, 'logs', 'server.log'), 'utf8'),
    /** As if the browser in use had been removed from the PC. */
    removeBrowser() {
      const file = join(data, 'browser.json')
      const saved = JSON.parse(readFileSync(file, 'utf8'))
      writeFileSync(file, JSON.stringify({ ...saved, exe: join(root, 'removed', 'browser.exe') }))
    },
    folders: () => readdirSync(data).filter((entry) => /profile|moving/.test(entry)).sort(),
    /** What the person hears who opens Emboss with these on the PC, up to where its window would open. */
    openByPerson: (...found) => askForWindow(found, '{"byPerson":true}'),
    /** The same for a connector from before 1.2.0, which does not say who asks. */
    openByOldConnector: (...found) => askForWindow(found),
    /** Starts Emboss with these browsers on the PC, the default first; resolves to what its page found. */
    async start(...found) {
      heard.length = 0
      const { status, stderr } = await open('--hidden', found)
      if (status !== 0) return { status, stderr }
      const stopped = await open('--stop')
      assert.equal(stopped.status, 0, stopped.stderr)
      return heard[0]
    }
  }
}

before(async () => {
  reports = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk)).on('end', () => (heard.push(JSON.parse(text)), response.end()))
  })
  await new Promise((done) => reports.listen(0, '127.0.0.1', done))
})
after(async () => {
  reports.closeAllConnections()
  reports.close()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

/** Without the way to a file (`handle`), its versions go by an id that the editor finds by the file's name. */
const same = (found, first, handle) => {
  assert.equal(found?.error, undefined, JSON.stringify(found))
  const version = handle ? 'browser-file:abc' : 'recovery:abc'
  assert.deepEqual(found, { ...first, isNew: false, handle, version })
}

test('from one Chromium browser to the next, and back in a folder of its own', { skip: chromiums.length < 2 && 'needs two of them' }, async () => {
  const [one, two] = chromiums
  const emboss = await place('chromium')
  const first = await emboss.start(one)
  assert.equal(first?.isNew, true, JSON.stringify(first) + emboss.log())
  assert.deepEqual([first.secret, first.locked, first.handle], ['a made-up secret', true, 'kept.fig'])
  assert.ok(first.exact, 'no browser changes the pixels of a picture')
  same(await emboss.start(two, one), first, 'kept.fig')
  const { id, profile } = emboss.saved()
  assert.deepEqual([id, profile], [describe(two).id, `${id}-profile`])
  assert.ok(existsSync(join(emboss.data, `${describe(one).id}-profile`)), 'the old one stays')
  // The first is gone from the PC, and then the default again.
  same(await emboss.start(two), first, 'kept.fig')
  same(await emboss.start(one, two), first, 'kept.fig')
  assert.equal(emboss.saved().profile, `${describe(one).id}-profile-2`)
  assert.equal(emboss.folders().length, 3, String(emboss.folders()))
})

test('from a browser to Emboss\'s own window, and back', { skip: !(window && chromiums.length) && 'needs the window and a browser' }, async () => {
  const [one] = chromiums
  const emboss = await place('window')
  const first = await emboss.start(one)
  assert.equal(first?.isNew, true, JSON.stringify(first) + emboss.log())
  same(await emboss.start(one, window), first, 'kept.fig')
  assert.deepEqual([emboss.saved().id, emboss.saved().profile], ['window', 'window-profile'], emboss.log())
  // The browser is not needed any more.
  same(await emboss.start(window), first, 'kept.fig')
  // Without the window, as after going back to an older build, and then with it again.
  same(await emboss.start(one), first, 'kept.fig')
  assert.equal(emboss.saved().profile, `${describe(one).id}-profile-2`)
  same(await emboss.start(one, window), first, 'kept.fig')
  assert.equal(emboss.saved().profile, 'window-profile-2')
  assert.equal(emboss.folders().length, 4, String(emboss.folders()))
})

test('to Firefox and from it', { skip: !(firefox && chromiums.length) && 'needs Firefox and one more' }, async () => {
  const [one] = chromiums
  const emboss = await place('firefox')
  const first = await emboss.start(one)
  assert.equal(first?.isNew, true, JSON.stringify(first) + emboss.log())
  const there = await emboss.start(firefox, one)
  same(there, first, null)
  assert.equal(emboss.saved().engine, 'firefox', emboss.log())
  same(await emboss.start(firefox, one), first, null)
  same(await emboss.start(one, firefox), first, null)
  assert.deepEqual(emboss.folders(), [`${describe(one).id}-profile`, `${describe(one).id}-profile-2`, 'firefox-profile'].sort())
})

test('from a Firefox that crashed as it started, which would ask about Troubleshoot Mode', { skip: !(firefox && chromiums.length) && 'needs Firefox and one more' }, async () => {
  const [one] = chromiums
  const emboss = await place('crashed')
  const first = await emboss.start(firefox)
  assert.equal(first?.isNew, true, JSON.stringify(first) + emboss.log())
  // What it keeps after such starts.
  const file = join(emboss.data, 'firefox-profile', 'prefs.js')
  const kept = readFileSync(file, 'utf8').split('\n').filter((line) => !/toolkit\.startup\./.test(line))
  writeFileSync(file, [...kept, 'user_pref("toolkit.startup.recent_crashes", 9);', 'user_pref("toolkit.startup.last_success", 1);', ''].join('\n'))
  same(await emboss.start(one, firefox), first, null)
  assert.equal(emboss.saved().id, describe(one).id, emboss.log())
})

test('to Firefox when the browser before is gone: another one like it reads a copy', { skip: !(firefox && chromiums.length > 1) && 'needs three browsers' }, async () => {
  const emboss = await place('gone')
  const first = await emboss.start(chromiums[0])
  emboss.removeBrowser()
  same(await emboss.start(firefox, chromiums[1]), first, null)
})

test('data nothing on the PC can read is never deleted, and only the person starts without it', { skip: !(firefox && chromiums.length) && 'needs Firefox and one more' }, async () => {
  const emboss = await place('unreadable')
  await emboss.start(chromiums[0])
  emboss.removeBrowser()
  for (let time = 0; time < 2; time++) {
    const refused = await emboss.start(firefox)
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /not on this PC any more/)
  }
  assert.match(await emboss.openByPerson(firefox), /open Emboss once more to start without them/)
  assert.equal((await emboss.start(firefox)).status, 1, 'still not for Claude to decide')
  assert.match(await emboss.openByOldConnector(firefox), /open Emboss yourself to start without them/)
  assert.equal(await emboss.openByPerson(firefox), null)
  assert.equal((await emboss.start(firefox)).isNew, true)
  assert.ok(existsSync(join(emboss.data, `${describe(chromiums[0]).id}-profile`)))
})
