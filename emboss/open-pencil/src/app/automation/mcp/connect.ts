import { shallowRef } from 'vue'

import { automationHTTPURL } from './health'

/**
 * The script a coding agent starts to reach this copy of Emboss over stdio, as the local app's
 * server names it (`local-app.ts`); null where no server has named one, as in development.
 */
export const localMCPEntry = shallowRef<string | null>(null)

/**
 * The Node.js that comes with this copy, which runs the entry on a computer without its own; null
 * for a copy run by the Node.js on the computer.
 */
export const localMCPNode = shallowRef<string | null>(null)

function quotedPath(path: string): string {
  return `"${path.replaceAll('\\', '/')}"`
}

/**
 * The command that starts the stdio bridge, or null where only the running server is known. Its
 * path takes forward slashes, which Node reads on every platform and which no template that
 * unescapes its text (`dedent`) can turn into another character.
 */
export function localMCPCommand(
  entry: string | null = localMCPEntry.value,
  node: string | null = localMCPNode.value
): string | null {
  return entry ? `${node ? quotedPath(node) : 'node'} ${quotedPath(entry)}` : null
}

/**
 * How an agent the person starts themselves adds Emboss's MCP server. Written for that agent, so
 * it stays in English. It names only what runs on this computer, never a published package.
 */
export function mcpConnectionInstructions(
  entry: string | null = localMCPEntry.value,
  url: string = `${automationHTTPURL()}/mcp`,
  node: string | null = localMCPNode.value
): string {
  const command = localMCPCommand(entry, node)
  return command
    ? `Add an MCP server named \`emboss\` that runs \`${command}\` over stdio; in Claude Code: \`claude mcp add --scope user emboss -- ${command}\`.`
    : `Add an MCP server named \`emboss\` over Streamable HTTP at ${url}, which answers while Emboss is running. If it asks for a token, send the \`clientToken\` from the server's discovery file (\`mcp.json\`) as a Bearer token.`
}
