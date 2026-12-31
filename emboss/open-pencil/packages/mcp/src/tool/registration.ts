import type { McpServer, ToolCallback } from '@modelcontextprotocol/server'
import * as v from 'valibot'

import { toolInputFor } from '@open-pencil/core/tools'
import { DOCUMENT_KINDS, type DocumentKind } from '@open-pencil/scene-graph'

import { askPath, type PathConsent } from '#mcp/consent'
import { MCP_GUIDES } from '#mcp/guides'
import type { RPCJSONObject } from '#mcp/json'
import { fail, imageResult, ok } from '#mcp/result'
import { normalizedRoots, type MCPRoots } from '#mcp/root'
import type { MCPAgentSession, MCPToolSettled } from '#mcp/tool/agent-session'
import { registerCallTool, type CallableTool } from '#mcp/tool/call-tool'
import { createDocumentKindTools } from '#mcp/tool/document-kinds'
import { exportSet, exportSetEntries, type ExportSetArgs } from '#mcp/tool/export-set'
import { argsForApp, withFileInput } from '#mcp/tool/input'
import { createToolDescriptors, getMCPToolDefinitions } from '#mcp/tool/manifest'
import { toolAnnotations, type ToolDescriptor, type ToolPolicy } from '#mcp/tool/metadata'
import { passNotices } from '#mcp/tool/notices'
import {
  assertWritable,
  FILE_PATH_RULE,
  resolveSafePath,
  withFileOutputHint,
  withOverwrite,
  writeToolOutput,
  writesFileOutput
} from '#mcp/tool/output'
import { isToolEnabled } from '#mcp/tool/policy'
import {
  agentCallId,
  agentNameSchema,
  automationTargetSchema,
  leftOutOf,
  type RPCSender,
  sendCommand,
  splitAutomationTarget,
  withTarget
} from '#mcp/tool/rpc'
import { savedFile, savedPathOf, type SavedFile } from '#mcp/tool/saved-file'
import { overwriteSchema, toolInputSchema } from '#mcp/tool/schema'
import { SELECTION_SCOPE_FILE_OUTPUT_ERROR } from '#mcp/tool/scope'

/** The app's recent files; the server keeps only those `open_document` could reach. */
const recentFilesResultSchema = v.object({
  files: v.array(v.object({ path: v.string(), name: v.string(), updated_at: v.string() }))
})

export interface RegisterToolsOptions {
  policy: ToolPolicy
  /** Where file tools read and write; a function says it anew for each call. */
  mcpRoot?: MCPRoots | (() => Promise<MCPRoots>) | null
  sendRPC: RPCSender
  agentSession?: MCPAgentSession
  /** Transport lifecycle cleanup after tool execution, including cancellation. */
  onToolSettled?: MCPToolSettled
  /** Asked before a tool reads or writes a file its caller named. */
  pathConsent?: PathConsent
  /** Told the canonical path of each document a call may open or save, before the app does. */
  onDocumentPath?: (path: string) => void
  /** See `ServerOptions.listEveryKind`. */
  listEveryKind?: boolean
}

function descriptorByName(descriptors: readonly ToolDescriptor[]): Map<string, ToolDescriptor> {
  return new Map(descriptors.map((descriptor) => [descriptor.name, descriptor]))
}

