import { afterEach, beforeEach, expect, jest, test, vi } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { automationFiles } from '@/app/automation/bridge/server'
import { serveFilesFrom } from '@/app/document/io/served'
import * as sourceModified from '@/app/document/io/source/modified'
import { watchBrowserFile, watchServedFile } from '@/app/document/io/watch/targets'

import { settle } from '#tests/helpers/async'

let disconnect: () => void
beforeEach(() => {
  disconnect = serveFilesFrom(automationFiles('ws://mcp.test', 'token'))
})
afterEach(() => disconnect())

test.each([
  ['an older modified time', 8, 1],
  ['the same modified time and a different size', 10, 2]
] as const)('notices a replacement with %s once', async (_reason, lastModified, size) => {
  jest.useFakeTimers()
  const replacement = new File([new Uint8Array(size)], 'design.fig', { lastModified })
  const getFile = vi
    .fn(async () => replacement)
    .mockResolvedValueOnce(new File([new Uint8Array(1)], 'design.fig', { lastModified: 10 }))
  const handle = asDouble<FileSystemFileHandle>({ name: 'design.fig', kind: 'file', getFile })
  const reload = vi.fn()
  const stop = await watchBrowserFile(
    handle,
    () => handle,
    () => 0,
    reload,
    vi.fn()
  )
  try {
    jest.advanceTimersByTime(2_000)
    await Promise.resolve()
    expect(reload).toHaveBeenCalledTimes(1)

    jest.advanceTimersByTime(2_000)
    await Promise.resolve()
    expect(reload).toHaveBeenCalledTimes(1)
  } finally {
    stop()
    jest.useRealTimers()
  }
})

test('waits for the current file read before starting another poll', async () => {
  jest.useFakeTimers()
  const reading = Promise.withResolvers<File>()
  const initial = new File([], 'design.fig', { lastModified: 10 })
  const replacement = new File([], 'design.fig', { lastModified: 8 })
  const getFile = vi
    .fn(async () => replacement)
    .mockResolvedValueOnce(initial)
    .mockReturnValueOnce(reading.promise)
  const handle = asDouble<FileSystemFileHandle>({ name: 'design.fig', kind: 'file', getFile })
  const reload = vi.fn()
  const stop = await watchBrowserFile(
    handle,
    () => handle,
    () => 0,
    reload,
    vi.fn()
  )
  try {
    jest.advanceTimersByTime(6_000)
    expect(getFile).toHaveBeenCalledTimes(2)
    reading.resolve(replacement)
    await reading.promise
    expect(reload).toHaveBeenCalledTimes(1)

    jest.advanceTimersByTime(2_000)
    await Promise.resolve()
    expect(getFile).toHaveBeenCalledTimes(3)
    expect(reload).toHaveBeenCalledTimes(1)
  } finally {
    reading.resolve(replacement)
    stop()
    jest.useRealTimers()
  }
})

test('ignores a pending read after watching has stopped', async () => {
  jest.useFakeTimers()
  const reading = Promise.withResolvers<File>()
  const initial = new File([], 'design.fig', { lastModified: 10 })
  const getFile = vi.fn().mockResolvedValueOnce(initial).mockReturnValueOnce(reading.promise)
  const handle = asDouble<FileSystemFileHandle>({ name: 'design.fig', kind: 'file', getFile })
  const reload = vi.fn()
  const stopWatching = vi.fn()
  const stop = await watchBrowserFile(
    handle,
    () => handle,
    () => 0,
    reload,
    stopWatching
  )
  try {
    jest.advanceTimersByTime(2_000)
    stop()
    reading.resolve(new File([], 'design.fig', { lastModified: 12 }))
    await reading.promise
    expect(reload).not.toHaveBeenCalled()
    expect(stopWatching).not.toHaveBeenCalled()
  } finally {
    stop()
    jest.useRealTimers()
  }
})

test('does not reload the app’s own write at the next poll or after the write window', async () => {
  jest.useFakeTimers()
  const writeTime = Date.now()
  const initial = new File([], 'design.fig', { lastModified: 10 })
  const saved = new File(['new content'], 'design.fig', { lastModified: 10 })
  const getFile = vi.fn(async () => saved).mockResolvedValueOnce(initial)
  const handle = asDouble<FileSystemFileHandle>({ name: 'design.fig', kind: 'file', getFile })
  const reload = vi.fn()
  const stop = await watchBrowserFile(
    handle,
    () => handle,
    () => writeTime,
    reload,
    vi.fn()
  )
  try {
    jest.advanceTimersByTime(2_000)
    await Promise.resolve()
    jest.advanceTimersByTime(2_000)
    await Promise.resolve()
    expect(reload).not.toHaveBeenCalled()
  } finally {
    stop()
    jest.useRealTimers()
  }
})

test('a served file is reloaded once two polls agree it changed, but not after its own save', async () => {
  jest.useFakeTimers()
  let onDisk: number | null = 10
  let known = 10
  const read = vi.spyOn(sourceModified, 'readFileModified').mockImplementation(async () => onDisk)
  const reload = vi.fn()
  const stop = watchServedFile('D:/plan.fig', () => known, reload)
  const poll = async (times: number) => {
    for (let i = 0; i < times; i++) {
      jest.advanceTimersByTime(2_000)
      await settle()
    }
  }
  try {
    // A save landed, and its answer tells the document the new time after the next poll.
    onDisk = 11
    await poll(1)
    known = 11
    await poll(2)
    // The server away for a moment is no change.
    onDisk = null
    await poll(2)
    expect(reload).not.toHaveBeenCalled()

    onDisk = 12
    await poll(1)
    expect(reload).not.toHaveBeenCalled()
    await poll(4)
    expect(reload).toHaveBeenCalledTimes(1)
  } finally {
    stop()
    read.mockRestore()
    jest.useRealTimers()
  }
})

test('a served file is not asked about while no server is connected', async () => {
  jest.useFakeTimers()
  const read = vi.spyOn(sourceModified, 'readFileModified').mockResolvedValue(10)
  const stop = watchServedFile('D:/plan.fig', () => 10, vi.fn())
  try {
    disconnect()
    jest.advanceTimersByTime(4_000)
    expect(read).not.toHaveBeenCalled()
    disconnect = serveFilesFrom(automationFiles('ws://mcp.test', 'token'))
    jest.advanceTimersByTime(2_000)
    expect(read).toHaveBeenCalledTimes(1)
    await settle()
  } finally {
    stop()
    read.mockRestore()
    jest.useRealTimers()
  }
})

test('a poll of a served file that a save overtook is not a change', async () => {
  jest.useFakeTimers()
  let known = 10
  const overtaken = Promise.withResolvers<number>()
  const read = vi
    .spyOn(sourceModified, 'readFileModified')
    .mockResolvedValue(13)
    .mockResolvedValueOnce(12)
    .mockReturnValueOnce(overtaken.promise)
  const reload = vi.fn()
  const stop = watchServedFile('D:/plan.fig', () => known, reload)
  try {
    jest.advanceTimersByTime(2_000)
    await settle()
    jest.advanceTimersByTime(2_000)
    // The document replaces the change while the second look at it is on its way.
    known = 13
    overtaken.resolve(12)
    await settle()
    jest.advanceTimersByTime(4_000)
    await settle()
    expect(reload).not.toHaveBeenCalled()
  } finally {
    stop()
    read.mockRestore()
    jest.useRealTimers()
  }
})
