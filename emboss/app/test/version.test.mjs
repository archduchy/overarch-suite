// The version number: which builds say it, and what going back does to it.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FAKE_CONNECTOR } from './fake-mcp.mjs'

const APP = resolve(fileURLToPath(import.meta.url), '..', '..')
const root = mkdtempSync(join(tmpdir(), 'emboss-version-test-'))
const data = join(root, 'data')
const env = { ...process.env, EMBOSS_CONFIG: join(root, 'config.json'), EMBOSS_DATA: data }
writeFileSync(join(root, 'config.json'), JSON.stringify({ repo: '.', appPort: 4001, mcpPort: 4002 }))
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))

const run = (...args) => spawnSync(process.execPath, args, { env, encoding: 'utf8', windowsHide: true })
const back = () => run(join(APP, 'build.mjs'), '--back')
const shown = () => JSON.parse(readFileSync(join(root, 'version.json'), 'utf8')).version
const inUse = () => JSON.parse(readFileSync(join(data, 'builds', 'current.json'), 'utf8')).id

function makeBuild(id, record) {
  mkdirSync(join(data, 'builds', id, 'web'), { recursive: true })
  writeFileSync(join(data, 'builds', id, 'web', 'index.html'), '')
  writeFileSync(join(data, 'builds', id, 'build.json'), JSON.stringify({ id, ...record }))
}

test('going back brings the version of that build, and going forward the newer one', () => {
  makeBuild('new', { version: '1.1.0' })
  makeBuild('old', { version: '1.0.0' })
  makeBuild('older', {})
  writeFileSync(join(root, 'version.json'), '{ "version": "1.1.0" }\n')
  for (const [previous, version] of [['old', '1.0.0'], ['older', '0.19.0']]) {
    writeFileSync(join(data, 'builds', 'current.json'), JSON.stringify({ id: 'new', previous }))
    const went = back()
    assert.equal(went.status, 0, went.stderr)
    assert.match(went.stdout, new RegExp(`${previous}, version ${version.replaceAll('.', '\\.')}`))
    assert.deepEqual([inUse(), shown()], [previous, version])
    assert.equal(back().status, 0)
    assert.deepEqual([inUse(), shown()], ['new', '1.1.0'])
  }
  assert.deepEqual(readdirSync(root).sort(), ['config.json', 'data', 'version.json'], 'nothing half-written is left')
})

test('with no build to go back to, the number stays', () => {
  writeFileSync(join(data, 'builds', 'current.json'), JSON.stringify({ id: 'new', previous: 'gone' }))
  assert.equal(back().status, 1)
  assert.deepEqual([inUse(), shown()], ['new', '1.1.0'])
})

test('a number that is none stops a build before it starts', async () => {
  const check = `import(${JSON.stringify(new URL('../lib/version.mjs', import.meta.url).href)}).then((m) => console.log(m.readVersion()))`
  for (const version of ['1.0', 'v1.0.0', '1.0.0-beta', 7]) {
    writeFileSync(join(root, 'version.json'), JSON.stringify({ version }))
    assert.match(run('-e', check).stderr, /must be three numbers/, String(version))
  }
  writeFileSync(join(root, 'version.json'), '{ "version": "10.2.30" }')
  assert.equal(run('-e', check).stdout.trim(), '10.2.30')
})

test('a connector that says another version than its build is refused', () => {
  const folder = join(root, 'data', 'connector')
  mkdirSync(folder)
  const checks = (health, hello) => {
    writeFileSync(
      join(folder, 'server.mjs'),
      FAKE_CONNECTOR.replace("{ status:", `{ version: '${health}', status:`).replace("version: '1'", `version: '${hello}'`)
    )
    return run(join(APP, 'lib', 'check-mcp.mjs'), folder, '1.0.0').stderr
  }
  assert.match(checks('0.19.0-beta.2', '1.0.0'), /says version 0\.19\.0-beta\.2 instead of 1\.0\.0/)
  assert.match(checks('1.0.0', '0.19.0-beta.2'), /told version 0\.19\.0-beta\.2 instead of 1\.0\.0/)
  assert.match(checks('1.0.0', '1.0.0'), /does not list render/, 'the version is fine, so it goes on to the tools')
})
