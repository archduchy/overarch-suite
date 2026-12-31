import type {
  CallToolResult,
  InputRequiredResult,
  McpServer,
  ServerContext
} from '@modelcontextprotocol/server'
import * as v from 'valibot'

import { fail } from '#mcp/result'
import type { MCPToolSettled } from '#mcp/tool/agent-session'
import { toolAnnotations } from '#mcp/tool/metadata'
import { toolInputSchema } from '#mcp/tool/schema'

/** A registered tool as `call_mcp_tool` runs it: its input, and its handler. */
export interface CallableTool {
  input: v.GenericSchema
  run: (args: unknown, context: ServerContext) => Promise<CallToolResult | InputRequiredResult>
}

const callToolInputSchema = v.strictObject({
  toolName: v.pipe(v.string(), v.description('The Emboss tool, such as create_shape')),
  arguments: v.optional(
    v.pipe(v.record(v.string(), v.unknown()), v.description('The arguments its schema describes'))
  )
})

/**
 * Antigravity CLI holds back the tools past its schema budget and tells its model to call them
 * through `call_mcp_tool`, which it does not provide over ACP; this is that tool. It runs only the
 * tools this session registered, after checking the arguments as a direct call would.
 */
export function registerCallTool(
  mcpServer: McpServer,
  callable: ReadonlyMap<string, CallableTool>,
  onToolSettled: MCPToolSettled | undefined
): void {
  mcpServer.registerTool(
    'call_mcp_tool',
    {
      description:
        'Call an Emboss tool by name, with the arguments its schema describes. Use it for the Emboss tools that are not loaded as functions.',
      inputSchema: toolInputSchema(callToolInputSchema),
      annotations: toolAnnotations('write')
    },
    async ({ toolName, arguments: args = {} }, context) => {
      try {
        const tool = callable.get(toolName)
        if (!tool) return fail(new Error(`No Emboss tool named "${toolName}"`))
        const parsed = v.safeParse(tool.input, args)
        if (!parsed.success) {
          return fail(
            new Error(`Invalid arguments for ${toolName}:\n${v.summarize(parsed.issues)}`)
          )
        }
        return await tool.run(parsed.output, context)
      } finally {
        await onToolSettled?.(context)
      }
    }
  )
}
