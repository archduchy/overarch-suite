import { beforeAll, describe, expect, test } from 'bun:test'

import { bytesStream, checkedFigStream, readStreamBytes, writeFigArchive } from '#fig/index'
import { deflateSync } from 'fflate'

import {
  createNodeChangesMessage,
  encodeMessage,
  getSchemaBytes,
  initCodec
} from '@open-pencil/kiwi/fig/codec'
import { guid } from '@open-pencil/test-support/fig/guid'

/** `bytes` as a save hands them on, in chunks of `size`. */
function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.byteLength) return controller.close()
      controller.enqueue(bytes.subarray(offset, offset + size))
      offset += size
    }
  })
}

const check = (bytes: Uint8Array, size = 1000): Promise<Uint8Array> =>
  readStreamBytes(checkedFigStream(chunked(bytes, size)))

/** `bytes` with every `from` written as `to`, of the same length. */
function replaced(bytes: Uint8Array, from: string, to: string): Uint8Array {
  const text = Buffer.from(bytes).toString('latin1')
  return new Uint8Array(Buffer.from(text.replaceAll(from, to), 'latin1'))
}

describe('checking an archive as it is written', () => {
  const archive = (images = 1) =>
    writeFigArchive({
      schemaDeflated: deflateSync(getSchemaBytes()),
      kiwiData: encodeMessage(
        createNodeChangesMessage(0, 0, [
          { guid: guid(0), type: 'DOCUMENT', phase: 'CREATED', name: 'Doc' }
        ])
      ),
      thumbnailPNG: new Uint8Array([1]),
      metaJSON: '{}',
      images: Array.from({ length: images }, (_, index) => ({
        name: `images/${String(index).padStart(40, '0')}`,
        data: new Uint8Array(5000).fill(index)
      }))
    })

  beforeAll(() => initCodec())

  test.each([1, 7, 1000, 10_000_000])('passes a whole one on in chunks of %i', async (size) => {
    const bytes = archive()
    expect(await check(bytes, size)).toEqual(bytes)
  })

  test('passes one whose list of images is longer than the end it looks at', async () => {
    const bytes = archive(0)
    const many = writeFigArchive({
      schemaDeflated: deflateSync(getSchemaBytes()),
      kiwiData: new Uint8Array(100),
      thumbnailPNG: new Uint8Array(),
      metaJSON: '{}',
      images: Array.from({ length: 14_000 }, (_, index) => ({
        name: `images/${String(index).padStart(40, '0')}`,
        data: new Uint8Array([1])
      }))
    })
    expect(await check(bytes)).toEqual(bytes)
    expect((await check(many, 65_536)).byteLength).toBe(many.byteLength)
    expect(check(many.subarray(0, -1), 65_536)).rejects.toThrow('it ends early')
  })

  test('fails for one cut off anywhere', async () => {
    const bytes = archive()
    for (const length of [0, 10, 300, bytes.byteLength - 100, bytes.byteLength - 1])
      await expect(check(bytes.subarray(0, length))).rejects.toThrow('it ends early')
  })

  test('fails for one without its document, or with another thing in its place', async () => {
    const bytes = archive()
    await expect(check(replaced(bytes, 'canvas.fig', 'canvas.gif'))).rejects.toThrow(
      'it has no canvas.fig'
    )
    await expect(check(replaced(bytes, 'fig-kiwi', 'fig-wiki'))).rejects.toThrow(
      'it holds no document'
    )
  })

  test('passes on the failure of what writes it', async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.error(new Error('The archive worker stopped'))
    })
    await expect(readStreamBytes(checkedFigStream(failing))).rejects.toThrow('worker stopped')
    await expect(readStreamBytes(bytesStream(archive()))).resolves.toBeDefined()
  })
})
