import { afterEach, describe, expect, test } from 'bun:test'
import { readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { fromUint8Array } from 'js-base64'
import * as v from 'valibot'

import { renderJSX } from '@open-pencil/core/design-jsx'
import { FigmaAPI } from '@open-pencil/core/figma-api'
import { ALL_TOOLS, OPEN_EDITOR_TOOLS } from '@open-pencil/core/tools'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { PathConsent } from '#mcp/consent'

import {
  closeToolServers,
  toolServer,
  type AppAnswer,
  type ToolResult
} from '../helpers/tool-server'

/** The tools the MCP server adds beside the design tools, which answer without a document. */
const MCP_ONLY_TOOLS = [
  'list_documents',
  'list_recent_documents',
  'get_settings',
  'update_settings',
  'get_authoring_reference',
  'get_codegen_prompt'
]

afterEach(closeToolServers)

describe('agent names', () => {
  test('every tool takes agent_name, so an agent can pass its name with every call', async () => {
    const { call, documentArgs, listTools } = await toolServer({
      list_recent_documents: { files: [] }
    })
    const tools = await listTools()
    expect(tools.filter((tool) => !tool.args.includes('agent_name'))).toEqual([])
    // A strict schema refuses a key it does not list, so each of these must also take it.
    for (const name of MCP_ONLY_TOOLS) {
      const args = name === 'update_settings' ? { settings: {} } : {}
      const result = await call(name, { ...args, agent_name: 'Reviewer' })
      expect({ name, isError: result.isError ?? false }).toEqual({ name, isError: false })
    }
    // A document the agent brings to the front shows it under its name.
    await call('activate_document', { document_id: 'doc-1', agent_name: 'Reviewer' })
    expect(documentArgs.at(-1)).toMatchObject({ agent: { name: 'Reviewer' } })
  })
})

describe('what the app has an agent hear', () => {
  test('comes once, beside the answer of whichever tool, a refused one included', async () => {
    const { beside, call } = await toolServer({ get_node: { id: '1:2' } })
    const texts = async (name: string, args = {}) =>
      (await call(name, args)).content.map(({ text }) => text)
    beside.push({ notice: 'Emboss started again.' })
    expect(await texts('get_node', { id: '1:2' })).toEqual([
      expect.stringContaining('1:2'),
      'Emboss started again.'
    ])
    expect(await texts('get_node', { id: '1:2' })).toHaveLength(1)
    beside.push({ ok: false, error: 'No settings', notice: 'Again.' })
    expect(await texts('get_settings')).toEqual([expect.stringContaining('No settings'), 'Again.'])
  })
})

describe('tools of one document kind', () => {
  test('are listed while such a document is open, or always for a client that lists once', async () => {
    const design = await (await toolServer({})).list()
    expect(design).toContain('get_prototype')
    expect(design).not.toContain('get_deck')
    const every = await (await toolServer({}, { open: [], listEveryKind: true })).list()
    expect(every).toContain('get_prototype')
    expect(every).toContain('get_deck')
  })

  test('tools for an open editor are listed beside the others', async () => {
    const names = await (await toolServer({})).list()
    for (const { name } of OPEN_EDITOR_TOOLS) expect(names).toContain(name)
    expect(new Set(names).size).toBe(names.length)
  })
})

const zigzag = `M0 0${Array.from({ length: 64 }, (_, i) => ` L${(i + 1) * 3} ${(i % 2) * 20}`).join('')}`
const node = { id: '0:1', name: 'Vector', type: 'VECTOR' }

test('a tool that refuses counts as failed, and what else it says arrives', async () => {
  const refusal = { error: 'Line 2 matches nothing', applied: 1 }
  const { call } = await toolServer({
    apply_patch: refusal,
    describe: { nodes: [{ error: 'gone' }] }
  })
  const refused = await call('apply_patch', { patch: 'x' })
  expect(refused.isError).toBe(true)
  expect(JSON.parse(refused.content[0].text ?? '')).toEqual(refusal)
  expect((await call('describe', { id: '0:1' })).isError).toBeFalsy()
})

describe('MCP tool file output', () => {
  test("a tool's own path data is never taken for a file", async () => {
    const { root, call } = await toolServer({ create_vector: node, set_path: node })
    const created = await call('create_vector', { x: 0, y: 0, path: zigzag })
    expect(created.isError).toBeFalsy()
    expect(created.content[0].text).toContain('"VECTOR"')
    const network = JSON.stringify({
      vertices: Array.from({ length: 40 }, (_, i) => ({ x: i, y: i % 2 })),
      segments: Array.from({ length: 39 }, (_, i) => ({ start: i, end: i + 1 }))
    })
    expect((await call('set_path', { id: '0:1', path: network })).isError).toBeFalsy()
    expect(await readdir(root)).toEqual([])
  })

  test('export_pdf writes its file, and without a path returns base64 text', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.3 test')
    const result = { mimeType: 'application/pdf', base64: fromUint8Array(pdf), byteLength: 13 }
    const { root, call } = await toolServer({ export_pdf: result })

    const written = await call('export_pdf', { path: 'out/doc.pdf' })
    expect(written.isError).toBeFalsy()
    expect(new Uint8Array(await readFile(join(root, 'out/doc.pdf')))).toEqual(pdf)

    const inline = await call('export_pdf', {})
    expect(inline.content[0].type).toBe('text')
    expect(inline.content[0].text).toContain(result.base64)
  })
})

