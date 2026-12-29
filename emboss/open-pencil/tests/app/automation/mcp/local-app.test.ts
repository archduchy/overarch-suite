import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { fetchStub } from '@open-pencil/test-support/fetch'

import { failureFromError } from '@/app/automation/mcp/failure'
import {
  claimEditor,
  IS_LOCAL_APP,
  localAppHeaders,
  openLocalAppSession,
  saysHidden
} from '@/app/automation/mcp/local-app'

describe('the local app', () => {
  test('is off in every other build', () => {
    expect(IS_LOCAL_APP).toBe(false)
  })

  test('hears from its cookie whether anybody can see it', () => {
    expect(saysHidden('other=1; emboss_editor=hidden')).toBe(true)
    expect(saysHidden('emboss_editor=window')).toBe(false)
    expect(saysHidden('')).toBe(false)
  })

  test('asks its own server for the token, with the tool settings', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetcher = fetchStub(async (input, init) => {
      calls.push({ url: String(input), init })
      return Response.json({ token: 'server-token', port: 7600 })
    })
    const session = await openLocalAppSession(
      { disabledTools: ['render'], scope: 'selection' },
      fetcher
    )
    expect(session).toEqual({ token: 'server-token', port: 7600 })
    // A path without an address: the token request cannot leave the page's own server.
    expect(calls.map((call) => call.url)).toEqual(['/__openpencil/app/session'])
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      disabledTools: ['render'],
      scope: 'selection'
    })
  })

  test('takes the entry and the Node.js its server names', async () => {
    const answer = { token: 'server-token', port: 7600, entry: 'X:\\mcp.mjs', node: 'X:\\node.exe' }
    const fetcher = fetchStub(async () => Response.json(answer))
    const configuration = { disabledTools: [], scope: 'document' as const }
    expect(await openLocalAppSession(configuration, fetcher)).toEqual(answer)
  })

  describe('as the one page that is the editor', () => {
    const kept = new Map<string, string>()
    let address = ''
    beforeEach(() => {
      kept.clear()
      address = 'http://127.0.0.1:1790/?emboss_page=its-key&open=a'
      Object.assign(globalThis, {
        window: {
          location: {
            get href() {
              return address
            }
          }
        },
        history: {
          state: null,
          replaceState: (_: unknown, __: string, url: URL) => (address = String(url))
        },
        sessionStorage: {
          getItem: (key: string) => kept.get(key) ?? null,
          setItem: (key: string, value: string) => void kept.set(key, value)
        }
      })
    })
    afterEach(() => {
      for (const name of ['window', 'history', 'sessionStorage'])
        Reflect.deleteProperty(globalThis, name)
    })

    /** What each request asked with, and answers of the server in turn; the last one stays. */
    function server(...answers: (() => Response)[]) {
      const asked: { page: string; key?: string }[] = []
      const fetcher = fetchStub(async (input, init) => {
        expect(String(input)).toBe('/__openpencil/app/claim')
        asked.push(JSON.parse(String(init?.body)))
        return (answers.length > 1 ? answers.shift() : answers[0])?.() ?? Response.error()
      })
      return { asked, fetcher }
    }
    const taken = () => new Response('taken', { status: 409 })

    test('shows the key it was opened with, also after a reload, and its pass from then on', async () => {
      const { asked, fetcher } = server(taken, () => Response.json({ pass: 'a-pass' }))
      expect(await claimEditor(fetcher)).toBe(true)
      expect(address).toBe('http://127.0.0.1:1790/?open=a')
      expect(asked).toHaveLength(2)
      expect(asked[0]).toEqual({ page: asked[1].page, key: 'its-key' })
      expect(asked[0].page).toMatch(/^[0-9a-f]{64}$/)
      expect(localAppHeaders()['X-Emboss-Page']).toBe('a-pass')

      const reloaded = server(() => Response.json({ pass: 'another' }))
      expect(await claimEditor(reloaded.fetcher)).toBe(true)
      expect(reloaded.asked[0].key).toBe('its-key')
      expect(reloaded.asked[0].page).not.toBe(asked[0].page)
    })

    test('stays empty while another page is the editor', async () => {
      const { asked, fetcher } = server(taken)
      expect(await claimEditor(fetcher, 300)).toBe(false)
      expect(asked.length).toBeGreaterThan(1)
    })

    test('runs without agents in a browser that the server does not know', async () => {
      const { fetcher } = server(() => new Response('Forbidden', { status: 403 }))
      expect(await claimEditor(fetcher)).toBe(true)
    })
  })

  test('is without Claude when its server has no such route, as in a copy for friends', async () => {
    const configuration = { disabledTools: [], scope: 'document' as const }
    const absent = fetchStub(async () => new Response('Not part of this copy', { status: 404 }))
    const failure = await openLocalAppSession(configuration, absent).catch(failureFromError)
    expect(failure).toEqual({ code: 'not-included' })
  })

  test('fails when the server refuses or answers something else', async () => {
    const configuration = { disabledTools: [], scope: 'document' as const }
    const refused = fetchStub(async () => new Response('Forbidden', { status: 403 }))
    await expect(openLocalAppSession(configuration, refused)).rejects.toThrow('403')
    const wrong = fetchStub(async () => Response.json({ token: '', port: 0 }))
    await expect(openLocalAppSession(configuration, wrong)).rejects.toThrow()
  })
})
