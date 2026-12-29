import dedent from 'dedent'

import { localMCPCommand, localMCPEntry, localMCPNode, mcpConnectionInstructions } from './connect'
import { type MCPFailure } from './failure'

/** Reasons a server of this app's own version fixes: none answered, or another version did. */
export function needsMCPInstall(failure: MCPFailure): boolean {
  return failure.code === 'not-installed' || failure.code === 'outdated'
}

/** The launcher's build script sits beside the MCP entry it names. */
function rebuildStep(entry: string | null, node: string | null): string {
  // A copy with a Node.js of its own came finished in a zip, without what builds it.
  if (entry && node) {
    return 'Ask me for the `Emboss.zip` I was given, close Emboss, and unpack it over this copy again. My designs are kept elsewhere and stay as they are.'
  }
  if (!entry) {
    return 'In the Emboss source folder, build the packages (`bun run build:packages`) and start Emboss again.'
  }
  const build = localMCPCommand(entry.replace(/mcp\.mjs$/, 'build.mjs'), node)
  return `Build Emboss again with \`${build}\`, then ask me to close and reopen Emboss.`
}

/**
 * Markdown to paste into a coding agent, asking it to bring the MCP server back in step with the
 * app. The server is part of this copy of Emboss and comes from no package registry. Written for
 * the agent, so it stays in English.
 */
export function mcpServerSetupPrompt(
  failure: MCPFailure,
  entry: string | null = localMCPEntry.value,
  node: string | null = localMCPNode.value
): string {
  const found =
    failure.code === 'outdated'
      ? `Emboss found version ${failure.detail ?? 'an older version'} of its MCP server, which does not match the app.`
      : 'Emboss could not find its MCP server.'
  return dedent`
    Help me get Emboss's MCP server working so you can work on my designs in Emboss, a design editor. The server is part of my own copy of Emboss: do not install it, or anything in its place, from npm or a download. ${found}

    Please do this for me:

    1. ${rebuildStep(entry, node)}
    2. ${mcpConnectionInstructions(entry, undefined, node)}

    Then tell me what you did. I will press "Restart MCP server" in Emboss's Settings → MCP afterwards.
  `
}
