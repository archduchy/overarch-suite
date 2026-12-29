// What happens to the data when the default browser changes, wherever no browser has to run: made-up
// browsers and profiles on a made-up PC.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, beforeEach, test } from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'emboss-carry-files-'))
const data = join(root, 'data')
process.env.EMBOSS_DATA = data
const { ORIGIN, paths } = await import('../lib/config.mjs')
const { createCarryOver } = await import('../lib/carry-over.mjs')
const { savedBrowser } = await import('../lib/profiles.mjs')
after(() => rmSync(root, { recursive: true, force: true }))

function make(exe, ...beside) {
  const path = join(root, exe)
  for (const name of ['', ...beside]) {
    const file = name ? join(dirname(path), name) : path
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, '')
  }
  return path
}
const pak = '159.0.1.2/chrome_100_percent.pak'
const chrome = make('Chrome/Application/chrome.exe', pak)
const beta = make('Chrome Beta/Application/chrome.exe', pak)
const fox = make('Fox/firefox.exe', 'xul.dll', 'omni.ja')
const gone = join(root, 'Removed/Application/vivaldi.exe')

const logged = []
const carry = createCarryOver({ route: '/x/', farewell: { script: () => '', sayGoodbye() {} }, log: (line) => logged.push(line) })
const database = `http_127.0.0.1_${ORIGIN.split(':').at(-1)}.indexeddb.leveldb`
const workIn = (profile) => join(data, profile, 'Default', 'IndexedDB', database, '000003.log')
/** A Chromium profile with `work` in it. */
function profile(name, work) {
  mkdirSync(dirname(workIn(name)), { recursive: true })
  mkdirSync(join(data, name, 'Default', 'Local Storage', 'leveldb'), { recursive: true })
  writeFileSync(join(data, name, 'Local State'), '{}')
  writeFileSync(workIn(name), work)
}
const has = (name) => readFileSync(workIn(name), 'utf8')
const onPC = (...found) => (process.env.EMBOSS_BROWSERS = JSON.stringify({ default: found[0], installed: found }))
const record = (value) => { for (const path of [paths.browser, paths.browserCopy]) writeFileSync(path, JSON.stringify(value)) }
const inVivaldi = { id: 'vivaldi', name: 'Vivaldi', engine: 'chromium', exe: gone, profile: 'vivaldi-profile' }

beforeEach(() => {
  rmSync(data, { recursive: true, force: true })
  mkdirSync(join(data, 'run'), { recursive: true })
  logged.length = 0
})

test('a lost or damaged record does not bring old work back', async () => {
  profile('edge-profile', 'old work')
  onPC(chrome)
  assert.equal((await carry.ready()).profile, 'chrome-profile')
  writeFileSync(workIn('chrome-profile'), 'new work')
  for (const harm of [() => rmSync(paths.browser), () => writeFileSync(paths.browser, '\0\0\0'), () => writeFileSync(paths.browser, '')]) {
    harm()
    assert.equal((await carry.ready()).profile, 'chrome-profile')
  }
  // Both gone: the one written last.
  const before = new Date(Date.now() - 3_600_000)
  for (const path of [workIn('edge-profile'), dirname(workIn('edge-profile')), join(data, 'edge-profile'), join(data, 'edge-profile', 'Default'), join(data, 'edge-profile', 'Local State'), join(data, 'edge-profile', 'Default', 'IndexedDB'), join(data, 'edge-profile', 'Default', 'Local Storage')]) utimesSync(path, before, before)
  rmSync(paths.browser)
  rmSync(paths.browserCopy)
  assert.equal(savedBrowser().profile, 'chrome-profile')
  assert.equal((await carry.ready()).profile, 'chrome-profile')
  assert.equal(has('chrome-profile'), 'new work')
  assert.equal(has('edge-profile'), 'old work')
})

