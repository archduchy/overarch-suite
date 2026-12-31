import { afterEach, describe, expect, test } from 'bun:test'

import * as v from 'valibot'

import { repoPath } from '@open-pencil/test-support/paths'

import { readReloadSource } from '@/app/document/io/reload-source'
import { chooseTauriFigSavePath } from '@/app/document/io/save/targets'
import { createDocumentWriter } from '@/app/document/io/write'

import { clearTauriMocks, mockTauriIPC } from '#tests/helpers/tauri/mocks'
import { EMPTY_FILE_INFO, createSaveFiles, pathOf } from '#tests/helpers/tauri/save-files'

function streamOf(...chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk))
      controller.close()
    }
  })
}

const bytesOf = (args: unknown) => (args instanceof Uint8Array ? [...args] : args)

let partials = 0

/**
 * Mocks the desktop app for a save: it names each save's copy beside the file it was given, as
 * `allow_save_partial` does, and tells what it wrote, unless `handler` does; that answers everything
 * else.
 */
function mockSaves(handler: Parameters<typeof mockTauriIPC>[0]) {
  const files = createSaveFiles()
  return mockTauriIPC((cmd, args, options) => {
    if (cmd !== 'allow_save_partial') {
      files.seen(cmd, args, options)
      const answer = handler(cmd, args, options)
      if (cmd !== 'plugin:fs|lstat') return answer
      return answer ?? files.lstat(v.parse(v.object({ path: v.string() }), args).path)
    }
    const path = v.parse(v.object({ path: v.string() }), args).path
    return `${path}.${(partials++).toString(16).padStart(8, '0')}.saving`
  })
}

function writer(options: Partial<Parameters<typeof createDocumentWriter>[0]> = {}) {
  return createDocumentWriter({
    state: { documentName: 'Document' },
    getFilePath: () => '/tmp/document.fig',
    getFileHandle: () => null,
    getSourceModified: () => null,
    getStorageBinding: () => null,
    getDocumentKeeper: () => null,
    getDownloadName: () => null,
    setSavedVersion: () => undefined,
    setLastWriteTime: () => undefined,
    ...options
  })
}

afterEach(async () => {
  await clearTauriMocks()
  Reflect.deleteProperty(globalThis, 'window')
})

