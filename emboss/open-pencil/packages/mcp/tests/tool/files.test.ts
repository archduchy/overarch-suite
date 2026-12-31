import { afterEach, describe, expect, test } from 'bun:test'
import { readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { fromUint8Array } from 'js-base64'

import { imageDataURL } from '@open-pencil/scene-graph/images'

import { closeToolServers, toolServer, type ToolResult } from '../helpers/tool-server'

afterEach(closeToolServers)

describe('MCP tool file input', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const filled = { id: '0:1', imageHash: 'hash', scaleMode: 'FILL' }

  test('set_image_fill sends the app the bytes of image_path, read inside the root', async () => {
    const { root, sent, call } = await toolServer({ set_image_fill: filled })
    await writeFile(join(root, 'photo.png'), png)

    const result = await call('set_image_fill', { id: '0:1', image_path: 'photo.png' })
    expect(result.isError).toBeFalsy()
    expect(sent).toEqual([{ id: '0:1', image_data: fromUint8Array(png), scale_mode: 'FILL' }])
  })

  test('set_image_fill passes image_data through and refuses a file outside the root', async () => {
    const { sent, call } = await toolServer({ set_image_fill: filled })
    const data = imageDataURL(png)
    expect((await call('set_image_fill', { id: '0:1', image_data: data })).isError).toBeFalsy()
    expect(sent).toEqual([{ id: '0:1', image_data: data, scale_mode: 'FILL' }])

    const outside = await call('set_image_fill', { id: '0:1', image_path: '../photo.png' })
    expect(outside.isError).toBe(true)
    expect(sent).toHaveLength(1)
  })

  test('set_image_fill takes one of image_path and image_data', async () => {
    const { root, sent, call } = await toolServer({ set_image_fill: filled })
    await writeFile(join(root, 'photo.png'), png)

    const neither = await call('set_image_fill', { id: '0:1' })
    expect(neither.content[0].text).toContain('Pass image_path or image_data')
    const both = await call('set_image_fill', {
      id: '0:1',
      image_path: 'photo.png',
      image_data: fromUint8Array(png)
    })
    expect(both.content[0].text).toContain('not both')
    expect(sent).toEqual([])
  })
})

describe('MCP tools that read their text from a file', () => {
  test('drawings and tables go to the app as what their file holds', async () => {
    const { root, sent, call } = await toolServer({
      render: {},
      import_svg: {},
      import_mermaid: {},
      fill_template: {}
    })
    await writeFile(join(root, 'card.jsx'), '\uFEFF<Frame name="→ é" />')
    // As PowerShell 5 writes a file with `>`.
    await writeFile(join(root, 'icon.svg'), Buffer.from('\uFEFF<svg id="é"/>', 'utf16le'))
    await writeFile(join(root, 'flow.mmd'), 'flowchart LR')
    await writeFile(join(root, 'units.csv'), 'name,price\nBow,20')

    await call('render', { jsx_path: join(root, 'card.jsx'), x: 4 })
    await call('import_svg', { svg_path: 'icon.svg' })
    await call('import_mermaid', { mermaid_path: 'flow.mmd' })
    await call('fill_template', { id: '1:2', csv_path: 'units.csv' })
    expect(sent).toMatchObject([
      { jsx: '<Frame name="→ é" />', x: 4 },
      { svg: '<svg id="é"/>' },
      { mermaid: 'flowchart LR' },
      { id: '1:2', csv: 'name,price\nBow,20' }
    ])
    expect(sent.some((args) => Object.keys(args).some((key) => key.endsWith('_path')))).toBe(false)
  })

  test('Roblox files go as bytes or text, and only the kinds that hold a screen', async () => {
    const { root, sent, call } = await toolServer({
      import_roblox_screen: {},
      export_roblox_changes: { text: '<roblox/>', file_name: 'Shop.rbxmx', objects: 1 },
      export_roblox_script: { text: 'return 1', file_name: 'Shop motion.luau', movements: [] }
    })
    await writeFile(join(root, 'shop.rbxm'), new Uint8Array([1, 2, 3]))
    await writeFile(join(root, 'shop.rbxmx'), '<roblox old="1"/>')
    await writeFile(join(root, 'shop.zip'), 'x')

    await call('import_roblox_screen', { file_path: 'shop.rbxm' })
    await call('export_roblox_changes', { id: '1:2' })
    await call('export_roblox_changes', {
      id: '1:2',
      as: 'model',
      source_path: 'shop.rbxmx',
      path: 'new.rbxmx'
    })
    expect(sent).toMatchObject([
      { data: fromUint8Array(new Uint8Array([1, 2, 3])) },
      { id: '1:2' },
      { as: 'model', source: '<roblox old="1"/>' }
    ])
    expect(await readFile(join(root, 'new.rbxmx'), 'utf8')).toBe('<roblox/>')
    const script = await call('export_roblox_script', { kind: 'motion', path: 'new.luau' })
    expect(await readFile(join(root, 'new.luau'), 'utf8')).toBe('return 1')
    expect(script.content[0].text).not.toContain('return 1')
    expect(script.content[0].text).toContain('movements')

    const zip = await call('import_roblox_screen', { file_path: 'shop.zip' })
    expect(zip.content[0].text).toContain('takes files ending in .rbxmx')
    const kept = await call('export_roblox_changes', { id: '1:2', path: 'shop.rbxmx' })
    expect(kept.content[0].text).toContain('already there')
    expect(sent).toHaveLength(4)
  })

  test('other kinds of file, a missing one, and broken text are refused by name', async () => {
    const { root, sent, call } = await toolServer({ render: {}, import_svg: {} })
    await writeFile(join(root, 'notes.json'), '{}')
    await writeFile(join(root, 'photo.svg'), new Uint8Array([0x89, 0xff, 0x00]))
    const refusal = async (path: string) =>
      (await call('import_svg', { svg_path: path })).content[0].text
    expect(await refusal('notes.json')).toContain('files ending in .svg')
    expect(await refusal('gone.svg')).toContain('There is no file')
    expect(await refusal('photo.svg')).toContain('not text')
    expect(sent).toEqual([])
  })
})