test('two editions of a browser do not share a folder, and an update of one changes nothing', async () => {
  profile('chrome-profile', 'mine')
  record({ id: 'chrome', name: 'Google Chrome', engine: 'chromium', exe: chrome, profile: 'chrome-profile' })
  onPC(beta, chrome)
  assert.equal((await carry.ready()).profile, 'chrome-profile-2')
  assert.equal(has('chrome-profile-2'), 'mine')
  assert.equal(has('chrome-profile'), 'mine')
  // Gone from where it was: it may have moved, or this is the other edition, so it gets a copy.
  record({ id: 'chrome', name: 'Google Chrome', engine: 'chromium', exe: join(root, 'x', 'chrome.exe'), profile: 'chrome-profile' })
  assert.equal((await carry.ready()).profile, 'chrome-profile-3')
  assert.equal(has('chrome-profile-3'), 'mine')
  // An update puts a browser from the Store in a folder named after the new version.
  const store = (version) => make(`WindowsApps/Fox_${version}_x64__n8/firefox.exe`, 'xul.dll', 'omni.ja')
  const [now, updated] = [store('149.0.0.0'), store('150.0.0.0')]
  record({ id: 'firefox', name: 'Firefox', engine: 'firefox', exe: now, profile: 'firefox-profile' })
  mkdirSync(join(data, 'firefox-profile'))
  onPC(updated)
  assert.equal((await carry.ready()).profile, 'firefox-profile')
})

test('only the person decides to start without the data, and is asked anew each time', async () => {
  const lose = () => {
    profile('vivaldi-profile', 'precious')
    record(inVivaldi)
  }
  lose()
  onPC(fox)
  const refused = /not on this PC any more/
  // Claude may ask as often as it likes.
  for (let time = 0; time < 3; time++) await assert.rejects(carry.ready(), refused)
  await assert.rejects(carry.ready({ byPerson: true }), refused)
  await assert.rejects(carry.ready(), refused)
  // Installed again, as the message says: everything is there, and the question is forgotten.
  const back = make('Removed/Application/vivaldi.exe', pak)
  onPC(back)
  assert.equal((await carry.ready()).profile, 'vivaldi-profile')
  renameSync(back, `${back}.gone`)
  onPC(fox)
  await assert.rejects(carry.ready({ byPerson: true }), refused)
  assert.equal((await carry.ready({ byPerson: true })).profile, 'firefox-profile')
  assert.equal(has('vivaldi-profile'), 'precious')
})

test('a request by the person does not take the refusal meant for Claude', async () => {
  profile('vivaldi-profile', 'precious')
  record(inVivaldi)
  onPC(fox)
  const both = await Promise.allSettled([carry.ready(), carry.ready({ byPerson: true })])
  assert.deepEqual(both.map(({ status }) => status), ['rejected', 'rejected'])
  assert.match(both[0].reason.message, /yourself/)
  assert.match(both[1].reason.message, /once more/)
  assert.equal((await carry.ready({ byPerson: true })).profile, 'firefox-profile')
})

test('data that fails to move each time does not shut the person out', async () => {
  profile('vivaldi-profile', 'precious')
  record(inVivaldi)
  onPC(chrome)
  // Something that cannot be copied.
  rmSync(join(data, 'vivaldi-profile', 'Default', 'Local Storage'), { recursive: true })
  writeFileSync(join(data, 'vivaldi-profile', 'Default', 'Local Storage'), 'not a folder')
  for (let time = 0; time < 2; time++) await assert.rejects(carry.ready({ byPerson: true }), /could not be brought/)
  await assert.rejects(carry.ready({ byPerson: true }), /once more to start without them/)
  assert.equal((await carry.ready({ byPerson: true })).profile, 'chrome-profile')
  assert.equal(has('vivaldi-profile'), 'precious')
  assert.ok(!existsSync(paths.withoutOld))
})

test('a browser that ends at once each time does not shut the person out either', { timeout: 60_000 }, async () => {
  profile('vivaldi-profile', 'precious')
  record(inVivaldi)
  // Empty programs, which Windows does not start.
  onPC(fox, chrome)
  for (let time = 0; time < 2; time++) await assert.rejects(carry.ready({ byPerson: true }), /could not be brought/)
  await assert.rejects(carry.ready({ byPerson: true }), /once more to start without them/)
  assert.equal((await carry.ready({ byPerson: true })).profile, 'firefox-profile')
  assert.equal(has('vivaldi-profile'), 'precious')
})

test('a move that was cut off leaves the record on the old browser and is done again', async () => {
  profile('edge-profile', 'work')
  mkdirSync(join(data, 'moving-1-aa'))
  appendFileSync(join(data, 'moving-1-aa', 'half'), 'x')
  onPC(chrome)
  assert.equal((await carry.ready()).profile, 'chrome-profile')
  assert.equal(has('chrome-profile'), 'work')
  assert.ok(!existsSync(join(data, 'moving-1-aa')))
})
