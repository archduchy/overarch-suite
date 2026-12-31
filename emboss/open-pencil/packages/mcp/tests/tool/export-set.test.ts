import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { headlessRenderNodes } from '@open-pencil/core/io/formats/raster'
import { ALL_TOOLS } from '@open-pencil/core/tools'
import { SceneGraph } from '@open-pencil/scene-graph'

import type { RPCJSONObject } from '#mcp/json'
import { exportSet, type ExportSetHost, safeFileName } from '#mcp/tool/export-set'

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

/** A page of `names`, 40 by 20 each, and the app's own tools over it. */
async function icons(names: string[]) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'emboss-set-')))
  folders.push(root)
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  const layers = names.map((name, index) =>
    graph.createNode('RECTANGLE', page.id, {
      name,
      x: index * 50,
      width: 40,
      height: 20,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }]
    })
  )
  const figma = new FigmaAPI(graph)
  figma.exportImage = (ids, options) =>
    headlessRenderNodes(graph, page.id, ids, {
      scale: options.scale ?? 1,
      format: options.format ?? 'PNG'
    })
  const calls: string[] = []
  const callTool: ExportSetHost['callTool'] = async (name, args) => {
    calls.push(name)
    const tool = ALL_TOOLS.find((candidate) => candidate.name === name)
    const result = (await tool?.execute(figma, args)) as RPCJSONObject & { error?: string }
    if (result.error) throw new Error(result.error)
    return result
  }
  return { root, graph, layers, calls, host: { root: [root], callTool } }
}

describe('export_set', () => {
  test('writes every layer of a page to its own file, in each size exactly', async () => {
    const { root, host, layers } = await icons(['Sword', 'Shield'])
    const result = await exportSet(
      { folder: join(root, 'out'), format: 'PNG', sizes: [16, 48, 333] },
      host
    )
    expect(result).toMatchObject({ written: 6, failed: [] })
    expect(result.not_done).toBeUndefined()
    expect(result.done[0]).toMatch(
      new RegExp(
        `^${layers[0].id} Sword: Sword-16\\.png \\(16x8, \\d+ bytes\\), Sword-48\\.png \\(48x24, .*Sword-333\\.png \\(333x167, `
      )
    )
    expect((await readdir(join(root, 'out'))).sort()).toEqual(
      ['Shield', 'Sword'].flatMap((name) =>
        ['16', '333', '48'].map((size) => `${name}-${size}.png`)
      )
    )
  })

  test('keeps what is there, names each failure, and still writes the rest', async () => {
    const { root, host, layers } = await icons(['Sword', 'Shield'])
    await writeFile(join(root, 'Sword.png'), 'mine')
    const ids = [layers[0].id, '0:404', layers[1].id]
    const result = await exportSet({ folder: root, format: 'PNG', ids }, host)
    expect(result.written).toBe(1)
    expect(result.done).toHaveLength(1)
    expect(result.failed).toEqual([
      expect.objectContaining({
        id: layers[0].id,
        file: 'Sword.png',
        error: expect.stringContaining('already there')
      }),
      { id: '0:404', error: expect.stringContaining('0:404') }
    ])
    expect(await readFile(join(root, 'Sword.png'), 'utf8')).toBe('mine')

    const again = await exportSet({ folder: root, format: 'PNG', ids, overwrite: true }, host)
    expect(again.written).toBe(2)
    expect(await readFile(join(root, 'Sword.png'), 'utf8')).not.toBe('mine')
    expect((await readdir(root)).sort()).toEqual(['Shield.png', 'Sword.png'])
  })

  test('gives layers of one name, in any case, files of their own', async () => {
    const { root, host } = await icons(['Icon', 'icon', 'ui/Close', 'CON', '..'])
    const result = await exportSet({ folder: root, format: 'SVG' }, host)
    expect(result.failed).toEqual([])
    const files = (await readdir(root)).sort()
    expect(files).toHaveLength(5)
    expect(files).toEqual(
      expect.arrayContaining(['Icon.svg', 'icon-2.svg', 'ui-Close.svg', '_CON.svg'])
    )
  })

  test('takes the layers of a frame and a name pattern', async () => {
    const { root, host, graph, layers } = await icons(['Sword', 'Shield'])
    const frame = graph.createNode('FRAME', graph.getPages()[0].id, { width: 99, height: 99 })
    graph.reparentNode(layers[1].id, frame.id)
    const args = { folder: root, format: 'WEBP', children_of: frame.id } as const
    const result = await exportSet({ ...args, name: '{index}_{name}@{size}', sizes: [32] }, host)
    expect(result.failed).toEqual([])
    expect(await readdir(root)).toEqual(['1_Shield@32.webp'])
  })

  test('stops in time and says which layers are left', async () => {
    const { root, host, layers } = await icons(['A', 'B', 'C'])
    let time = 0
    const now = () => (time += 100)
    const result = await exportSet({ folder: root, format: 'PNG' }, { ...host, now, budgetMs: 250 })
    expect(result.written).toBe(2)
    expect(result.not_done).toEqual([layers[2].id])
  })

  test('stays inside the folders and refuses what it cannot do before any work', async () => {
    const { root, host, calls } = await icons(['A'])
    const refused = (args: object) =>
      expect(exportSet({ folder: root, format: 'PNG', ...args }, host)).rejects
    await refused({ sizes: [16, 32], name: '{name}' }).toThrow('{size}')
    await refused({ format: 'SVG', sizes: [16] }).toThrow('no size')
    await refused({ name: '{name}.png' }).toThrow('ending')
    await refused({ ids: ['1:1'], children_of: '1:2' }).toThrow('not both')
    expect(calls).toEqual([])
    const outside = await exportSet({ folder: join(root, '..'), format: 'PNG' }, host)
    expect(outside).toMatchObject({ written: 0, failed: [{ file: 'A.png' }] })
  })
})

test('a file name keeps letters of any language and nothing a system refuses', () => {
  expect(safeFileName(' Épée → 剣 ', 'x')).toBe('Épée → 剣')
  expect(safeFileName('a:b*c?.', 'x')).toBe('a-b-c-')
  expect(safeFileName('.env', 'x')).toBe('env')
  expect(safeFileName('nul.txt', 'x')).toBe('_nul.txt')
  expect(safeFileName('...', '12:7')).toBe('12-7')
  expect([...safeFileName('é'.repeat(400), 'x')]).toHaveLength(120)
})
