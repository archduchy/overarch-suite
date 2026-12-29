import { afterEach, expect, spyOn, test } from 'bun:test'

import { fetchStub } from '@open-pencil/test-support/fetch'

import { openGivenFiles } from '@/app/shell/given-files'
import { toast } from '@/app/shell/ui'

afterEach(() => {
  toast.toasts.value = []
})

const giving = (body: unknown, init?: ResponseInit) =>
  fetchStub(async (input, request) => {
    expect([String(input), request?.method]).toEqual(['/__openpencil/app/files', 'POST'])
    return Response.json(body, init)
  })

test('opens every file Emboss was started with, and says why one does not open', async () => {
  const silent = spyOn(console, 'error').mockImplementation(() => undefined)
  const opened: string[] = []
  const open = async (path: string) => {
    if (path === 'C:/broken.fig') throw new Error('Not a design')
    opened.push(path)
  }
  await openGivenFiles(open, giving({ files: ['C:/a.fig', 'C:/broken.fig', 'C:/b.fig'] }))
  silent.mockRestore()

  expect(opened).toEqual(['C:/a.fig', 'C:/b.fig'])
  expect(toast.toasts.value.map(({ message }) => message)).toEqual(['Not a design'])
})

test('opens nothing with a launcher that has nothing or knows no files', async () => {
  const open = async (path: string) => {
    throw new Error(`Opened ${path}`)
  }
  await openGivenFiles(open, giving({ files: [] }))
  await openGivenFiles(open, giving('Not found', { status: 404 }))
  await openGivenFiles(open, giving({ link: null }))
  expect(toast.toasts.value).toEqual([])
})