describe('MCP get_jsx', () => {
  const tiles = 220

  function board() {
    const graph = new SceneGraph()
    const figma = new FigmaAPI(graph)
    const frame = graph.createNode('FRAME', figma.currentPageId, { name: 'Board', width: 800 })
    for (let index = 0; index < tiles; index++) {
      graph.createNode('RECTANGLE', frame.id, {
        name: `Tile ${index}`,
        x: (index % 20) * 40,
        y: Math.floor(index / 20) * 40,
        width: 32,
        height: 32
      })
    }
    const getJSX = expectDefined(
      ALL_TOOLS.find((tool) => tool.name === 'get_jsx'),
      'get_jsx'
    )
    const app = (args: Record<string, unknown>) => getJSX.execute(figma, args)
    return { id: frame.id, app }
  }

  async function coreNote(app: AppAnswer, id: string) {
    return v.parse(v.object({ note: v.string() }), await app({ id })).note
  }

  function parsed(result: ToolResult): Record<string, unknown> {
    return v.parse(
      v.pipe(v.string(), v.parseJson(), v.record(v.string(), v.unknown())),
      result.content[0].text
    )
  }

  test('with a root, a path gets the complete JSX written to the file', async () => {
    const { id, app } = board()
    const { root, call } = await toolServer({ get_jsx: app })

    const written = await call('get_jsx', { id, path: 'board.jsx' })
    expect(written.isError).toBeFalsy()
    const jsx = await readFile(join(root, 'board.jsx'), 'utf8')
    expect(jsx.length).toBeGreaterThan(12_000)
    expect(parsed(written)).toMatchObject({ byteLength: jsx.length })
    const [rendered] = await renderJSX(new SceneGraph(), jsx)
    expect(rendered.childIds).toHaveLength(tiles)
  })

  test('with a root, inline JSX stays outlined and says how to get all of it', async () => {
    const { id, app } = board()
    const { call } = await toolServer({ get_jsx: app })

    const result = parsed(await call('get_jsx', { id }))
    const note = await coreNote(app, id)
    expect(String(result.jsx)).toContain('keepChildren')
    expect(result.truncated).toBe(true)
    expect(String(result.note)).toStartWith(note)
    expect(String(result.note).length).toBeGreaterThan(note.length)
  })

  test('without a root, a path is dropped and the JSX stays outlined, with no promise of a file', async () => {
    const { id, app } = board()
    const { sent, call } = await toolServer({ get_jsx: app }, { withRoot: false })

    const result = parsed(await call('get_jsx', { id, path: 'board.jsx' }))
    expect(sent).toEqual([{ id }])
    expect(String(result.jsx)).toContain('keepChildren')
    expect(result.truncated).toBe(true)
    expect(result.note).toBe(await coreNote(app, id))
  })

  test('refuses an empty path, as Core does', async () => {
    const { id, app } = board()
    const { sent, call } = await toolServer({ get_jsx: app })

    expect((await call('get_jsx', { id, path: '' })).isError).toBe(true)
    expect(sent).toEqual([])
  })
})