describe('Tauri document IO helpers', () => {
  test('reads reload source bytes through plugin-fs', async () => {
    const fixture = await Bun.file(repoPath('tests/fixtures/circle-text.fig')).arrayBuffer()
    await mockTauriIPC((cmd, args) => {
      expect(cmd).toBe('plugin:fs|read_file')
      expect(args).toEqual({ path: '/tmp/document.fig', options: undefined })
      return [...new Uint8Array(fixture)]
    })

    const document = await readReloadSource({
      filePath: '/tmp/document.fig',
      fileHandle: null
    })

    expect(document?.getPages().length).toBeGreaterThan(0)
  })

  test('writes beside the file in gathered raw chunks and moves the copy over it once complete', async () => {
    const calls: Array<{ cmd: string; args: unknown; options: unknown }> = []
    await mockSaves((cmd, args, options) => {
      calls.push({ cmd, args, options })
      return null
    })
    const savedVersions: number[] = []
    const write = writer({ setSavedVersion: (version) => savedVersions.push(version) })

    await write(streamOf([1, 2], [3]), 42)

    const partial = pathOf(calls[1]?.options)
    expect(partial).toMatch(/^\/tmp\/document\.fig\.[0-9a-f]{8}\.saving$/)
    expect(calls.map(({ cmd, args, options }) => ({ cmd, args: bytesOf(args), options }))).toEqual([
      { cmd: 'plugin:fs|lstat', args: { path: '/tmp/document.fig' }, options: undefined },
      {
        cmd: 'plugin:fs|write_file',
        args: [1, 2, 3],
        options: { headers: { path: encodeURIComponent(partial), options: '{"append":false}' } }
      },
      { cmd: 'plugin:fs|lstat', args: { path: partial }, options: undefined },
      {
        cmd: 'plugin:fs|rename',
        args: { oldPath: partial, newPath: '/tmp/document.fig' },
        options: undefined
      }
    ])
    expect(savedVersions).toEqual([42])
  })

  test('writes a large document in bounded raw chunks', async () => {
    const sizes: Array<[number, string]> = []
    await mockSaves((cmd, args, options) => {
      if (cmd === 'plugin:fs|write_file' && args instanceof Uint8Array) {
        sizes.push([args.byteLength, (options as { headers: { options: string } }).headers.options])
      }
      return null
    })
    const megabyte = 1024 * 1024
    let pulled = 0
    const large = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled++ < 9) controller.enqueue(new Uint8Array(megabyte))
        else controller.close()
      }
    })

    await writer()(large, 1)

    expect(sizes).toEqual([
      [8 * megabyte, '{"append":false}'],
      [megabyte, '{"append":true}']
    ])
  })

  test('leaves the file alone when the document fails partway through', async () => {
    const calls: string[] = []
    await mockSaves((cmd) => {
      calls.push(cmd)
      return null
    })
    let pulls = 0
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new Uint8Array([1]))
        else controller.error(new Error('The archive worker stopped'))
      }
    })

    await expect(writer()(failing, 1)).rejects.toThrow('The archive worker stopped')
    expect(calls).toEqual(['plugin:fs|lstat', 'plugin:fs|remove'])
  })

  test('leaves the file alone when the disk did not take all of the copy', async () => {
    const calls: string[] = []
    await mockSaves((cmd, args) => {
      calls.push(cmd)
      const isCopy = JSON.stringify(args).includes('.saving')
      return cmd === 'plugin:fs|lstat' && isCopy ? { ...EMPTY_FILE_INFO, size: 2 } : null
    })

    await expect(writer()(streamOf([1, 2, 3]), 1)).rejects.toThrow('Only 2 of 3 bytes')
    expect(calls).not.toContain('plugin:fs|rename')
    expect(calls.at(-1)).toBe('plugin:fs|remove')
  })

  test('leaves the file alone when nobody can say how much of the copy the disk took', async () => {
    const calls: string[] = []
    await mockSaves((cmd, args) => {
      calls.push(cmd)
      if (cmd === 'plugin:fs|lstat' && JSON.stringify(args).includes('.saving'))
        throw new Error('Access is denied. (os error 5)')
      return null
    })

    await expect(writer()(streamOf([1, 2, 3]), 1)).rejects.toThrow('Access is denied')
    expect(calls).not.toContain('plugin:fs|rename')
  })

  test('writes nothing when it cannot tell whether the file is a symbolic link', async () => {
    const calls: string[] = []
    await mockSaves((cmd) => {
      calls.push(cmd)
      if (cmd === 'plugin:fs|lstat') throw new Error('Access is denied. (os error 5)')
      return null
    })

    await expect(writer()(streamOf([1]), 1)).rejects.toThrow('Access is denied')
    expect(calls).toEqual(['plugin:fs|lstat'])
  })

  test('writes through a symbolic link instead of replacing it', async () => {
    const paths: string[] = []
    await mockSaves((cmd, _args, options) => {
      if (cmd === 'plugin:fs|lstat') return { ...EMPTY_FILE_INFO, isSymlink: true }
      paths.push(`${cmd} ${cmd === 'plugin:fs|write_file' ? pathOf(options) : ''}`)
      return null
    })

    await writer()(streamOf([1]), 1)

    expect(paths).toEqual(['plugin:fs|write_file /tmp/document.fig'])
  })

  test('leaves the file behind a symbolic link alone until the document is whole', async () => {
    const writes: string[] = []
    await mockSaves((cmd) => {
      if (cmd === 'plugin:fs|lstat') return { ...EMPTY_FILE_INFO, isSymlink: true }
      writes.push(cmd)
      return null
    })
    const part = 9 * 1024 * 1024
    let pulls = 0
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(new Uint8Array(part))
        else controller.error(new Error('The archive worker stopped'))
      }
    })
    await expect(writer()(failing, 1)).rejects.toThrow('The archive worker stopped')
    await expect(writer()(streamOf([]), 1)).rejects.toThrow('empty')
    expect(writes).toEqual([])
  })

  test('runs saves one after another, each through a copy of its own', async () => {
    const events: string[] = []
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await mockSaves((cmd, _args, options) => {
      if (cmd === 'plugin:fs|write_file') events.push(pathOf(options))
      if (cmd === 'plugin:fs|rename') events.push('rename')
      return null
    })
    const write = writer()
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await held
        controller.enqueue(new Uint8Array([1]))
        controller.close()
      }
    })

    const first = write(slow, 1)
    const second = write(streamOf([2]), 2)
    await Bun.sleep(0)
    expect(events).toEqual([])
    release()
    await Promise.all([first, second])

    expect(events.filter((event) => event === 'rename')).toHaveLength(2)
    expect(events[1]).toBe('rename')
    expect(events[0]).not.toBe(events[2])
  })

  test('keeps a completed write successful when recovery cleanup fails', async () => {
    await mockSaves(() => null)
    const savedVersions: number[] = []
    const write = writer({
      setSavedVersion: (version) => savedVersions.push(version),
      onWriteSuccess: () => Promise.reject(new Error('IndexedDB blocked'))
    })

    await expect(write(streamOf([1]), 17)).resolves.toBe(true)
    expect(savedVersions).toEqual([17])
  })

  test('chooses a Tauri save path through plugin-dialog', async () => {
    await mockSaves((cmd, args) => {
      expect(cmd).toBe('plugin:dialog|save')
      expect(args).toEqual({
        options: {
          defaultPath: 'Untitled.fig',
          filters: [{ name: 'Figma file', extensions: ['fig'] }]
        }
      })
      return '/tmp/Untitled.fig'
    })

    await expect(chooseTauriFigSavePath('design')).resolves.toBe('/tmp/Untitled.fig')
  })

  test('saves slides as a Figma Slides .deck', async () => {
    await mockSaves((_cmd, args) => {
      expect(args).toEqual({
        options: {
          defaultPath: 'Untitled.deck',
          filters: [{ name: 'Figma Slides deck', extensions: ['deck'] }]
        }
      })
      return '/tmp/Untitled.deck'
    })

    expect(await chooseTauriFigSavePath('slides')).toBe('/tmp/Untitled.deck')
  })

  test('saves a board as a FigJam .jam', async () => {
    await mockSaves((cmd, args) => {
      expect(cmd).toBe('plugin:dialog|save')
      expect(args).toEqual({
        options: {
          defaultPath: 'Untitled.jam',
          filters: [{ name: 'FigJam board', extensions: ['jam'] }]
        }
      })
      return '/tmp/Untitled.jam'
    })

    await expect(chooseTauriFigSavePath('board')).resolves.toBe('/tmp/Untitled.jam')
  })
})
