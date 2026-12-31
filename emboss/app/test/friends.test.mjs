// The copy for friends: what is in it, that nothing of this PC gets in, and that it starts alone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { checkFriendsCopy, ownTexts, problemsIn } from '../lib/check-friends.mjs'
import { FAKE_CONNECTOR } from './fake-mcp.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
const data = join(root, 'data')
const web = join(data, 'builds', 'one', 'web')
const out = join(root, 'Füße ひら out')
const copy = join(out, 'Emboss')

const make = (...args) => {
  const more = typeof args[0] === 'object' ? args.shift() : {}
  return spawnSync(process.execPath, [join(APP, 'build-friends.mjs'), ...args], {
    env: { ...process.env, EMBOSS_DATA: data, ...more }, encoding: 'utf8', windowsHide: true
  })
}

before(() => {
  mkdirSync(join(web, 'assets'), { recursive: true })
  mkdirSync(join(web, '.vite'))
  mkdirSync(join(data, 'run'))
  writeFileSync(join(web, 'index.html'), '<title>editor</title>')
  writeFileSync(join(web, 'assets', 'a.js'), 'export {}')
  writeFileSync(join(web, '.vite', 'manifest.json'), '{}')
  writeFileSync(join(web, 'THIRD-PARTY-NOTICES.md'), '# Notices\n\n```text\nMIT License\n\nCopyright (c) 2026 Danila Poyarkov and OpenPencil contributors\n```\n')
  mkdirSync(join(data, 'builds', 'one', 'mcp'))
  writeFileSync(join(data, 'builds', 'one', 'mcp', 'server.mjs'), FAKE_CONNECTOR)
  writeFileSync(join(data, 'builds', 'one', 'mcp', 'canvas-1.wasm'), 'wasm')
  writeFileSync(join(data, 'builds', 'one', 'mcp', 'THIRD-PARTY-NOTICES.md'), '# Notices of the connector\n')
  writeFileSync(join(data, 'builds', 'one', 'build.json'), JSON.stringify({ id: 'one', version: '3.2.1', repo: APP }))
  writeFileSync(join(data, 'builds', 'current.json'), '{"id":"one"}')
  writeFileSync(join(data, 'run', 'token'), 'ab12'.repeat(16))
  const made = make('--out', out)
  assert.equal(made.status, 0, made.stderr)
})
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))

test('it holds what it needs and nothing else', () => {
  const files = readdirSync(copy, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(copy.length + 1).replaceAll('\\', '/'))
  assert.deepEqual(files.sort(), [
    'Emboss.exe', 'READ ME.txt', 'Remove links.cmd', 'Set up icon and links.cmd', 'app/build/build.json',
    'app/build/mcp/canvas-1.wasm', 'app/build/mcp/server.mjs', 'app/build/web/THIRD-PARTY-NOTICES.md', 'app/build/web/assets/a.js', 'app/build/web/index.html', 'app/config.json',
    'app/icon/emboss-2.ico', 'app/lib/browsers.mjs', 'app/lib/carry-over.mjs', 'app/lib/carry-page.mjs', 'app/lib/chromium.mjs',
    'app/lib/config.mjs', 'app/lib/editor.mjs', 'app/lib/errors.mjs', 'app/lib/farewell.mjs',
    'app/lib/firefox.mjs', 'app/lib/first-answers.mjs', 'app/lib/given.mjs', 'app/lib/guard.mjs', 'app/lib/hidden.mjs', 'app/lib/launcher.mjs',
    'app/lib/link.mjs', 'app/lib/open.mjs', 'app/lib/other-copy.mjs', 'app/lib/own-window.mjs', 'app/lib/private-hosts.mjs',
    'app/lib/profiles.mjs', 'app/lib/remove-folder.mjs', 'app/lib/server.mjs', 'app/lib/static-files.mjs', 'app/lib/take-over.mjs',
    'app/lib/window.mjs', 'app/make-shortcut.ps1', 'app/mcp.mjs', 'app/runtime/node.exe', 'app/version.json', 'licences/Emboss.txt',
    'licences/Node.js.txt', 'licences/Parts of the connection to Claude.txt', 'licences/Parts of the editor.txt'
  ])
  assert.match(readFileSync(join(copy, 'licences', 'Emboss.txt'), 'utf8'), /OpenPencil contributors/)
  assert.match(readFileSync(join(copy, 'licences', 'Node.js.txt'), 'utf8'), /^Node\.js is licensed for use as follows/)
  assert.deepEqual(readdirSync(out).sort(), ['Emboss', 'Emboss.zip', 'Setup prompt.txt'], 'no half-made copy is left')
  // The number of the build it is made from, whatever `version.json` here says by now.
  for (const name of ['version.json', 'build/build.json']) {
    assert.equal(JSON.parse(readFileSync(join(copy, 'app', name), 'utf8')).version, '3.2.1', name)
  }
})