export function registerTools(mcpServer: McpServer, options: RegisterToolsOptions): void {
  const { policy, agentSession } = options
  const { sendRPC, withNotices } = passNotices(options.sendRPC)
  // Sent with each tool call: the session, the client's name once it has introduced itself, the
  // name the call gave its agent, and for an app chat's agent, the chat and the call's id in it.
  const agent = (
    context: { mcpReq: { _meta?: Record<string, unknown> } },
    args: Record<string, unknown> = {}
  ) => {
    if (!agentSession) return undefined
    const session = {
      session: agentSession.id,
      resumes: agentSession.resumes,
      first: agentSession.first,
      kind: agentSession.kind,
      client: mcpServer.server.getClientVersion()?.name,
      name: typeof args.agent_name === 'string' ? args.agent_name : undefined
    }
    if (!agentSession.chat) return session
    return { ...session, chat: agentSession.chat, call: agentCallId(context.mcpReq._meta) }
  }
  const { mcpRoot } = options
  const fixedRoot = typeof mcpRoot === 'function' ? null : normalizedRoots(mcpRoot)
  const canUseFiles = typeof mcpRoot === 'function' || fixedRoot !== null
  const currentRoot = async (): Promise<MCPRoots | null> =>
    typeof mcpRoot === 'function' ? mcpRoot() : fixedRoot
  const consent = askPath(options.pathConsent, () => mcpServer.server.getClientVersion()?.name)
  const descriptors = descriptorByName(createToolDescriptors(canUseFiles))
  const callable = new Map<string, CallableTool>()
  const register = <InputArgs extends v.GenericSchema>(
    name: string,
    toolOptions: { description?: string; inputSchema: InputArgs; advertised?: v.GenericSchema },
    handler: ToolCallback<ReturnType<typeof toolInputSchema<InputArgs>>>
  ) => {
    const descriptor = descriptors.get(name)
    if (!descriptor) throw new Error(`Missing MCP tool descriptor for "${name}"`)
    if (!isToolEnabled(descriptor, policy)) return undefined
    callable.set(name, {
      input: toolOptions.inputSchema,
      run: async (args, context) => withNotices(await handler(args, context))
    })
    return mcpServer.registerTool(
      name,
      {
        description: toolOptions.description ?? descriptor.description,
        inputSchema: toolInputSchema(toolOptions.inputSchema, toolOptions.advertised),
        annotations: toolAnnotations(descriptor.effect),
        _meta: { 'emboss/capabilities': descriptor.capabilities }
      },
      async (args, context) => {
        try {
          return withNotices(await handler(args, context))
        } finally {
          await options.onToolSettled?.(context)
        }
      }
    )
  }

  /**
   * The path of a document the app then opens or saves itself: inside the folders, allowed by the
   * person where they are asked, and from then on in the app's reach.
   */
  const documentPath = async (tool: string, path: string | undefined) => {
    const root = path === undefined ? null : await currentRoot()
    if (path === undefined || root === null) return undefined
    const { realPath } = await resolveSafePath(path, root)
    await consent(tool, 'write')(realPath)
    options.onDocumentPath?.(realPath)
    return realPath
  }

  // The tools that take no argument but the name every tool takes.
  const nameOnly = v.strictObject(agentNameSchema)
  const kindTools = createDocumentKindTools(sendRPC)
  for (const def of getMCPToolDefinitions()) {
    const input = toolInputFor(def, 'mcp')
    const entries = canUseFiles
      ? withOverwrite(def.name, withFileInput(def.name, input.entries))
      : input.entries
    const registered = register(
      def.name,
      {
        description: def.description,
        inputSchema: v.strictObject({ ...entries, ...automationTargetSchema }),
        // Still accepted, but every byte counts for a client that loads tools up to a size.
        advertised: agentSession?.defersTools ? v.strictObject(entries) : undefined
      },
      async (args: Record<string, unknown>, context) => {
        try {
          const { target, args: toolArgs } = splitAutomationTarget(args)
          const filePath =
            writesFileOutput(def.name) && typeof toolArgs.path === 'string' ? toolArgs.path : null
          if (policy.scope === 'selection' && filePath !== null) {
            return fail(new Error(SELECTION_SCOPE_FILE_OUTPUT_ERROR))
          }
          const root = await currentRoot()
          const overwrite = toolArgs.overwrite === true
          // Before the work of making the file, not after it.
          if (root && filePath !== null) await assertWritable(filePath, root, overwrite)
          const appArgs = await argsForApp(def.name, toolArgs, root, consent(def.name, 'read'))
          const call = {
            ...target,
            name: def.name,
            args: appArgs,
            agent: agent(context, args),
            // A client limited to the selection says so, whatever the server's own scope.
            ...(policy.scope === 'selection' ? { scope: policy.scope } : {})
          }
          const result = await sendRPC({ command: 'tool', args: call }, context.mcpReq.signal)
          const res = result as { ok?: boolean; result?: unknown; error?: string }
          if (res.ok === false) return fail(new Error(res.error))
          const r = res.result as RPCJSONObject | undefined
          if (r && filePath !== null && root) {
            const written = await writeToolOutput(def.name, r, filePath, root, {
              // What the export wrote, which decides the files the app lets it write unasked.
              consent: consent(
                def.name,
                'write',
                typeof r.mimeType === 'string' ? r.mimeType : undefined
              ),
              overwrite
            })
            if (written) return ok(written, def.name)
          }
          // Only an image goes back as one; a PDF stays base64 in the JSON result, as described.
          const image = r && imageResult(def.name, r)
          if (image) return image
          const answer = ok(withFileOutputHint(def.name, r, canUseFiles), def.name)
          // A tool that refuses says why in its result, some with what else it found.
          return typeof r?.error === 'string' ? { ...answer, isError: true } : answer
        } catch (e) {
          return fail(e)
        }
      }
    )
    if (registered && def.documentKinds && !options.listEveryKind) {
      kindTools.add(registered, def.documentKinds)
    }
  }

  register(
    'list_documents',
    {
      description:
        'List open documents with their IDs, kinds (design, board, slides), paths, and pages; ' +
        (options.listEveryKind
          ? 'some tools work on one kind only, such as the slide tools on decks. '
          : 'tools for a kind, such as the slide tools for decks, are listed while one is open. ') +
        "An app chat's own document is marked chat: true; active marks the tab in front. " +
        'unsaved_work names documents of an earlier run that wait on Home.',
      inputSchema: nameOnly
    },
    async (args, context) => {
      try {
        const res = await sendCommand(sendRPC, 'list_documents', { agent: agent(context, args) })
        kindTools.follow(res.result)
        return ok(res.result ?? {})
      } catch (e) {
        return fail(e)
      }
    }
  )

  register(
    'save_document',
    {
      description: canUseFiles
        ? 'Save the current document to a .fig file, a .jam file for a board, or a .deck file for slides: the one it is open from, or the one path names in the allowed folders. Another file already at path is only replaced with overwrite: true. Answers with the whole path and the size in bytes.'
        : 'Save the current document to a .fig file, a .jam file for a board, or a .deck file for slides. Saves to the file the document is open from, and fails when it has none.',
      inputSchema: canUseFiles
        ? v.strictObject({
            path: v.optional(
              v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  `Path for the .fig file, .jam for a board, or .deck for slides. ${FILE_PATH_RULE}`
                )
              )
            ),
            overwrite: overwriteSchema,
            ...automationTargetSchema
          })
        : v.strictObject({ ...automationTargetSchema })
    },
    async (
      args: { path?: string; overwrite?: boolean; document_id?: string; page_id?: string },
      context
    ) => {
      try {
        const path = await documentPath('save_document', args.path)
        const { target } = splitAutomationTarget(args)
        const res = await sendCommand(sendRPC, 'save_document', {
          ...target,
          ...(path && { path, overwrite: args.overwrite ?? false }),
          agent: agent(context, args)
        })
        const file = await savedFile(path ?? savedPathOf(res.result))
        return ok(withTarget({ saved: true, ...file, ...leftOutOf(res) }, res))
      } catch (e) {
        return fail(e)
      }
    }
  )

  if (canUseFiles) {
    register(
      'export_set',
      { inputSchema: v.strictObject({ ...exportSetEntries, ...automationTargetSchema }) },
      async (args: ExportSetArgs & { document_id?: string; page_id?: string }, context) => {
        try {
          if (policy.scope === 'selection') throw new Error(SELECTION_SCOPE_FILE_OUTPUT_ERROR)
          const root = await currentRoot()
          if (!root) throw new Error('There is no folder to write to')
          const { target } = splitAutomationTarget(args)
          const { signal } = context.mcpReq
          const { realPath: folder } = await resolveSafePath(args.folder, root)
          const result = await exportSet(
            { ...args, folder },
            {
              root,
              signal,
              consent: consent('export_set', 'write'),
              callTool: async (name, toolArgs) => {
                const call = { ...target, name, args: toolArgs, agent: agent(context, args) }
                const answer = (await sendRPC({ command: 'tool', args: call }, signal)) as {
                  ok?: boolean
                  result?: RPCJSONObject
                  error?: string
                }
                const error = answer.ok === false ? answer.error : answer.result?.error
                if (answer.ok === false || typeof error === 'string') {
                  throw new Error(typeof error === 'string' ? error : 'The app gave no reason')
                }
                return answer.result
              }
            }
          )
          const answer = ok(result, 'export_set')
          return result.written === 0 ? { ...answer, isError: true } : answer
        } catch (e) {
          return fail(e)
        }
      }
    )

    register(
      'open_document',
      {
        inputSchema: v.strictObject({
          path: v.pipe(
            v.string(),
            v.minLength(1),
            v.description(`Path to the design file. ${FILE_PATH_RULE}`)
          ),
          ...automationTargetSchema
        })
      },
      async (args: { path: string; document_id?: string; page_id?: string }, context) => {
        try {
          // The app reads the file, and saves to it later, so opening asks to write it too.
          const path = await documentPath('open_document', args.path)
          const { target } = splitAutomationTarget(args)
          const result = await sendRPC({
            command: 'open_document',
            args: { ...target, path, agent: agent(context, args) }
          })
          const res = result as { ok?: boolean; result?: unknown; target?: unknown; error?: string }
          if (res.ok === false) return fail(new Error(res.error))
          void kindTools.refresh()
          const response: { opened: true; path?: string; target?: unknown } = { opened: true, path }
          if (res.target) response.target = res.target
          return ok(response)
        } catch (e) {
          return fail(e)
        }
      }
    )

    register('list_recent_documents', { inputSchema: nameOnly }, async (args, context) => {
      try {
        const res = await sendCommand(sendRPC, 'list_recent_documents', {
          agent: agent(context, args)
        })
        const { files } = v.parse(recentFilesResultSchema, res.result)
        const root = await currentRoot()
        const insideRoot = await Promise.all(
          files.map((file) =>
            (root
              ? resolveSafePath(file.path, root)
              : Promise.reject(new Error('No folders'))
            ).then(
              () => true,
              () => false
            )
          )
        )
        return ok({ files: files.filter((_, index) => insideRoot[index]) })
      } catch (e) {
        return fail(e)
      }
    })

    register(
      'create_document',
      {
        inputSchema: v.strictObject({
          path: v.optional(
            v.pipe(
              v.string(),
              v.minLength(1),
              v.description(
                `Path for the new .fig file, .jam for a board, or .deck for slides. ${FILE_PATH_RULE}`
              )
            )
          ),
          overwrite: overwriteSchema,
          kind: v.optional(
            v.pipe(
              v.picklist(DOCUMENT_KINDS),
              v.description(
                'A design, a board, or a slide deck; by default the kind path saves as, or else a design'
              )
            )
          ),
          name: v.optional(
            v.pipe(
              v.string(),
              v.regex(/\S/),
              v.description(
                'Name for a document without a path; one with a path is named after its file'
              )
            )
          ),
          ...automationTargetSchema
        })
      },
      async (
        args: {
          path?: string
          overwrite?: boolean
          kind?: DocumentKind
          name?: string
          document_id?: string
          page_id?: string
        },
        context
      ) => {
        try {
          if (args.name !== undefined && args.path !== undefined) {
            throw new Error('Pass path or name, not both: a saved document is named after its file')
          }
          const path = await documentPath('create_document', args.path)
          const { target } = splitAutomationTarget(args)
          const result = await sendRPC({
            command: 'create_document',
            args: {
              ...target,
              ...(path && { path, overwrite: args.overwrite ?? false }),
              kind: args.kind,
              name: args.name,
              agent: agent(context, args)
            }
          })
          const res = result as { ok?: boolean; result?: unknown; target?: unknown; error?: string }
          if (res.ok === false) return fail(new Error(res.error))
          void kindTools.refresh()
          const response: SavedFile & { created: true; target?: unknown } = {
            created: true,
            ...(await savedFile(path))
          }
          if (res.target) response.target = res.target
          return ok(response)
        } catch (e) {
          return fail(e)
        }
      }
    )
  }

  const closeEntries = {
    unsaved: v.optional(
      v.pipe(
        v.picklist(['error', 'save', 'discard']),
        v.description(
          'What to do with unsaved changes: "error" (default) fails, "save" saves first, "discard" drops them'
        )
      )
    ),
    ...automationTargetSchema
  }

  register(
    'close_document',
    {
      inputSchema: canUseFiles
        ? v.strictObject({
            ...closeEntries,
            overwrite: overwriteSchema,
            path: v.optional(
              v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  `With unsaved "save": .fig path for a document never saved. ${FILE_PATH_RULE}`
                )
              )
            )
          })
        : v.strictObject(closeEntries)
    },
    async (
      args: {
        unsaved?: 'error' | 'save' | 'discard'
        path?: string
        overwrite?: boolean
        document_id?: string
        page_id?: string
      },
      context
    ) => {
      try {
        const path = await documentPath('close_document', args.path)
        const { target } = splitAutomationTarget(args)
        // An app chat's agent closes the chat's document unless it names another.
        const rpcArgs: Record<string, unknown> = { ...target, agent: agent(context, args) }
        if (args.unsaved) rpcArgs.unsaved = args.unsaved
        if (path) Object.assign(rpcArgs, { path, overwrite: args.overwrite ?? false })
        const res = await sendCommand(sendRPC, 'close_document', rpcArgs)
        const closed = (res.result as { closed?: boolean } | undefined)?.closed === true
        return ok(withTarget({ closed, ...leftOutOf(res) }, res))
      } catch (e) {
        return fail(e)
      }
    }
  )

  register(
    'activate_document',
    {
      inputSchema: v.strictObject({
        document_id: v.pipe(v.string(), v.description('Document/tab ID from list_documents')),
        page_id: automationTargetSchema.page_id,
        ...agentNameSchema
      })
    },
    async (args: { document_id: string; page_id?: string }, context) => {
      try {
        const { target } = splitAutomationTarget(args)
        const res = await sendCommand(sendRPC, 'activate_document', {
          ...target,
          agent: agent(context, args)
        })
        return ok(withTarget({ activated: true }, res))
      } catch (e) {
        return fail(e)
      }
    }
  )

  for (const command of ['undo', 'redo'] as const) {
    register(
      command,
      { inputSchema: v.strictObject({ ...automationTargetSchema }) },
      async (args, context) => {
        try {
          const { target } = splitAutomationTarget(args)
          const res = await sendCommand(sendRPC, command, {
            ...target,
            agent: agent(context, args)
          })
          return ok(withTarget({ ...(res.result as RPCJSONObject | undefined) }, res))
        } catch (e) {
          return fail(e)
        }
      }
    )
  }

  register('get_settings', { inputSchema: nameOnly }, async (args, context) => {
    try {
      const res = await sendCommand(sendRPC, 'get_settings', { agent: agent(context, args) })
      return ok(res.result ?? {})
    } catch (e) {
      return fail(e)
    }
  })

  register(
    'update_settings',
    {
      inputSchema: v.strictObject({
        settings: v.pipe(
          v.record(v.string(), v.unknown()),
          v.description(
            'Partial settings, e.g. {"appearance":{"theme":"light"},"editing":{"snapping":{"pixelGrid":false}}}. Unknown keys and invalid values are rejected.'
          )
        ),
        ...agentNameSchema
      })
    },
    async (args: { settings: Record<string, unknown> }, context) => {
      try {
        // Echo only the applied patch: with get_settings disabled, writing must not read.
        await sendCommand(sendRPC, 'update_settings', {
          settings: args.settings,
          agent: agent(context, args)
        })
        return ok({ updated: args.settings })
      } catch (e) {
        return fail(e)
      }
    }
  )

  // They take their descriptions from the manifest.
  for (const guide of MCP_GUIDES) {
    register(guide.name, { inputSchema: nameOnly }, async () => ok({ [guide.field]: guide.text }))
  }

  if (agentSession?.defersTools) registerCallTool(mcpServer, callable, options.onToolSettled)
  // A session starts with the tools for the kinds of document the app has open.
  void kindTools.refresh()
}
