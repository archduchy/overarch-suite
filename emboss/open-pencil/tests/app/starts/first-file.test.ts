import { afterEach, expect, test } from 'bun:test'

import { parseFigBuffer } from '@open-pencil/fig'

import { asOwnDocument } from '@/app/starts/own-document'

const native = Bun.zstdDecompressSync
afterEach(() => {
  Bun.zstdDecompressSync = native
})

test('a start opens as the first file a browser window reads', async () => {
  const file = Bun.file(`${import.meta.dir}/../../../public/starts/game-menu.fig`)
  const start = await file.arrayBuffer()
  // A browser has no zstd of its own and loads one before its first file.
  Reflect.set(Bun, 'zstdDecompressSync', undefined)
  const own = await asOwnDocument(start)
  expect(parseFigBuffer(own.buffer).nodeChanges.length).toBeGreaterThan(0)
})