describe('export_set through the server', () => {
  test('writes into its folder with the app’s answers, and is offered only with folders', async () => {
    const tree = { id: '1:2', name: 'Star', type: 'FRAME', w: 1, h: 1 }
    const { root, call, list, sent } = await toolServer({
      get_page_tree: { children: [tree] },
      export_svg: { svg: '<svg/>' }
    })
    expect(await list()).toContain('export_set')
    const result = await call('export_set', { folder: 'icons', format: 'SVG' })
    expect(result.isError).toBeFalsy()
    expect(JSON.parse(result.content[0].text ?? '')).toMatchObject({
      folder: join(await realpath(root), 'icons'),
      written: 1,
      done: ['1:2 Star: Star.svg (6 bytes)']
    })
    expect(await readFile(join(root, 'icons', 'Star.svg'), 'utf8')).toBe('<svg/>')
    expect(sent.at(-1)).toEqual({ ids: ['1:2'] })
    expect((await call('export_set', { folder: '../elsewhere' })).isError).toBe(true)
    expect(await (await toolServer({}, { withRoot: false })).list()).not.toContain('export_set')
  })
})

describe('MCP tools that write a file', () => {
  /** The start of a PNG 2 wide and 3 high, all that its size is read from. */
  const png = fromUint8Array(
    new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0,
      2, 0, 0, 0, 3, 8, 6, 0, 0, 0, 0, 0, 0, 0
    ])
  )
  const answers = {
    export_image: { mimeType: 'image/png', base64: png, byteLength: 1, width: 9, height: 9 },
    export_svg: { svg: '<svg/>', warnings: ['Mesh gradient drawn as its average colour'] },
    get_jsx: { jsx: '<Frame />' },
    export_file: { file_name: 'a.pptx', base64: 'UEs=', mimeType: 'application/zip' }
  }
  const json = (result: ToolResult): unknown => JSON.parse(result.content[0].text ?? '')

  test('answer with the whole path, the bytes, the pixels, and what was left out', async () => {
    const { root, call } = await toolServer(answers)
    const real = await realpath(root)
    expect(json(await call('export_image', { path: 'a.png' }))).toMatchObject({
      written: join(real, 'a.png'),
      byteLength: 33,
      width: 2,
      height: 3
    })
    expect(json(await call('export_svg', { path: 'a.svg' }))).toMatchObject({
      written: join(real, 'a.svg'),
      warnings: answers.export_svg.warnings
    })
  })

  test('leave a file that is there, before the export is made, unless told to replace it', async () => {
    const { root, sent, call } = await toolServer(answers)
    const files = {
      export_image: 'a.png',
      export_svg: 'a.svg',
      get_jsx: 'a.jsx',
      export_file: 'a.pptx'
    }
    for (const [tool, path] of Object.entries(files)) {
      await writeFile(join(root, path), 'old')
      const own = { export_file: { format: 'pptx' }, get_jsx: { id: '0:1' } }[tool]
      const args = { path, ...own }
      const refused = await call(tool, args)
      expect(refused.isError).toBe(true)
      expect(refused.content[0].text).toContain('already there')
      expect(sent).toEqual([])
      expect(await readFile(join(root, path), 'utf8')).toBe('old')

      expect((await call(tool, { ...args, overwrite: true })).isError).toBeFalsy()
      expect(await readFile(join(root, path), 'utf8')).not.toBe('old')
      // The app has no use for it, and would refuse what it does not know.
      expect(sent.pop()).not.toHaveProperty('overwrite')
    }
  })

  test('write only what the ending says', async () => {
    const { root, call } = await toolServer(answers)
    const refused = await call('export_image', { path: 'a.ps1' })
    expect(refused.content[0].text).toContain('does not end in .png')
    expect(await readdir(root)).toEqual([])
  })

  test('document tools tell the app whether they may replace a file', async () => {
    const { root, documentArgs, call } = await toolServer({})
    await writeFile(join(root, 'a.fig'), 'four')
    const saved = json(await call('save_document', { path: 'a.fig' }))
    expect(saved).toMatchObject({ path: join(await realpath(root), 'a.fig'), bytes: 4 })
    await call('create_document', { path: 'b.fig', overwrite: true })
    await call('close_document', { path: 'c.fig', unsaved: 'save' })
    expect(documentArgs.map((args) => args.overwrite)).toEqual([false, true, false])
  })
})
