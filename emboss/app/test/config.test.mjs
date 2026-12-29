// The data folder's privacy, on made-up folders:  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const root = mkdtempSync(join(tmpdir(), 'emboss-config-test-'))
const configFile = join(root, 'config.json')
writeFileSync(configFile, JSON.stringify({ repo: '.', appPort: 4001, mcpPort: 4002, designs: 'designs' }))
after(() => rmSync(root, { recursive: true, force: true }))

/** Runs `ensureDataDir` for `data` as a start does, where Windows' icacls works or is missing. */
function ensure(data, { icacls = true } = {}) {
  const module = new URL('../lib/config.mjs', import.meta.url).href
  const code = `const { ensureDataDir } = await import(${JSON.stringify(module)})
    ${icacls ? '' : `process.env.SystemRoot = ${JSON.stringify(join(root, 'nowhere'))}`}
    ensureDataDir()`
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, EMBOSS_CONFIG: configFile, EMBOSS_DATA: data },
    encoding: 'utf8',
    windowsHide: true
  })
}

/** Whether the folder takes no access from the one it is in. */
function isPrivate(folder) {
  const { stdout, status } = spawnSync('icacls', [folder], { encoding: 'utf8', windowsHide: true })
  assert.equal(status, 0)
  return !stdout.includes('(I)')
}

const onWindows = { skip: process.platform !== 'win32' }

test('a data folder that could not be made private is not used, and the next start tries again', onWindows, () => {
  const data = join(root, 'data')
  for (let start = 0; start < 2; start++) {
    const failed = ensure(data, { icacls: false })
    assert.notEqual(failed.status, 0)
    assert.match(failed.stderr, /Could not make the data folder private/)
    assert.ok(!existsSync(join(data, 'run')))
  }
  assert.equal(ensure(data).status, 0)
  assert.ok(isPrivate(data))
  assert.deepEqual(readdirSync(data).sort(), ['builds', 'logs', 'run'])
})

test('a data folder in use keeps what it holds and its access', onWindows, () => {
  const data = join(root, 'used')
  mkdirSync(data)
  writeFileSync(join(data, 'mine.txt'), 'kept')
  assert.equal(ensure(data, { icacls: false }).status, 0)
  assert.equal(readFileSync(join(data, 'mine.txt'), 'utf8'), 'kept')
  assert.ok(!isPrivate(data))
})
