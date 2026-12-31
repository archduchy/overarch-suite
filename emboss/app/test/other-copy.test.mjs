// Which program on Emboss's port may be told to end itself, by running what it names.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { StartError } from '../lib/errors.mjs'

const root = mkdtempSync(join(tmpdir(), 'emboss-test-'))
writeFileSync(join(root, 'config.json'), '{"appPort":4001,"mcpPort":4002}')
process.env.EMBOSS_CONFIG = join(root, 'config.json')
const { otherCopyOf, programIn, quitOtherCopy } = await import('../lib/other-copy.mjs')
const folder = join(root, 'older')
const ran = join(folder, 'ran')
mkdirSync(folder)
writeFileSync(join(folder, 'mcp.mjs'), `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(ran)}, '')`)
after(() => rmSync(root, { recursive: true, force: true }))

const program = { node: process.execPath, line: `node "${join(folder, 'lib', 'server.mjs')}"`, mine: true, elevated: false }

test('a copy that this account runs is found', () => {
  assert.deepEqual(otherCopyOf(program), { folder, node: process.execPath, elevated: false })
  assert.equal(otherCopyOf({ ...program, line: 'node "C:\\x\\server.mjs"' }), null)
  assert.equal(otherCopyOf(null), null)
})

test('an answer of Windows that cannot be read is told in words', () => {
  assert.deepEqual(programIn(JSON.stringify(program), 4001), program)
  assert.equal(programIn('\r\n', 4001), null)
  assert.equal(programIn(null, 4001), null)
  assert.throws(() => programIn('WARNING: {"node":', 4001), (error) => {
    assert.ok(error instanceof StartError)
    assert.match(error.message, /uses port 4001/)
    return true
  })
})

test('one of another account is not', () => {
  assert.equal(otherCopyOf({ ...program, mine: false }), null)
  assert.equal(otherCopyOf({ ...program, mine: undefined }), null)
})

test('nothing it names is run with administrator rights', async () => {
  const { existsSync } = await import('node:fs')
  assert.match(quitOtherCopy(otherCopyOf({ ...program, elevated: true })), /administrator/)
  assert.equal(existsSync(ran), false)
  assert.equal(quitOtherCopy(otherCopyOf(program)), null)
  assert.equal(existsSync(ran), true)
})
