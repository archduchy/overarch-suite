// Files Emboss is started with: which count, and that a window gets each once.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { createGivenFiles, findGiven } from '../lib/given.mjs'
import { readArguments } from '../lib/open.mjs'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'emboss-test-')))
after(() => rmSync(root, { recursive: true, force: true }))
const make = (name) => {
  writeFileSync(join(root, name), name)
  return join(root, name)
}
const [first, second] = [make('Pläne 1.fig'), make('second.fig')]
mkdirSync(join(root, 'folder.fig'))
const store = join(root, 'given-files.json')

test('only a file that is there counts, by its one true path', () => {
  assert.equal(findGiven(first), first)
  assert.equal(findGiven(join(root, 'folder.fig', '..', 'second.fig')), second)
  if (process.platform === 'win32') assert.equal(findGiven(second.toUpperCase()), second)
  for (const no of ['second.fig', '', null, 7, [second], join(root, 'gone.fig'), join(root, 'folder.fig'), `${second}\0`]) {
    assert.equal(findGiven(no), null, JSON.stringify(no))
  }
})

test('the opener takes files alone or after --window, and nothing beside them', () => {
  assert.deepEqual(readArguments(['--file', first]), { option: '', files: [first] })
  assert.deepEqual(readArguments(['--window', '--file', first, '--file', second]), { option: '--window', files: [first, second] })
  const refused = [
    ['--file'], ['--window', '--file'], [first], ['--window', first], ['--file', first, '--window'],
    ['--file', first, second], ['--hidden', '--file', first], ['--file', first, '--link-stdin']
  ]
  for (const args of refused) assert.equal(readArguments(args), null, JSON.stringify(args))
})

test('files are handed over once, not long after, and stay known after a restart', () => {
  let time = 1_000
  const given = createGivenFiles(store, () => time)
  assert.ok(!given.has(first))
  for (const bad of [undefined, [], 'x', [join(root, 'gone.fig')], [first, null], new Array(101).fill(first)]) {
    assert.ok(!given.offer(bad))
  }
  assert.ok(!given.waiting() && !given.has(first), 'nothing refused is kept')
  assert.ok(given.offer([first]))
  assert.ok(given.offer([second, first]))
  assert.deepEqual([given.waiting(), given.take(), given.take(), given.waiting()], [true, [first, second], [], false])
  given.offer([second])
  time += 120_000
  assert.deepEqual([given.waiting(), given.take()], [false, []])

  const later = createGivenFiles(store)
  assert.ok(later.has(first) && later.has(second) && !later.has(join(root, 'other.fig')) && !later.waiting())
  assert.deepEqual(JSON.parse(readFileSync(store, 'utf8')), [second, first])
  writeFileSync(store, '{broken')
  assert.ok(!createGivenFiles(store).has(first))
})
