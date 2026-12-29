// Tickets and passes on their own:  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createTickets, holdsPass, isPageId, pagePass, passCookie, passedPage } from '../lib/guard.mjs'

test('a ticket works once, and not after two minutes', () => {
  let time = 0
  const tickets = createTickets(() => time)
  const [first, second, late] = [tickets.issue('window'), tickets.issue('hidden'), tickets.issue('window')]
  assert.match(first, /^[0-9a-f]{64}$/)
  assert.notEqual(first, second)
  assert.equal(tickets.redeem(first), 'window')
  assert.equal(tickets.redeem(first), null)
  time = 119_000
  assert.equal(tickets.redeem(second), 'hidden')
  time = 120_000
  assert.equal(tickets.redeem(late), null)
  assert.equal(tickets.redeem('0'.repeat(64)), null)
})

test('a page shows the pass it got, which no other page or token can', () => {
  const [mine, other] = ['a'.repeat(64), 'b'.repeat(64)]
  const page = '1f'.repeat(32)
  const pass = pagePass(mine, page)
  assert.equal(passedPage(mine, pass), page)
  assert.doesNotMatch(pass, new RegExp(mine))
  const wrong = [undefined, '', page, `${page}.`, pass.slice(0, -1), pass.replace('1f', '2f'), `${pass}x`, `.${pass.split('.')[1]}`]
  for (const given of wrong) assert.equal(passedPage(mine, given), null, given)
  assert.equal(passedPage(other, pass), null)
  for (const id of ['short', 'x'.repeat(65), 'a page id', null, 7]) assert.equal(isPageId(id), false, String(id))
})

test('a pass belongs to one token and does not contain it', () => {
  const [mine, other] = ['a'.repeat(64), 'b'.repeat(64)]
  const cookie = passCookie(mine, '/x/').split(';')[0]
  assert.equal(holdsPass({ cookie }, mine), true)
  assert.equal(holdsPass({ cookie }, other), false)
  assert.equal(holdsPass({}, mine), false)
  assert.doesNotMatch(cookie, new RegExp(mine))
})