describe('MCP path consent', () => {
  /** A consent that allows everything and keeps what it was asked. */
  function recording() {
    const asked: Parameters<PathConsent>[0][] = []
    const consent: PathConsent = async (request) => {
      asked.push(request)
    }
    return { asked, consent }
  }

  const refuse: PathConsent = async (request) => {
    throw new Error(`refused ${request.path}`)
  }

  test('document tools ask to write the canonical path before the app gets the command', async () => {
    const { asked, consent } = recording()
    const { root, commands, call } = await toolServer({}, { pathConsent: consent })
    await writeFile(join(root, 'open.fig'), '')
    const canonical = (name: string) => realpath(root).then((real) => join(real, name))

    expect((await call('open_document', { path: 'open.fig' })).isError).toBeFalsy()
    expect((await call('save_document', { path: 'saved.fig' })).isError).toBeFalsy()
    expect((await call('create_document', { path: 'new.fig' })).isError).toBeFalsy()
    const closed = await call('close_document', { unsaved: 'save', path: 'closed.fig' })
    expect(closed.isError).toBeFalsy()

    expect(asked).toEqual([
      { tool: 'open_document', access: 'write', path: await canonical('open.fig'), client: 'test' },
      {
        tool: 'save_document',
        access: 'write',
        path: await canonical('saved.fig'),
        client: 'test'
      },
      {
        tool: 'create_document',
        access: 'write',
        path: await canonical('new.fig'),
        client: 'test'
      },
      {
        tool: 'close_document',
        access: 'write',
        path: await canonical('closed.fig'),
        client: 'test'
      }
    ])
    expect(commands).toEqual([
      'open_document',
      'save_document',
      'create_document',
      'close_document'
    ])
  })

  test('saves answer with the damaged values the file could not keep, if there are any', async () => {
    const left_out = { count: 1, message: 'Saved, but', values: [{ layer: 'A', field: 'fills' }] }
    const damaged = await toolServer({
      save_document: { saved: true, left_out },
      close_document: { closed: true, left_out }
    })
    const answer = async (name: string, args: Record<string, unknown>) =>
      JSON.parse((await damaged.call(name, args)).content[0].text ?? '')
    expect(await answer('save_document', {})).toEqual({ saved: true, left_out })
    expect(await answer('close_document', { unsaved: 'save' })).toEqual({ closed: true, left_out })

    const sound = await toolServer({ save_document: { saved: true } })
    const saved = await sound.call('save_document', {})
    expect(JSON.parse(saved.content[0].text ?? '')).toEqual({ saved: true })
  })

  test('document tools without a path ask nothing', async () => {
    const { asked, consent } = recording()
    const { commands, call } = await toolServer({}, { pathConsent: consent })

    expect((await call('save_document', {})).isError).toBeFalsy()
    expect((await call('create_document', {})).isError).toBeFalsy()
    expect((await call('close_document', { unsaved: 'discard' })).isError).toBeFalsy()
    expect(asked).toEqual([])
    expect(commands).toEqual(['save_document', 'create_document', 'close_document'])
  })

  test('a file input asks to read it, and a file output asks to write it', async () => {
    const { asked, consent } = recording()
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const pdf = { mimeType: 'application/pdf', base64: fromUint8Array(png), byteLength: 8 }
    const { root, call } = await toolServer(
      { set_image_fill: { id: '0:1' }, export_pdf: pdf },
      { pathConsent: consent }
    )
    await writeFile(join(root, 'photo.png'), png)
    const real = await realpath(root)

    expect(
      (await call('set_image_fill', { id: '0:1', image_path: 'photo.png' })).isError
    ).toBeFalsy()
    expect((await call('export_pdf', { path: 'doc.pdf' })).isError).toBeFalsy()
    expect(asked).toEqual([
      { tool: 'set_image_fill', access: 'read', path: join(real, 'photo.png'), client: 'test' },
      {
        tool: 'export_pdf',
        access: 'write',
        path: join(real, 'doc.pdf'),
        client: 'test',
        // What the export wrote, which the app checks the file's name against.
        mimeType: 'application/pdf'
      }
    ])
  })

  test('a file replaced while it is asked about is not read', async () => {
    let root = ''
    const swap: PathConsent = async () => {
      await writeFile(join(root, 'other.png'), 'other')
      await rename(join(root, 'other.png'), join(root, 'photo.png'))
    }
    const started = await toolServer({ set_image_fill: { id: '0:1' } }, { pathConsent: swap })
    root = started.root
    await writeFile(join(root, 'photo.png'), 'approved')

    const result = await started.call('set_image_fill', { id: '0:1', image_path: 'photo.png' })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('changed while it was asked about')
    expect(started.commands).toEqual([])
  })

  test('a refused document path never reaches the app', async () => {
    const { root, commands, call } = await toolServer({}, { pathConsent: refuse })
    await writeFile(join(root, 'open.fig'), '')

    for (const [name, args] of [
      ['open_document', { path: 'open.fig' }],
      ['save_document', { path: 'saved.fig' }],
      ['create_document', { path: 'new.fig' }],
      ['close_document', { unsaved: 'save', path: 'closed.fig' }]
    ] as const) {
      const result = await call(name, args)
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('refused')
    }
    expect(commands).toEqual([])
  })

  test('a refused file input never reaches the app, and a refused output is not written', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const pdf = { mimeType: 'application/pdf', base64: fromUint8Array(png), byteLength: 8 }
    const { root, sent, call } = await toolServer(
      { set_image_fill: { id: '0:1' }, export_pdf: pdf },
      { pathConsent: refuse }
    )
    await writeFile(join(root, 'photo.png'), png)

    const filled = await call('set_image_fill', { id: '0:1', image_path: 'photo.png' })
    expect(filled.isError).toBe(true)
    expect(sent).toEqual([])

    expect((await call('export_pdf', { path: 'doc.pdf' })).isError).toBe(true)
    expect(await readdir(root)).toEqual(['photo.png'])
  })
})

