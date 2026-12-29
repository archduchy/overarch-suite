import dedent from 'dedent'

import { ACP_AGENTS, type ACPAgentID } from '@open-pencil/core/constants'

import { mcpConnectionInstructions } from '@/app/automation/mcp/connect'
import { detectUserAgent } from '@/app/tauri/command'

import { agentInstallCommand } from './companions'

const SIGN_IN: Record<ACPAgentID, string> = {
  'claude-code':
    'Make sure I am signed in to Claude Code: run `claude` and use `/login` if it asks me to sign in.',
  codex: 'Make sure I am signed in to Codex: run `codex login` if I am not.',
  'gemini-cli': 'Make sure I am signed in to Gemini CLI: run `gemini` and choose a sign-in method.',
  antigravity:
    'Make sure I am signed in to Antigravity CLI: run `agy` and choose a sign-in method.',
  cursor: 'Make sure I am signed in to Cursor: run `cursor-agent login` if I am not.',
  'grok-build': 'Make sure I am signed in to Grok Build: run `grok login` if I am not.'
}

/**
 * Markdown to paste into a coding agent the person already uses, asking it to install what
 * Emboss needs to start it. Written for the agent, so it stays in English.
 */
export function codingAgentSetupPrompt(
  agentID: ACPAgentID,
  userAgent: string = detectUserAgent()
): string {
  const agent = ACP_AGENTS.find((candidate) => candidate.id === agentID)
  if (!agent) return ''
  const command = agentInstallCommand(agent, userAgent.includes('Windows'))
  // An agent without an npm package installs from its own setup page.
  const install = command
    ? `install it: \`${command}\``
    : `install ${agent.name} from ${agent.setupURL}`
  return dedent`
    Help me connect ${agent.name} to Emboss, a design editor. Emboss starts ${agent.name} through the Agent Client Protocol and gives it canvas tools through Emboss's own local MCP server. That server is part of my copy of Emboss, so install nothing for it.

    Please do this for me:

    1. If \`${agent.command}\` is not on my PATH, ${install}
    2. If npm fails with a permission error (EACCES), set up a global npm folder in my home directory (for example \`npm config set prefix ~/.npm-global\` and add \`~/.npm-global/bin\` to my PATH) and install again; use sudo only if I agree.
    3. Confirm the command is found, for example with \`which ${agent.command}\` (\`where\` on Windows). If a global npm folder is missing from my PATH, tell me how to add it.
    4. ${SIGN_IN[agentID]}
    5. So that a session I start myself can use Emboss too: ${mcpConnectionInstructions()}

    Then tell me what you did and anything I still need to do myself. I will press "Check again" in Emboss's AI setup afterwards.
  `
}
