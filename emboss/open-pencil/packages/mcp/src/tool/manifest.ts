import {
  ALL_TOOLS,
  OPEN_EDITOR_TOOLS,
  toolChangesDocument,
  isToolExposed
} from '@open-pencil/core/tools'
import type { ListedTool, ToolCapability } from '@open-pencil/core/tools'
import { appendAll } from '@open-pencil/std/arrays'

import { MCP_GUIDES } from '#mcp/guides'
import type { ToolAvailability, ToolDescriptor, ToolEffect } from '#mcp/tool/metadata'

export function coreToolEffect(def: ListedTool): ToolEffect {
  return toolChangesDocument(def) ? 'write' : 'read'
}

export function coreToolCapabilities(def: ListedTool): ToolCapability[] {
  return [...def.capabilities]
}

export function coreToolAvailability(def: ListedTool): ToolAvailability {
  return def.availability
}

function coreToolDescriptor(def: ListedTool): ToolDescriptor {
  return {
    name: def.name,
    description: def.description,
    effect: coreToolEffect(def),
    availability: coreToolAvailability(def),
    capabilities: coreToolCapabilities(def),
    enabled: true,
    documentKinds: def.documentKinds ? [...def.documentKinds] : null
  }
}

/** Every tool the app answers: Core's, and those that need the editor it has open. */
export function getMCPToolDefinitions(): ListedTool[] {
  return [...ALL_TOOLS, ...OPEN_EDITOR_TOOLS].filter((def) => isToolExposed(def, 'mcp'))
}

export function createToolDescriptors(filesystemEnabled: boolean): ToolDescriptor[] {
  const descriptors = getMCPToolDefinitions().map(coreToolDescriptor)
  appendAll(descriptors, [
    {
      name: 'list_documents',
      description:
        'List open Emboss documents/tabs with their IDs, file paths, current pages, and pages.',
      effect: 'read',
      availability: 'default',
      capabilities: ['document:read'],
      enabled: true
    },
    {
      name: 'save_document',
      description:
        'Save the current document to a .fig file, a .jam file for a board, or a .deck file for slides, where it is open from or at a path in the allowed folders.',
      effect: 'write',
      availability: 'default',
      capabilities: ['document:read', 'filesystem:write'],
      enabled: true
    },
    ...(filesystemEnabled
      ? [
          {
            name: 'export_set',
            description:
              'Export many layers or frames in one call, each to its own file in one folder, such as a whole icon set, in one or several sizes. ' +
              'Answers one line per layer with its files; a layer that fails is named in failed with the reason, and the others are still written. ' +
              'A long set may stop early: call again with the ids in not_done. Never replaces a file without overwrite: true.',
            effect: 'write',
            availability: 'filesystem',
            capabilities: ['document:read', 'filesystem:write'],
            enabled: true
          } satisfies ToolDescriptor,
          {
            name: 'open_document',
            description:
              'Open a .fig, .jam, .deck, or .pen file from the allowed folders, such as the designs folder or this session’s project.',
            effect: 'read',
            availability: 'filesystem',
            capabilities: ['filesystem:read', 'document:read'],
            enabled: true
          } satisfies ToolDescriptor,
          {
            name: 'list_recent_documents',
            description:
              'List recently opened design files in the allowed folders, newest first, with their paths, names, and when they were last opened. Reopen one with open_document.',
            effect: 'read',
            availability: 'filesystem',
            capabilities: ['filesystem:read'],
            enabled: true
          } satisfies ToolDescriptor,
          {
            name: 'create_document',
            description:
              'Create a new empty design, board, or slide deck, and save it to path when given, in the allowed folders, or else give it a name. A file already at path is only replaced with overwrite: true. A .jam path makes a board and a .deck path a slide deck.',
            effect: 'write',
            availability: 'filesystem',
            capabilities: ['document:write', 'filesystem:write'],
            enabled: true
          } satisfies ToolDescriptor
        ]
      : []),
    {
      name: 'close_document',
      description:
        'Close an open document tab. With unsaved changes it fails unless unsaved is "save" or "discard"; it never prompts in the app.',
      effect: 'write',
      availability: 'default',
      capabilities: ['document:write', 'filesystem:write'],
      enabled: true
    },
    {
      name: 'activate_document',
      description:
        'Bring an open document tab to the front in the app, optionally switching it to a page.',
      effect: 'read',
      availability: 'default',
      capabilities: ['document:read'],
      enabled: true
    },
    {
      name: 'undo',
      description:
        "Undo the newest change made through MCP or the CLI in a document. Fails if the newest change was made in the editor, so the user's work is never reverted.",
      effect: 'write',
      availability: 'default',
      capabilities: ['document:write'],
      enabled: true
    },
    {
      name: 'redo',
      description:
        'Redo the newest change undone through MCP or the CLI. Fails if the newest undone change was made in the editor.',
      effect: 'write',
      availability: 'default',
      capabilities: ['document:write'],
      enabled: true
    },
    {
      name: 'get_settings',
      description:
        'Read editor settings: appearance (theme, language, animations, accent color), snapping, canvas rendering, recovery, AI chat, and design check preferences.',
      effect: 'read',
      availability: 'default',
      capabilities: ['settings:read'],
      enabled: true
    },
    {
      name: 'update_settings',
      description:
        'Change editor settings with a partial object shaped like get_settings output. Returns the applied patch. Credentials, models, MCP connections, storage, and tool access are not exposed.',
      effect: 'write',
      availability: 'default',
      capabilities: ['settings:write'],
      enabled: true
    },
    ...MCP_GUIDES.map(({ name, description }) => ({
      name,
      description,
      effect: 'read' as const,
      availability: 'default' as const,
      capabilities: [],
      enabled: true
    }))
  ])
  return descriptors
}
