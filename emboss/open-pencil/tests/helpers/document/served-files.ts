import { vi } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { automationFiles } from '@/app/automation/bridge/server'
import { serveFilesFrom } from '@/app/document/io/served'

const MODIFIED_HEADER = 'x-openpencil-file-modified'
const PATH_HEADER = 'x-openpencil-file-path'

/**
 * Files behind the MCP server's `/files/`, answered as `packages/mcp` answers: a save names the
 * time it expects, and is refused with 409 when the file is not as it was then.
 */
export function serveMemoryFiles(
  files: Record<string, Uint8Array<ArrayBuffer>> = {},
  /** Other names for the files, such as Windows' short ones. */
  names: Record<string, string> = {}
) {
  let clock = 1000
  const disk = new Map(
    Object.entries(files).map(([path, bytes]) => [path, { bytes, modified: ++clock }])
  )
  const readOnly = new Set<string>()
  const held = new Set<string>()
  const saves: { path: string; expected: string | null }[] = []
  const refuse = (reason: string) =>
    Response.json({ error: `The file is ${reason}`, reason }, { status: 409 })

  async function put(path: string, request: Request) {
    const expected = request.headers.get(MODIFIED_HEADER)
    saves.push({ path, expected })
    const file = disk.get(path)
    if (!file && expected !== null) return refuse('missing')
    if (file && expected !== null && Number(expected) !== file.modified) return refuse('changed')
    if (readOnly.has(path)) return refuse('read-only')
    if (held.has(path)) {
      return Response.json({ error: 'EPERM: operation not permitted, rename' }, { status: 400 })
    }
    const saved = { bytes: new Uint8Array(await request.arrayBuffer()), modified: ++clock }
    disk.set(path, saved)
    return Response.json({ written: path, modified: saved.modified })
  }

  const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input instanceof Request ? input : String(input), init)
    const asked = new URL(request.url).pathname
      .slice('/files/'.length)
      .split('/')
      .map(decodeURIComponent)
      .join('/')
    const path = names[asked] ?? asked
    const place = { [PATH_HEADER]: encodeURIComponent(path) }
    if (request.method === 'PUT') return put(path, request)
    const file = disk.get(path)
    if (!file) return Response.json({ error: 'No such file' }, { status: 404, headers: place })
    return new Response(request.method === 'HEAD' ? null : file.bytes, {
      headers: { ...place, [MODIFIED_HEADER]: String(file.modified) }
    })
  }
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(asDouble<typeof globalThis.fetch>(answer))

  const connection = automationFiles('ws://mcp.test', 'token')
  const disconnect = serveFilesFrom(connection)

  return {
    /** Where the app reaches the files, as the bridge hands it to the automation commands. */
    connection,
    disconnect,
    /** Every request the app made, in order. */
    requests: fetch.mock.calls,
    disk,
    saves,
    readOnly,
    /** Files another program has open, which a save cannot replace. */
    held,
    /** Another program writes the file. */
    change(path: string, bytes: Uint8Array<ArrayBuffer>) {
      disk.set(path, { bytes, modified: ++clock })
    },
    [Symbol.dispose]() {
      disconnect()
      fetch.mockRestore()
    }
  }
}
