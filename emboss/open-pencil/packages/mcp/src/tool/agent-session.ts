import type { ServerContext } from '@modelcontextprotocol/server'

/** Who sends a session's tool calls: any MCP client, or an ACP or Pi harness chat in the app. */
export const MCP_AGENT_KINDS = ['mcp', 'acp', 'harness'] as const
export type MCPAgentKind = (typeof MCP_AGENT_KINDS)[number]

/** The session tool calls come from, so the app can show the client as an agent at work. */
export interface MCPAgentSession {
  id: string
  kind: MCPAgentKind
  resumes?: string
  /** Whether the client said, with `none` as its `x-openpencil-resumes`, that this is its first. */
  first?: boolean
  /** The app chat the session belongs to, from its `x-openpencil-chat` header. */
  chat?: string
  /**
   * Whether the client loads tools only up to a total schema size, from its
   * `x-openpencil-defers-tools` header: the session gets `call_mcp_tool`, and tool schemas
   * leave out `document_id` and `page_id`, since its calls go to its chat's document.
   */
  defersTools?: boolean
}

/** Told once a tool call has ended, cancelled ones too. */
export type MCPToolSettled = (context: ServerContext) => Promise<void>
