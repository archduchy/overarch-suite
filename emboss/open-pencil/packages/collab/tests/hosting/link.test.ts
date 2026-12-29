import { describe, expect, test } from 'bun:test'

import { findInviteLink, formatInviteLink, parseInviteLink } from '#collab/hosting/link'

const filled = (length: number, start: number) =>
  Uint8Array.from({ length }, (_, index) => (start + index * 7) % 256)
const invite = { room: filled(16, 3), secret: filled(32, 90), hostKeyHash: filled(32, 201) }
const link = formatInviteLink(invite)
const found = { kind: 'invite', invite } as const

describe('board links', () => {
  test('a link reads back as the invite it was made from, with the secrets behind #', () => {
    expect(link).toMatch(/^emboss:\/\/join\/1\/[\w-]{22}#[\w-]{43}\.[\w-]{43}$/)
    expect(parseInviteLink(link)).toEqual(found)
    // Windows hands a clicked link over with a lower-case scheme and sometimes a slash.
    expect(parseInviteLink(link.replace('emboss', 'EMBOSS').replace('#', '/#'))).toEqual(found)
  })

  test('strict reading takes a link and nothing around it', () => {
    for (const text of [`${link} `, `${link}\n`, `${link}?x=1`, `${link}" --flag`, `${link}a`]) {
      expect(parseInviteLink(text)).toEqual({ kind: 'damaged' })
    }
    for (const text of ['', ' ', ` ${link}`, 'https://example.com', 'openpencil://join?room=abc']) {
      expect(parseInviteLink(text)).toEqual({ kind: 'none' })
    }
  })

  test('a link is found in the message around it', () => {
    for (const text of [
      `Join my board: ${link}`,
      `<${link}>`,
      `"${link}".`,
      `(${link})`,
      `Hi!\r\n${link}\r\nSee you`,
      `emboss://join/ is how they start: ${link}, ok?`,
      `emboss://join/7/abc or ${link}`
    ]) {
      expect(findInviteLink(text)).toEqual(found)
    }
    expect(findInviteLink('nothing here')).toEqual({ kind: 'none' })
    expect(findInviteLink('x'.repeat(30_000) + link)).toEqual({ kind: 'none' })
  })

  test('the first of two links counts', () => {
    const other = formatInviteLink({ ...invite, room: filled(16, 77) })
    expect(findInviteLink(`${link} ${other}`)).toEqual(found)
  })

  test('links of other versions say so, whatever follows the version', () => {
    const newer = link.replace('/join/1/', '/join/2/')
    expect(parseInviteLink(newer)).toEqual({ kind: 'other-version', newer: true })
    expect(findInviteLink(`Join emboss://join/12/another-form!`)).toEqual({
      kind: 'other-version',
      newer: true
    })
    expect(parseInviteLink(link.replace('/join/1/', '/join/01/'))).toEqual({ kind: 'damaged' })
  })

  test('cut, lengthened, and altered links are damaged rather than guessed at', () => {
    for (let length = 'emboss://join/'.length; length < link.length; length++) {
      expect(parseInviteLink(link.slice(0, length))).toEqual({ kind: 'damaged' })
    }
    expect(findInviteLink(`${link}A`)).toEqual({ kind: 'damaged' })
    expect(findInviteLink(link.replace('.', ''))).toEqual({ kind: 'damaged' })
    // The last character of 32 encoded bytes has two unused bits; setting one is another spelling.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const respelled = link.slice(0, -1) + alphabet[alphabet.indexOf(link.at(-1) ?? '') + 1]
    expect(parseInviteLink(respelled)).toEqual({ kind: 'damaged' })
  })
})
