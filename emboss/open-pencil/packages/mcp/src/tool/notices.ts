import type { CallToolResult, InputRequiredResult } from '@modelcontextprotocol/server'

import { isRecord } from '@open-pencil/std/records'

import type { RPCSender } from '#mcp/tool/rpc'

/** The app's own refusal of a call, with what it has the agent hear beside it. */
export class AppRefusalError extends Error {
  readonly notice?: string

  constructor(message: string, notice: unknown) {
    super(message)
    this.name = 'AppRefusalError'
    if (typeof notice === 'string') this.notice = notice
  }
}

/**
 * Passes on what the app has a session's agent hear beside an answer, such as that it restarted
 * after a crash: `withNotices` adds it to the next result, whichever tool that is and whether or
 * not it failed.
 */
export function passNotices(send: RPCSender) {
  const notices: string[] = []
  return {
    sendRPC: async (body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> => {
      const response = await send(body, signal).catch((error: unknown) => {
        if (error instanceof AppRefusalError && error.notice) notices.push(error.notice)
        throw error
      })
      if (isRecord(response) && typeof response.notice === 'string') notices.push(response.notice)
      return response
    },
    withNotices: <T extends CallToolResult | InputRequiredResult>(result: T): T => {
      if (notices.length === 0 || !('content' in result) || !Array.isArray(result.content)) {
        return result
      }
      const heard = notices.splice(0).map((text) => ({ type: 'text' as const, text }))
      return { ...result, content: [...result.content, ...heard] }
    }
  }
}
