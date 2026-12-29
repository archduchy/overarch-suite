// Which browser Emboss opens in, with made-up browsers on a made-up PC.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, test } from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'emboss-browsers-'))
process.env.EMBOSS_DATA = join(root, 'data')
const { canStart, chooseBrowser, describeBrowser } = await import('../lib/browsers.mjs')
const { firefox } = await import('../lib/firefox.mjs')
const { freeProfile, savedBrowser, saveBrowser } = await import('../lib/profiles.mjs')
after(() => rmSync(root, { recursive: true, force: true }))

function make(exe, ...beside) {
  const path = join(root, exe)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
  for (const name of beside) {
    mkdirSync(dirname(join(dirname(path), name)), { recursive: true })
    writeFileSync(join(dirname(path), name), '')
  }
  return path
}
const chrome = make('Chrome é/chrome.exe', '159.0.1.2/chrome_100_percent.pak')
const edge = make('Edge/msedge.exe', '159.0.1.2/msedge_100_percent.pak')
const brave = make('Brave/brave.exe', '159.0.1.2/brave_100_percent.pak')
const own = make('Emboss/window/Emboss.exe', 'chrome_100_percent.pak', 'resources/app/main.cjs')
const fox = make('Fox/firefox.exe', 'xul.dll', 'omni.ja')
const opera = make('Opera/opera.exe', '101.0.1/opera_100_percent.pak', 'launcher.exe')
const electron = make('Chat/chat.exe', 'chrome_100_percent.pak', 'resources/app.asar')
const unpacked = make('Chat 2/chat.exe', 'chrome_100_percent.pak', 'resources/app/main.js')
const explorer = make('IE/iexplore.exe')

async function chosen(first, installed, inUse, { window, hasWindow = window !== undefined } = {}) {
  process.env.EMBOSS_BROWSERS = JSON.stringify({ default: first, installed, window })
  return (await chooseBrowser(inUse, { hasWindow })).wanted
}

test('the default browser is taken when it can show Emboss', async () => {
  assert.deepEqual(await chosen(chrome, [brave, fox]), { id: 'chrome', name: 'Google Chrome', engine: 'chromium', exe: chrome })
  assert.equal((await chosen(brave, [chrome])).id, 'brave')
  assert.deepEqual([(await chosen(fox, [chrome])).engine, (await chosen(fox, [chrome])).name], ['firefox', 'Firefox'])
  assert.equal((await chosen(join(dirname(opera), 'launcher.exe'), [])).exe, opera)
})

test('any other default leaves Emboss where it is, or in one that works', async () => {
  for (const other of [explorer, electron, null, join(root, 'gone.exe')]) {
    assert.equal((await chosen(other, [fox, brave, chrome], { id: 'chrome', exe: chrome })).id, 'chrome')
    assert.equal((await chosen(other, [fox, brave])).id, 'brave')
    assert.equal((await chosen(other, [fox, explorer])).id, 'firefox')
  }
  assert.deepEqual([describeBrowser(electron), describeBrowser(unpacked)], [null, null])
})

test('Microsoft Edge is never taken, whatever names it', async () => {
  const inEdge = { id: 'edge', name: 'Microsoft Edge', engine: 'chromium', exe: edge, profile: 'edge-profile' }
  assert.equal((await chosen(edge, [edge, fox], inEdge)).id, 'firefox')
  assert.equal((await chosen(edge, [edge, chrome], inEdge)).id, 'chrome')
  await assert.rejects(chosen(edge, [edge], inEdge), /found no browser/)
  for (const name of ['Edge/MSEdge.exe', 'Edge Beta/msedge.exe', 'Edge/msedge_proxy.exe', 'WebView/msedgewebview2.exe']) {
    assert.equal(describeBrowser(make(name, '159.0.1.2/msedge_100_percent.pak')), null, name)
  }
})

test('Emboss\'s own window goes first, for a build that works in it', async () => {
  const wanted = { id: 'window', name: 'Emboss', engine: 'chromium', exe: own }
  for (const inUse of [null, { id: 'edge', exe: edge }, { id: 'chrome', exe: chrome }, { id: 'window', exe: 'elsewhere' }]) {
    assert.deepEqual(await chosen(chrome, [chrome, fox], inUse, { window: own }), wanted)
  }
  assert.deepEqual(await chosen(null, [], null, { window: own }), wanted, 'and needs no browser')
  assert.equal((await chosen(chrome, [chrome], null, { window: own, hasWindow: false })).id, 'chrome')
  assert.equal((await chosen(chrome, [chrome], null, { window: join(root, 'gone.exe') })).id, 'chrome')
})

