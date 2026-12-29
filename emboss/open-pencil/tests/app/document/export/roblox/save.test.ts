import { afterEach, describe, expect, test, vi } from 'bun:test'
import { readFileSync } from 'node:fs'

import { unzipSync } from 'fflate'

import { populateAllFigPages, readFigFile } from '@open-pencil/core/io/formats/fig'
import { SceneGraph } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'

import {
  loadRoblox,
  makeScreen,
  namesNotIn,
  saveFilledScreen,
  saveScreen,
  withNames
} from '@/app/document/export/roblox/save'
import * as browser from '@/app/document/io/browser'
import * as capability from '@/app/document/io/capability'

const SHOP = `${import.meta.dir}/../../../../../public/starts/shop.fig`

afterEach(() => vi.restoreAllMocks())

function catchDownloads() {
  vi.spyOn(capability, 'supportsFileSystemAccess').mockReturnValue(false)
  const files = new Map<string, Uint8Array>()
  vi.spyOn(browser, 'downloadBlob').mockImplementation((data, name) => {
    if (data instanceof Uint8Array) files.set(name, data)
  })
  return files
}

describe('saving a screen for Roblox', () => {
  test('saves the zip, then the Studio file with the pasted numbers, and never edits the design', async () => {
    const files = catchDownloads()
    const graph = await readFigFile(new File([readFileSync(SHOP)], 'shop.fig'))
    await populateAllFigPages(graph)
    const screen = expectDefined(graph.getChildren(graph.getPages()[0].id)[0], 'the screen')
    const before = JSON.stringify([...graph.getAllNodes()])

    const made = await makeScreen(graph, screen.id, {
      text: 'text',
      background: 'parts',
      scale: 1
    })
    expect(await saveScreen(made)).toBe(true)
    const zip = expectDefined(files.get(`${made.screen.name} for Roblox.zip`), 'the zip')
    expect(Object.keys(unzipSync(zip))).toContain('Read me.txt')

    const names = made.screen.pictures.map(({ name }) => name)
    const pasted = names.map((name, index) => `${name} ${7_000_000 + index}`).join('\n')
    const { ids, missing } = made.roblox.readPictureIds(pasted, names)
    expect(missing).toEqual([])
    await saveFilledScreen(made, ids)
    const model = new TextDecoder().decode(
      expectDefined(files.get(`${made.screen.name}.rbxmx`), 'the Studio file')
    )
    for (const id of ids.values()) expect(model).toContain(`rbxassetid://${id}`)

    expect(JSON.stringify([...graph.getAllNodes()])).toBe(before)
  }, 30_000)
})

test('tells when the browser put a file in its downloads instead of asking where', async () => {
  const graph = new SceneGraph()
  const { id } = graph.createNode('FRAME', graph.getPages()[0].id, { width: 40, height: 30 })
  const made = await makeScreen(graph, id, { text: 'text', background: 'parts', scale: 1 })
  const written: unknown[] = []
  const picked = asDouble<FileSystemFileHandle>({
    createWritable: async () => ({
      write: async (data: unknown) => written.push(data),
      close: async () => undefined
    })
  })
  vi.spyOn(browser, 'downloadBlob').mockReturnValue(undefined)
  vi.spyOn(capability, 'supportsFileSystemAccess').mockReturnValue(true)
  const pick = vi.spyOn(capability, 'pickBrowserSaveFile')
  const told = async (save: (onDownload: () => void) => Promise<boolean>) => {
    let downloaded = false
    const saved = await save(() => {
      downloaded = true
    })
    return { saved, downloaded }
  }
  for (const save of [
    (onDownload: () => void) => saveScreen(made, onDownload),
    (onDownload: () => void) => saveFilledScreen(made, new Map(), onDownload)
  ]) {
    // What a browser answers once the click is too long ago.
    pick.mockRejectedValue(new DOMException('No user gesture', 'SecurityError'))
    expect(await told(save)).toEqual({ saved: true, downloaded: true })
    pick.mockRejectedValue(new DOMException('Closed', 'AbortError'))
    expect(await told(save)).toEqual({ saved: false, downloaded: false })
    pick.mockResolvedValue(picked)
    expect(await told(save)).toEqual({ saved: true, downloaded: false })
  }
  expect(written).toHaveLength(2)
})

test('writes the names still without a number once, under what is there', () => {
  expect(withNames('', ['Coin', 'Gem'])).toBe('Coin \nGem ')
  expect(withNames('Coin 1234567\nGem ', ['Gem', 'Key'])).toBe('Coin 1234567\nGem \nKey ')
})

test('knows which pictures no line names, whether or not they have a number', async () => {
  const { readPictureIds } = await loadRoblox()
  const missing = (pasted: string) => namesNotIn(pasted, ['Coin', 'Coin 2', 'Gem'], readPictureIds)
  expect(missing(withNames('', ['Coin', 'Coin 2', 'Gem']))).toEqual([])
  expect(missing('Coin 2 123456789\nGem ')).toEqual(['Coin'])
  expect(missing('')).toEqual(['Coin', 'Coin 2', 'Gem'])
})
