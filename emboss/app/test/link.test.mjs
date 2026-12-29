// Links to boards: what counts as one, and that a window gets each once.  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { createLinkBox, isJoinLink } from '../lib/link.mjs'
import { readArguments } from '../lib/open.mjs'
import { hostileLinks, makeLink } from './hostile.mjs'

test('only a complete link is one', () => {
  for (let i = 0; i < 500; i++) assert.ok(isJoinLink(makeLink()))
  assert.equal(makeLink().length, 126)
  for (const link of hostileLinks()) assert.ok(!isJoinLink(link), JSON.stringify(link.slice(0, 200)))
  for (const value of [null, undefined, 1, {}, [makeLink()], { toString: makeLink }]) assert.ok(!isJoinLink(value))
})

test('the program and the scripts hold the same pattern', () => {
  const script = readFileSync(new URL('../lib/link.mjs', import.meta.url), 'utf8')
  const program = readFileSync(new URL('../launcher/Launcher.cs', import.meta.url), 'utf8')
  const ours = /\/\^(emboss:.*)\$\//.exec(script)[1].replaceAll('\\/', '/')
  const theirs = /new Regex\(\s*"\\\\A(.*?)"\s*\+\s*"(.*?)\\\\z"/s.exec(program)
  assert.equal((theirs[1] + theirs[2]).replaceAll('\\\\', '\\'), ours)
})

test('the opener takes its own options and one link, and nothing beside them', () => {
  const link = makeLink()
  assert.deepEqual(readArguments([]), { option: '' })
  assert.deepEqual(readArguments(['--window']), { option: '--window' })
  assert.deepEqual(readArguments([link]), { option: '--link', link })
  assert.deepEqual(readArguments(['--link-stdin']), { option: '', stdin: true })
  assert.deepEqual(readArguments(['--window', '--link-stdin']), { option: '--window', stdin: true })
  const refused = [
    [link, '--window'], ['--window', link], [link, link], ['--link', link], ['--stop', '--window'], ['--other'],
    ['--link-stdin', '--window'], ['--window', '--link-stdin', link], ['--window --link-stdin'], ['', ''],
    ...hostileLinks().filter(Boolean).map((text) => [text])
  ]
  for (const args of refused) assert.equal(readArguments(args), null, JSON.stringify(args).slice(0, 200))
})

test('a link is handed over once, the newest wins, and it does not wait long', () => {
  let time = 1_000
  const box = createLinkBox(() => time)
  const [first, second] = [makeLink(), makeLink()]
  assert.equal(box.take(), null)
  assert.ok(box.offer(first))
  assert.ok(box.offer(second))
  assert.ok(!box.offer(`${first} `), 'a bad one changes nothing')
  assert.ok(box.waiting())
  assert.equal(box.take(), second)
  assert.equal(box.take(), null)
  assert.ok(!box.waiting())
  box.offer(first)
  time += 119_999
  assert.ok(box.waiting())
  time += 1
  assert.ok(!box.waiting())
  assert.equal(box.take(), null)
})