test('the browser in config.json goes before it, but not Edge', async () => {
  const { config } = await import('../lib/config.mjs')
  try {
    config.browser = fox
    assert.equal((await chosen(chrome, [chrome], null, { window: own })).id, 'firefox')
    config.browser = edge
    assert.equal((await chosen(chrome, [chrome], null, { window: own })).id, 'window')
  } finally {
    config.browser = null
  }
})

test('no program on the PC is taken for Emboss\'s own window', () => {
  assert.equal(describeBrowser(make('Other/window.exe', 'chrome_100_percent.pak')).id, 'windowbrowser')
  assert.equal(describeBrowser(make('Other/edge.exe', 'chrome_100_percent.pak')).id, 'edgebrowser')
})

test('Emboss\'s own window is never taken for a browser, whatever names it', async () => {
  const inOwn = { id: 'window', name: 'Emboss', engine: 'chromium', exe: own, profile: 'window-profile' }
  // What a version of 2026-12-27 would have written down for it.
  const wrong = { ...inOwn, id: 'emboss', profile: 'emboss-profile' }
  for (const inUse of [inOwn, wrong]) {
    for (const first of [edge, own]) {
      assert.equal((await chosen(first, [edge, own, chrome], inUse, { window: own, hasWindow: false })).id, 'chrome')
      await assert.rejects(chosen(first, [edge, own], inUse, { window: own, hasWindow: false }), /found no browser/)
      assert.equal((await chosen(first, [edge, own], inUse, { window: own })).id, 'window')
    }
  }
  // Damaged, or of another copy of Emboss.
  assert.equal(describeBrowser(make('Else/window/Emboss.exe', 'chrome_100_percent.pak')), null)
  const real = resolve(import.meta.dirname, '..', 'window', 'Emboss.exe')
  if (existsSync(real)) assert.equal(describeBrowser(real), null, 'the one that was built')
})

test('a record does not have Edge started, nor the own window as if it were a browser', () => {
  assert.ok(canStart({ id: 'chrome', exe: chrome }) && canStart({ id: 'window', exe: own }))
  for (const record of [null, { id: 'edge', exe: null }, { id: 'edge', exe: edge }, { id: 'chrome', exe: edge }, { id: 'window', exe: edge }, { id: 'emboss', exe: own }]) {
    assert.equal(canStart(record), false, JSON.stringify(record))
  }
})

test('with none that works the person is told what to do, and not to get Edge', async () => {
  const told = await chosen(explorer, [electron]).catch(({ message }) => message)
  assert.match(told, /install a browser such as Chrome, Brave or Firefox/)
  assert.doesNotMatch(told, /Edge/)
})

test('data from before is Edge\'s, and a new folder never lands on an old one', () => {
  mkdirSync(process.env.EMBOSS_DATA)
  assert.equal(savedBrowser(), null)
  mkdirSync(join(process.env.EMBOSS_DATA, 'edge-profile'))
  assert.deepEqual([savedBrowser().id, savedBrowser().profile], ['edge', 'edge-profile'])
  assert.equal(freeProfile('edge'), 'edge-profile-2')
  const saved = { id: 'chrome', name: 'Google Chrome', engine: 'chromium', exe: chrome, profile: 'chrome-profile' }
  saveBrowser(saved)
  assert.deepEqual(savedBrowser(), saved)
  for (const profile of ['..\\elsewhere', 'C:\\Users', 'chrome-profile\\..\\..']) {
    const hostile = JSON.stringify({ ...saved, profile })
    saveBrowser(saved)
    writeFileSync(join(process.env.EMBOSS_DATA, 'browser.json'), hostile)
    assert.deepEqual(savedBrowser(), saved, 'the copy counts then')
    writeFileSync(join(process.env.EMBOSS_DATA, 'browser-copy.json'), hostile)
    assert.equal(savedBrowser().profile, 'edge-profile', 'nothing outside the data folder')
  }
})

test('Firefox gets Emboss\'s own profile, and its settings are for that alone', () => {
  const args = firefox.windowArguments('http://127.0.0.1:1490/', 'D:\\data\\firefox-profile', false)
  assert.deepEqual(args, ['-profile', 'D:\\data\\firefox-profile', 'http://127.0.0.1:1490/'])
})