test('it is the same program as the owner\'s; only its settings are its own', () => {
  const same = (mine, theirs) => assert.ok(readFileSync(mine).equals(readFileSync(theirs)), theirs)
  const app = join(copy, 'app')
  for (const name of ['mcp.mjs', 'make-shortcut.ps1', 'icon/emboss-2.ico', ...readdirSync(join(app, 'lib')).map((file) => `lib/${file}`)]) {
    same(join(APP, name), join(app, name))
  }
  const build = join(data, 'builds', 'one')
  for (const name of ['mcp/server.mjs', 'mcp/canvas-1.wasm', 'web/index.html', 'web/assets/a.js']) {
    same(join(build, name), join(app, 'build', name))
  }
  // Settings a program reads, and none that says whose copy it is.
  const known = readFileSync(join(APP, 'lib', 'config.mjs'), 'utf8')
  for (const name of Object.keys(JSON.parse(readFileSync(join(app, 'config.json'), 'utf8')))) {
    assert.ok(known.includes(`raw.${name}`), name)
  }
})

test('a build with a window of its own takes that along, with the licences of its parts', () => {
  const [record, place, there] = [join(data, 'builds', 'one', 'build.json'), join(root, 'window'), join(root, 'with window')]
  const before = readFileSync(record)
  const files = [
    'Emboss.exe', 'LICENSE.electron.txt', 'LICENSES.chromium.html', 'chrome_100_percent.pak', 'ffmpeg.dll', 'icudtl.dat',
    'locales/en-US.pak', 'resources/app/main.cjs', 'resources/app/package.json', 'snapshot_blob.bin', 'vk_swiftshader_icd.json'
  ]
  const makeWith = () => make({ EMBOSS_WINDOW: place }, '--out', there)
  writeFileSync(record, JSON.stringify({ ...JSON.parse(before), hasWindow: true }))
  try {
    assert.match(makeWith().stderr, /window of its own, which is missing/)
    for (const name of files) {
      mkdirSync(join(place, name, '..'), { recursive: true })
      writeFileSync(join(place, name), name)
    }
    const made = makeWith()
    assert.equal(made.status, 0, made.stderr)
    const inside = (folder) => readdirSync(join(there, 'Emboss', folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(join(there, 'Emboss', folder).length + 1).replaceAll('\\', '/')).sort()
    assert.deepEqual(inside('app/window'), files.filter((name) => !name.startsWith('LICENSE')))
    assert.deepEqual(inside('licences').filter((name) => name.startsWith('Window')), ['Window (Chromium).html', 'Window (Electron).txt'])
    assert.equal(JSON.parse(readFileSync(join(there, 'Emboss', 'app', 'build', 'build.json'), 'utf8')).hasWindow, true)
    for (const [name, text] of [['app.log', 'x'], ['resources/app/main.cjs', `// ${homedir()}`], ['ffmpeg.dll', homedir()]]) {
      const old = existsSync(join(place, name)) ? readFileSync(join(place, name)) : null
      writeFileSync(join(place, name), text)
      assert.match(makeWith().stderr, new RegExp(`Not fit to give away:\\s+app/window/${name}`))
      if (old) writeFileSync(join(place, name), old)
      else rmSync(join(place, name))
    }
    writeFileSync(join(place, 'ffmpeg.dll'), '')
    assert.match(makeWith().stderr, /ffmpeg\.dll was made, but it is gone or cannot be read/)
    writeFileSync(join(place, 'ffmpeg.dll'), 'ffmpeg.dll')
    rmSync(join(place, 'LICENSE.electron.txt'))
    assert.match(makeWith().stderr, /has no LICENSE\.electron\.txt/)
  } finally {
    writeFileSync(record, before)
  }
})

test('the setup prompt goes beside the zip, and names files the copy knows', () => {
  const prompt = readFileSync(join(out, 'Setup prompt.txt'), 'utf8')
  assert.ok(!/(?<!\r)\n/.test(prompt), 'Windows line ends')
  assert.deepEqual(problemsIn(Buffer.from(prompt), ownTexts()), [])
  assert.match(prompt, /Emboss\\app\\ai-setup-off/)
  assert.match(prompt, /holds Emboss\.exe and app\\mcp\.mjs/)
  assert.match(prompt, /in a folder that no longer exists[^:]*: go on\s+as if there were none/)
  assert.match(prompt, /Show me that folder[^.]*\.\s+Only if I say yes, run --quit/, 'nothing of an unknown folder runs unasked')
  assert.match(readFileSync(join(copy, 'app', 'lib', 'config.mjs'), 'utf8'), /'ai-setup-off'/)
  const named = [...prompt.matchAll(/%USERPROFILE%\\Emboss\\([\w.\\-]+\.(?:exe|mjs))/g)].map(([, name]) => name)
  assert.deepEqual([...new Set(named)].sort(), ['Emboss.exe', 'app\\mcp.mjs', 'app\\runtime\\node.exe'])
  for (const name of named) assert.ok(existsSync(join(copy, name)), name)
  const settings = JSON.parse(readFileSync(join(copy, 'app', 'config.json'), 'utf8'))
  assert.ok(prompt.includes(`port ${settings.appPort} `))
  assert.ok(prompt.includes(`"${settings.designs[0].slice(2)}"`))
  for (const option of ['--check', '--quit']) assert.ok(readFileSync(join(copy, 'app', 'mcp.mjs'), 'utf8').includes(`'${option}'`))
})

test('a trace of this PC is found however it is written', () => {
  assert.deepEqual(checkFriendsCopy(copy), [])
  const home = homedir()
  const traces = [
    userInfo().username, userInfo().username.toUpperCase(), home, home.replaceAll('\\', '/'), JSON.stringify(home),
    APP, encodeURI(APP.replaceAll('\\', '/')), 'd:/Claude/x', 'D:\\\\claude\\\\x'
  ]
  const texts = ownTexts()
  for (const trace of traces) {
    for (const encoding of ['utf8', 'utf16le']) {
      const bytes = Buffer.concat([Buffer.from([0, 255, 7]), Buffer.from(`x${trace}x`, encoding)])
      assert.notDeepEqual(problemsIn(bytes, texts), [], `${encoding} trace`)
    }
  }
  assert.deepEqual(problemsIn(Buffer.from('MÜLLER c:\\m\\é'), [['name', 'müller']]).length, 0)
  assert.deepEqual(problemsIn(Buffer.from('C:\\Users\\jos\u00e9'), [['name', 'C:\\Users\\jos\u00e9']]), ['name'])
  assert.deepEqual(problemsIn(Buffer.from(`-----BEGIN ${'PRIVATE KEY'}-----\n${'A'.repeat(64)}`), []), ['a key, a token or a link'])
})

test('a file that does not belong fails the check', () => {
  const other = join(root, 'other')
  mkdirSync(join(other, 'app', 'data'), { recursive: true })
  mkdirSync(join(other, 'app', 'build', 'web', '.vite'), { recursive: true })
  mkdirSync(join(other, 'app', 'build', 'mcp'))
  for (const name of ['app/data/token', 'my design.fig', 'app/build/mcp/THIRD-PARTY-NOTICES.md', 'app/mcp.test.mjs', 'app/build/web/a.js.map', 'app/build/web/.vite/manifest.json', '.env']) {
    writeFileSync(join(other, name), '')
  }
  assert.equal(checkFriendsCopy(other, []).length, 7)
})

test('a build with something of the owner in it makes no copy, and leaves the last one', () => {
  const before = readFileSync(join(out, 'Emboss.zip')).length
  for (const [name, text] of [['leak.js', `// ${homedir()}`], ['a.js.map', '{}'], ['key.js', `"${'ab12'.repeat(16)}"`]]) {
    writeFileSync(join(web, 'assets', name), text)
    const made = make('--out', out)
    rmSync(join(web, 'assets', name))
    assert.equal(made.status, 1, name)
    assert.match(made.stderr, new RegExp(`Not fit to give away:\\s+app/build/web/assets/${name.replaceAll('.', '\\.')}`))
    assert.ok(!made.stderr.toLowerCase().includes(userInfo().username.toLowerCase()), 'the message names no trace')
  }
  const connector = join(data, 'builds', 'one', 'mcp')
  writeFileSync(join(connector, 'leak.mjs'), `// ${homedir()}`)
  const leaked = make('--out', out)
  rmSync(join(connector, 'leak.mjs'))
  assert.match(leaked.stderr, /Not fit to give away:\s+app\/build\/mcp\/leak\.mjs/)
  const notices = readFileSync(join(connector, 'THIRD-PARTY-NOTICES.md'))
  rmSync(join(connector, 'THIRD-PARTY-NOTICES.md'))
  assert.match(make('--out', out).stderr, /or not its licences/)
  writeFileSync(join(connector, 'THIRD-PARTY-NOTICES.md'), notices)
  assert.equal(readFileSync(join(out, 'Emboss.zip')).length, before)
  assert.deepEqual(checkFriendsCopy(copy), [])
  assert.equal(make('--other').status, 1)
})

test('it starts with its own Node.js from another folder, reading nothing outside it', async () => {
  const place = join(root, 'Büro ひら 1')
  mkdirSync(place)
  // `tar` misreads some letters in arguments, so the zip gets a plain name first.
  cpSync(join(out, 'Emboss.zip'), join(root, 'zip'))
  const unzipped = spawnSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', join('..', 'zip')], { cwd: place, windowsHide: true })
  assert.equal(unzipped.status, 0, String(unzipped.stderr))
  const app = join(place, 'Emboss', 'app')
  const freePort = () => new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const free = probe.address().port
      probe.close(() => done(free))
    })
  })
  const port = await freePort()
  const settings = JSON.parse(readFileSync(join(app, 'config.json'), 'utf8'))
  writeFileSync(join(app, 'config.json'), JSON.stringify({ ...settings, appPort: port, mcpPort: await freePort() }))
  const local = join(place, 'Local ë')
  const home = join(place, 'Zoë ひら')
  mkdirSync(home)
  // What the first copies for friends left behind.
  const earlier = join(local, 'Emboss')
  mkdirSync(join(earlier, 'edge-profile', 'Default', 'Cache'), { recursive: true })
  mkdirSync(join(earlier, 'run'))
  writeFileSync(join(earlier, 'edge-profile', 'Local State'), '{}')
  writeFileSync(join(earlier, 'edge-profile', 'Default', 'kept'), 'mine')
  writeFileSync(join(earlier, 'run', 'token'), 'old')
  const system = process.env.SystemRoot
  // No PATH with a Node.js, and Node.js itself refuses every file but these.
  const allowed = [app, local, home].flatMap((folder) => [`--allow-fs-read="${folder.replaceAll('\\', '/')}"`])
  const env = {
    SystemRoot: system, PATH: join(system, 'System32'), TEMP: place, LOCALAPPDATA: local, USERPROFILE: home,
    // This starts nothing in a browser, and could not.
    EMBOSS_BROWSERS: '{"default":null,"installed":[]}',
    NODE_OPTIONS: ['--permission', '--allow-child-process', ...allowed, `--allow-fs-write="${home.replaceAll('\\', '/')}"`].join(' ')
  }
  const node = (...args) =>
    spawnSync(join(app, 'runtime', 'node.exe'), args, { env, cwd: place, encoding: 'utf8', windowsHide: true })
  const open = (...args) => node(join(app, 'lib', 'open.mjs'), ...args)
  const started = open()
  try {
    assert.equal(started.status, 0, started.stderr + (existsSync(join(home, '.emboss', 'logs', 'server.log')) ? readFileSync(join(home, '.emboss', 'logs', 'server.log'), 'utf8') : ''))
    const page = await fetch(`http://127.0.0.1:${port}/`)
    assert.match(await page.text(), /<title>editor<\/title>/)
    const status = JSON.parse(open('--status').stdout)
    assert.deepEqual([status.build, status.version, status.mcpReady, status.mcpFailed], ['one', '3.2.1', true, false])
    const mine = join(home, '.emboss')
    assert.match(readFileSync(join(mine, 'run', 'token'), 'utf8'), /^[\da-f]{64}$/, 'its data is in the friend\'s home folder')
    assert.ok(!existsSync(join(app, 'data')))
    assert.ok(existsSync(join(home, 'Emboss designs')))
    assert.equal(readFileSync(join(mine, 'edge-profile', 'Default', 'kept'), 'utf8'), 'mine', 'earlier settings are taken over')
    assert.ok(!existsSync(join(mine, 'edge-profile', 'Default', 'Cache')))
    assert.ok(existsSync(join(earlier, 'edge-profile', 'Default', 'Cache')), 'and stay where they were')
    const checked = node(join(app, 'mcp.mjs'), '--check')
    assert.equal(checked.stdout.trim(), 'Emboss answers, with 3 tools.', checked.stderr)
    const ended = node(join(app, 'mcp.mjs'), '--quit')
    assert.equal(ended.status, 0, ended.stderr)
  } finally {
    open('--stop')
    await sleep(300)
  }
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`))
})
