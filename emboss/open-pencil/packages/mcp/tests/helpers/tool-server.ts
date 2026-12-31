import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PathConsent } from '#mcp/consent'
import { createMCPSessionManager } from '#mcp/server/sessions'
import { registerTools } from '#mcp/tool/registration'

const cleanups: (() => Promise<void>)[] = []

/** Closes what `toolServer` opened, after each test. */
export async function closeToolServers() {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()))
}

function request(body: unknown, sessionId?: string) {
  return new Request('http://localhost/mcp', {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify(body)
  })
}

export interface ToolResult {
  isError?: boolean
  content: { type: string; text?: string }[]
}

export type AppAnswer = (args: Record<string, unknown>) => unknown

/**
 * An MCP server over a fresh root, or with no root, whose app answers each tool with
 * `results[name]`, or what it returns for the call's arguments, keeping the arguments each call
 * reached the app with in `sent`, every command the app received in `commands`, and the
 * arguments of each document command in `documentArgs`.
 */
export async function toolServer(
  results: Record<string, unknown>,
  {
    withRoot = true,
    open = ['design'],
    pathConsent,
    listEveryKind
  }: {
    withRoot?: boolean
    open?: string[]
    pathConsent?: PathConsent
    listEveryKind?: boolean
  } = {}
) {
  const root = await mkdtemp(join(tmpdir(), 'op-mcp-root-'))
  const sent: Record<string, unknown>[] = []
  const commands: string[] = []
  const documentArgs: Record<string, unknown>[] = []
  /** What the app adds to its next answers. */
  const beside: Record<string, unknown>[] = []
  const manager = createMCPSessionManager({
    serverVersion: '0.0.0',
    registerTools: (mcpServer, agentSession, onToolSettled) =>
      registerTools(mcpServer, {
        policy: { allowEval: false, disabledTools: [], scope: 'document' },
        agentSession,
        onToolSettled,
        mcpRoot: withRoot ? root : undefined,
        pathConsent,
        listEveryKind,
        sendRPC: async (body) => {
          // A session asks which documents are open when it starts; no tool is called then.
          if (body.command === 'list_documents')
            return { ok: true, result: { documents: open.map((kind) => ({ kind })) } }
          const { command } = body as { command: string }
          commands.push(command)
          // Document commands get the app's answer, or an empty success.
          if (command !== 'tool') {
            documentArgs.push((body as { args: Record<string, unknown> }).args)
            return { ok: true, result: results[command] ?? {}, ...beside.shift() }
          }
          const { args } = body as { args: { name: string; args: Record<string, unknown> } }
          sent.push(args.args)
          const answer = results[args.name]
          // The app awaits a tool before it answers, async ones such as get_jsx included.
          const result =
            typeof answer === 'function' ? await (answer as AppAnswer)(args.args) : answer
          return { ok: true, result, ...beside.shift() }
        }
      })
  })
  cleanups.push(async () => {
    await manager.clear()
    await rm(root, { recursive: true, force: true })
  })
  const connection = await manager.resolveTransport(undefined)
  if ('error' in connection) throw new Error(connection.error)
  const init = await connection.handleRequest(
    request({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' }
      }
    })
  )
  const sessionId = init.headers.get('mcp-session-id') ?? undefined
  let id = 1
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const response = await connection.handleRequest(
      request(
        { jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } },
        sessionId
      )
    )
    const text = await response.text()
    const json = text.startsWith('{') ? text : (text.split('data: ')[1] ?? '')
    const message: unknown = JSON.parse(json)
    return (message as { result: ToolResult }).result
  }
  /** Each listed tool's name and the arguments its schema takes. */
  const listTools = async (): Promise<{ name: string; args: string[] }[]> => {
    const response = await connection.handleRequest(
      request({ jsonrpc: '2.0', id: ++id, method: 'tools/list', params: {} }, sessionId)
    )
    const text = await response.text()
    const json = text.startsWith('{') ? text : (text.split('data: ')[1] ?? '')
    const message: unknown = JSON.parse(json)
    const { tools } = (
      message as {
        result: { tools: { name: string; inputSchema: { properties?: object } }[] }
      }
    ).result
    return tools.map((tool) => ({
      name: tool.name,
      args: Object.keys(tool.inputSchema.properties ?? {})
    }))
  }
  const list = async (): Promise<string[]> => (await listTools()).map((tool) => tool.name)
  return { root, sent, commands, documentArgs, beside, call, list, listTools }
}