describe('tools for a kind of document', () => {
  test('create_document asks the app for the kind of document named', async () => {
    const { documentArgs, call } = await toolServer({})
    expect((await call('create_document', { kind: 'board' })).isError).toBeFalsy()
    expect(documentArgs.at(-1)).toMatchObject({ kind: 'board' })
    expect((await call('create_document', { kind: 'poster' })).isError).toBe(true)
  })

  test('create_document names a document that has no file yet', async () => {
    const { documentArgs, call } = await toolServer({})
    expect((await call('create_document', { name: 'Shop' })).isError).toBeFalsy()
    expect(documentArgs.at(-1)).toMatchObject({ name: 'Shop' })
    const both = await call('create_document', { name: 'Shop', path: 'shop.fig' })
    expect(both.isError).toBe(true)
    expect(both.content[0].text).toContain('named after its file')
    expect((await call('create_document', { name: ' ' })).isError).toBe(true)
  })

  test('the slide tools are listed only once a deck is open', async () => {
    const open = ['design']
    const { call, list } = await toolServer({}, { open })
    await call('list_documents', {})
    expect(await list()).not.toContain('get_deck')
    open.push('slides')
    await call('list_documents', {})
    expect(await list()).toContain('get_deck')
    open.splice(0, open.length, 'board')
    await call('list_documents', {})
    expect(await list()).not.toContain('get_deck')
  })
})
