import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

import { SceneGraph } from '@open-pencil/scene-graph'

import { startServer, type ServerHandle } from '#mcp/server'

import { connectMockBrowser, type MockBrowser } from '../helpers/server'

const TOKEN = 'chosen-folders-token'
const auth = { authorization: `Bearer ${TOKEN}` }

let base: string
let designs: string
let server: ServerHandle
let browser: MockBrowser
let remembered: string[]
let clients: Client[]

/** A folder in the test's own one. */
async function folder(name: string): Promise<string> {
  await mkdir(join(base, name))
  return join(base, name)
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'op-chosen-')))
  designs = await folder('designs')
  remembered = []
  clients = []
  server = await startServer({
    httpPort: 0,
    withTcp: true,
    socketPath: null,
    authToken: TOKEN,
    mcpRoots: [designs],
    chosenFolders: {
      project: true,
      howToAdd: 'Ask the owner.',
      places: { env: {}, home: join(base, 'home') }
    },
    rememberFile: (path) => void remembered.push(path)
  })
  browser = await connectMockBrowser(server.httpPort, new SceneGraph(), TOKEN)
})

afterEach(async () => {
  for (const client of clients) await client.close()
  browser.close()
  await server.close()
  await rm(base, { recursive: true })
})

/** A session whose connector was started in `project`, as the header of its first request says. */
async function session(project?: string) {
  const client = new Client({ name: 'test-client', version: '0.0.0' })
  const headers = {
    ...auth,
    ...(project && { 'x-emboss-project': encodeURIComponent(project) })
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.httpPort}/mcp`), {
      requestInit: { headers }
    })
  )
  clients.push(client)
  return async (name: string, args: Record<string, unknown>) => {
    const { isError, content } = await client.callTool({ name, arguments: args })
    return { failed: isError === true, text: JSON.stringify(content) }
  }
}

const served = (path: string, init: RequestInit = {}) =>
  fetch(
    `http://127.0.0.1:${server.httpPort}/files/${path.split(/[\\/]/).map(encodeURIComponent).join('/')}`,
    { ...init, headers: auth }
  )

describe('the folder a session was started in', () => {
  test('is that session’s alone', async () => {
    const [one, two] = [await folder('héro →'), await folder('two')]
    const [first, second, other] = [await session(one), await session(two), await session()]

    await writeFile(join(one, 'icon.svg'), '<svg viewBox="0 0 4 4"><path d="M0 0h4v4z"/></svg>')
    const imported = await first('import_svg', { svg_path: join(one, 'icon.svg') })
    expect(imported.failed, imported.text).toBe(false)
    const file = join(one, 'out/page.svg')
    const written = await first('export_svg', { path: file })
    expect(written.failed, written.text).toBe(false)
    expect(await readFile(file, 'utf8')).toContain('<svg')

    for (const call of [second, other]) {
      const refused = await call('export_svg', { path: join(one, 'theirs.svg') })
      expect(refused.failed).toBe(true)
      expect(refused.text).toContain('outside the allowed roots')
      expect(refused.text).toContain('Ask the owner.')
    }
  })

  test('cannot be named by a tool call', async () => {
    const one = await folder('one')
    const call = await session()
    for (const key of ['project', 'x-emboss-project', 'folders']) {
      const args = { path: join(one, 'a.svg'), [key]: one }
      expect((await call('export_svg', args)).failed).toBe(true)
    }
  })

  test('is not the home folder: the session works without, and hears why', async () => {
    const call = await session(await folder('home'))
    expect((await call('export_svg', { path: 'page.svg' })).text).not.toContain('outside')
    const refused = await call('export_svg', { path: join(homedir(), 'page.svg') })
    expect(refused.text).toContain('whole home folder')
  })

  test('opens to the app only the documents a call names', async () => {
    const one = await folder('one')
    const [plan, beside] = [join(one, 'plan.fig'), join(one, 'beside.fig')]
    await writeFile(plan, 'plan')
    await writeFile(beside, 'beside')
    expect((await served(plan)).status).toBe(400)

    const call = await session(one)
    expect((await call('open_document', { path: plan })).failed).toBe(false)
    expect(await (await served(plan)).text()).toBe('plan')
    expect((await served(plan, { method: 'PUT', body: 'edited' })).status).toBe(200)
    expect((await served(beside)).status).toBe(400)
    expect((await served(beside, { method: 'PUT', body: 'edited' })).status).toBe(400)
    expect(await readFile(beside, 'utf8')).toBe('beside')

    // A new one can be made, in a folder still to be made.
    const made = join(one, 'new/made.fig')
    expect((await call('save_document', { path: made })).failed).toBe(false)
    expect((await served(made, { method: 'PUT', body: 'made' })).status).toBe(200)
    // Whoever started the server hears of them, but not of the roots' own.
    await call('save_document', { path: 'usual.fig' })
    expect(remembered).toEqual([plan, made])
  })
})
