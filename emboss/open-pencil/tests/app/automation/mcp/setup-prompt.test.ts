import { describe, expect, test } from 'bun:test'

import { mcpConnectionInstructions } from '@/app/automation/mcp/connect'
import { mcpServerSetupPrompt, needsMCPInstall } from '@/app/automation/mcp/setup-prompt'

const ENTRY = 'X:\\Emboss folder\\app\\mcp.mjs'

describe('MCP server setup prompt', () => {
  test('offers the prompt only for reasons a matching server fixes', () => {
    expect(needsMCPInstall({ code: 'not-installed' })).toBe(true)
    expect(needsMCPInstall({ code: 'outdated', detail: '0.15.1' })).toBe(true)
    expect(needsMCPInstall({ code: 'timeout' })).toBe(false)
  })

  test('asks for a new build of the local app and names its entry', () => {
    const prompt = mcpServerSetupPrompt({ code: 'outdated', detail: '0.15.1' }, ENTRY)
    expect(prompt).toContain('found version 0.15.1')
    expect(prompt).toContain('`node "X:/Emboss folder/app/build.mjs"`')
    expect(prompt).toContain(
      'claude mcp add --scope user emboss -- node "X:/Emboss folder/app/mcp.mjs"'
    )
  })

  test('a copy with its own Node.js is unpacked again and never built', () => {
    const node = 'X:\\Emboss folder\\app\\runtime\\node.exe'
    const prompt = mcpServerSetupPrompt({ code: 'not-installed' }, ENTRY, node)
    expect(prompt).toContain('Emboss.zip')
    expect(prompt).not.toContain('build.mjs')
    expect(prompt).toContain(
      '-- "X:/Emboss folder/app/runtime/node.exe" "X:/Emboss folder/app/mcp.mjs"`'
    )
  })

  test('explains a missing server without a known entry', () => {
    const prompt = mcpServerSetupPrompt({ code: 'not-installed' }, null)
    expect(prompt).toContain('could not find its MCP server')
    expect(prompt).toContain('bun run build:packages')
  })

  test('gives the running address where no command is known', () => {
    const text = mcpConnectionInstructions(null, 'http://127.0.0.1:7600/mcp')
    expect(text).toContain('over Streamable HTTP at http://127.0.0.1:7600/mcp')
    expect(text).not.toContain('node ')
  })
})
