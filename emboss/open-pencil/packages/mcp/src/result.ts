import { Buffer } from 'node:buffer'

import { omit } from 'es-toolkit/object'

import { errorMessage } from '@open-pencil/std/errors'

export type MCPContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export type MCPResult = { content: MCPContent[]; isError?: boolean }

export const MAX_RESULT_BYTES = 900_000

export function resultTooLargeMessage(kind: string, bytes: number, hint: string): string {
  return `${kind} is too large (${Math.round(bytes / 1024)}KB, limit ${Math.round(
    MAX_RESULT_BYTES / 1024
  )}KB). ${hint}`
}

export function ok(data: unknown, toolName?: string): MCPResult {
  const text = JSON.stringify(data, null, 2)
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > MAX_RESULT_BYTES) {
    return fail(
      new Error(
        resultTooLargeMessage(
          toolName ? `Result from "${toolName}"` : 'Result',
          bytes,
          'Narrow the request with depth/root_id/node_types, get_node, or find_nodes.'
        )
      )
    )
  }
  return { content: [{ type: 'text', text }] }
}

export function fail(e: unknown): MCPResult {
  const msg = errorMessage(e)
  return { content: [{ type: 'text', text: JSON.stringify({ error: msg }) }], isError: true }
}

/** The tools whose picture comes with facts about it, which go beside it as text. */
const PICTURES_WITH_FACTS = new Set(['diff_pixels', 'preview_roblox_screen'])

/** The picture a tool gave as an image a model can look at, or null for any other result. */
export function imageResult(toolName: string, result: Record<string, unknown>): MCPResult | null {
  const { base64, mimeType, ...rest } = result
  if (typeof base64 !== 'string' || typeof mimeType !== 'string') return null
  if (!mimeType.startsWith('image/')) return null
  const bytes = Buffer.byteLength(base64, 'utf8')
  if (bytes > MAX_RESULT_BYTES) {
    const hint = 'Export a smaller region or lower the scale/resolution.'
    return fail(new Error(resultTooLargeMessage(`Image from "${toolName}"`, bytes, hint)))
  }
  const image: MCPContent = { type: 'image', data: base64, mimeType }
  if (!PICTURES_WITH_FACTS.has(toolName)) return { content: [image] }
  const facts = JSON.stringify(omit(rest, ['byteLength']), null, 2)
  return { content: [image, { type: 'text', text: facts }] }
}
