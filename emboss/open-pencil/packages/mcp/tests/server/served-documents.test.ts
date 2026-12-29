import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Hono } from 'hono'
import * as v from 'valibot'

import { registerFileRoutes } from '#mcp/server/files'
import { FILE_MODIFIED_HEADER, FILE_PATH_HEADER } from '#mcp/server/served-document'

const answerSchema = v.object({
  reason: v.optional(v.string()),
  modified: v.optional(v.number())
})

let root: string
let app: Hono

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'served-documents-'))
  app = new Hono()
  registerFileRoutes(app, { root: [root] })
})

afterEach(() => rm(root, { recursive: true, force: true }))

const urlOf = (path: string) =>
  `http://mcp.test/files/${path.split(/[\\/]/).map(encodeURIComponent).join('/')}`

async function save(path: string, body: string, expected?: number | string) {
  const headers: Record<string, string> = {}
  if (expected !== undefined) headers[FILE_MODIFIED_HEADER] = String(expected)
  const response = await app.request(urlOf(path), { method: 'PUT', body, headers })
  return { status: response.status, ...v.parse(answerSchema, await response.json()) }
}

async function readModified(path: string, method = 'GET') {
  const response = await app.request(urlOf(path), { method })
  return { status: response.status, modified: Number(response.headers.get(FILE_MODIFIED_HEADER)) }
}

describe('a file the person gave the app', () => {
  test('is read and saved outside the roots, and nothing beside it', async () => {
    const outside = await realpath(await mkdtemp(join(tmpdir(), 'given-documents-')))
    try {
      const [given, beside] = [join(outside, 'plan.fig'), join(outside, 'other.fig')]
      await writeFile(given, 'one')
      await writeFile(beside, 'secret')
      app = new Hono()
      registerFileRoutes(app, { root: [root], given: (path) => path === given })

      const { status, modified } = await readModified(given)
      expect(status).toBe(200)
      expect(await save(given, 'two', modified)).toMatchObject({ status: 200 })
      expect(await readFile(given, 'utf8')).toBe('two')
      for (const path of [beside, outside, join(outside, 'x', '..', 'other.fig')]) {
        expect((await readModified(path)).status).toBe(400)
        expect((await save(path, 'edited')).status).toBe(400)
      }
      expect(await readFile(beside, 'utf8')).toBe('secret')
      // The roots stay what they were.
      expect((await save(join(root, 'plan.fig'), 'one')).status).toBe(200)

      await rm(given)
      expect((await readModified(given, 'HEAD')).status).toBe(404)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  test('is served where the app was given no folder at all', async () => {
    const path = join(await realpath(root), 'plan.fig')
    await writeFile(path, 'one')
    app = new Hono()
    registerFileRoutes(app, { root: null, given: (asked) => asked === path })
    expect((await readModified(path)).status).toBe(200)
    expect((await readModified(join(root, 'other.fig'))).status).toBe(400)
  })
})

describe('saving a document through /files', () => {
  test('answers with the time each save left the file at, which the next save names', async () => {
    const path = join(root, 'new', 'plan.fig')
    const first = await save(path, 'one')
    expect(first.modified).toBe((await stat(path)).mtimeMs)
    expect(await readModified(path)).toEqual({ status: 200, modified: Number(first.modified) })
    expect(await readModified(path, 'HEAD')).toEqual({
      status: 200,
      modified: Number(first.modified)
    })

    expect((await save(path, 'two', first.modified)).status).toBe(200)
    expect(await readFile(path, 'utf8')).toBe('two')
    expect(await readdir(join(root, 'new'))).toEqual(['plan.fig'])
  })

  test('names one file by one path, however it was asked for', async () => {
    const path = join(root, 'Pläne 1.fig')
    const pathOf = async (asked: string) => {
      const response = await app.request(urlOf(asked), { method: 'HEAD' })
      return decodeURIComponent(response.headers.get(FILE_PATH_HEADER) ?? '')
    }
    const real = join(await realpath(root), 'Pläne 1.fig')
    expect(await pathOf(path)).toBe(real)
    await writeFile(path, 'one')
    expect(await pathOf('Pläne 1.fig')).toBe(real)
    if (process.platform === 'win32') expect(await pathOf(path.toUpperCase())).toBe(real)
  })

  test('leaves a file alone that changed since the document read it', async () => {
    const path = join(root, 'plan.fig')
    await writeFile(path, 'mine')
    const { modified } = await readModified(path)
    await writeFile(path, 'theirs')
    await utimes(path, new Date(), new Date(modified + 5000))

    expect(await save(path, 'edited', modified)).toMatchObject({ status: 409, reason: 'changed' })
    expect(await readFile(path, 'utf8')).toBe('theirs')
    // Asked for outright, it is replaced.
    expect((await save(path, 'edited')).status).toBe(200)
    expect(await readFile(path, 'utf8')).toBe('edited')
  })

  test('does not bring back a file that is gone unless asked to', async () => {
    const path = join(root, 'plan.fig')
    await writeFile(path, 'mine')
    const { modified } = await readModified(path)
    await rm(path)

    expect((await readModified(path, 'HEAD')).status).toBe(404)
    expect(await save(path, 'edited', modified)).toMatchObject({ status: 409, reason: 'missing' })
    expect(await readdir(root)).toEqual([])
    expect((await save(path, 'edited')).status).toBe(200)
  })

  test('says a file is read-only, asked for outright or not', async () => {
    const path = join(root, 'plan.fig')
    await writeFile(path, 'mine')
    const { modified } = await readModified(path)
    await chmod(path, 0o444)
    try {
      for (const expected of [modified, undefined]) {
        const refused = await save(path, 'edited', expected)
        expect(refused).toMatchObject({ status: 409, reason: 'read-only' })
      }
      expect(await readFile(path, 'utf8')).toBe('mine')
      expect(await readdir(root)).toEqual(['plan.fig'])
    } finally {
      await chmod(path, 0o644)
    }
  })

  test('names a file that is not there', async () => {
    const response = await app.request(urlOf(join(root, 'gone.fig')))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: expect.stringMatching(/^There is no file at ".*gone\.fig"$/)
    })
    expect((await readModified(join(root, 'gone.fig'), 'HEAD')).status).toBe(404)
  })

  test('refuses a time it cannot read rather than saving unchecked', async () => {
    const path = join(root, 'plan.fig')
    await writeFile(path, 'mine')
    expect((await save(path, 'edited', 'soon')).status).toBe(400)
    expect(await readFile(path, 'utf8')).toBe('mine')
  })

  test('saves nothing outside the root', async () => {
    const outside = join(root, '..', 'served-documents-outside.fig')
    expect((await save(outside, 'edited')).status).toBe(400)
    await expect(stat(outside)).rejects.toThrow()
  })
})
