import * as v from 'valibot'

import { DOCUMENT_EXTENSIONS, documentKindOfFile } from '@open-pencil/core/io'
import { parseToolArgs } from '@open-pencil/core/tools'
import { DOCUMENT_KINDS, type DocumentKind } from '@open-pencil/scene-graph'
import { isRecord } from '@open-pencil/std/records'

import { quotedName } from '@/app/ai/quoted-name'
import {
  resolveAutomationTarget,
  responseWithTarget,
  type AutomationTarget,
  type TargetResponse
} from '@/app/automation/bridge/target'
import { closesWithoutSaving, guestsOn } from '@/app/collab/hosting/boards'
import { resolveBrowserFileURL } from '@/app/document/io/browser'
import { documentPathFor } from '@/app/document/io/names'
import { SaveConflictError } from '@/app/document/io/save/conflict'
import { savedWithoutMessage } from '@/app/document/io/save/left-out'
import {
  fullDiskPath,
  isDiskPath,
  readServedModified,
  type ServedFiles
} from '@/app/document/io/served'
import { readFileModified } from '@/app/document/io/source/modified'
import type { EditorStore } from '@/app/editor/active-store'
import { openBrowserFileFromURL } from '@/app/shell/menu/files'
import { openFileFromPath } from '@/app/shell/menu/use'
import { closeTab, createDocumentTabWith, getTabById } from '@/app/tabs'
import { pathsMatch } from '@/app/tabs/open/identity'
import { isTauri } from '@/app/tauri/env'

/** How many of the values a save left out its answer lists. */
const LISTED_LEFT_OUT = 20

/** What a save's answer says of the values the file went without; nothing when it holds them all. */
function leftOutResult(store: AutomationTarget['store']) {
  const values = store.getValuesLeftOut()
  if (values.length === 0) return {}
  return {
    left_out: {
      count: values.length,
      message: savedWithoutMessage(values),
      values: values
        .slice(0, LISTED_LEFT_OUT)
        .map(({ name, field }) => ({ ...(name ? { layer: name } : {}), field }))
    }
  }
}

/** False from a tool call that may not replace another file at its path; the CLI does not say. */
const overwriteEntry = { overwrite: v.optional(v.boolean(), true) }
const saveArgsSchema = v.object({ path: v.optional(v.string()), ...overwriteEntry })
const createArgsSchema = v.object({
  path: v.optional(v.string()),
  ...overwriteEntry,
  kind: v.optional(v.picklist(DOCUMENT_KINDS)),
  name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1)))
})

/**
 * Automation always writes a Figma archive. The destination is the path asked for, or else the
 * file `saveFigFile` will write: a desktop path, or the browser handle `createWritable` will
 * open. That handle is installed by Save As before the write, and the remembered identity is
 * updated only after success, so the two can differ. A stored document has no such file.
 * `open_document` reads `.fig` and `.jam` as that archive and any other extension, such as `.pen`,
 * as another format, so a mismatched destination is refused before a byte is written, and the
 * error names the path to retry with.
 */
function inPlaceSaveName(store: AutomationTarget['store']): string | null {
  if (store.getStorageBinding()) return null
  const filePath = store.getDocumentFilePath()
  if (isDiskPath(filePath)) return filePath
  return store.getDocumentFileHandle()?.name ?? null
}

function hasDocumentExtension(path: string, kind: DocumentKind): boolean {
  return path.toLowerCase().endsWith(`.${DOCUMENT_EXTENSIONS[kind]}`)
}

function assertAutomationSaveDestination(
  store: AutomationTarget['store'],
  path: string | undefined
): void {
  const kind = store.state.documentKind
  const extension = DOCUMENT_EXTENSIONS[kind]
  if (path) {
    if (hasDocumentExtension(path, kind)) return
    throw new Error(
      `Cannot save to "${path}": only .${extension} files can be saved. ` +
        `Save to "${documentPathFor(path, kind)}" instead.`
    )
  }
  const current = inPlaceSaveName(store)
  if (!current || hasDocumentExtension(current, kind)) return
  throw new Error(
    `${quotedName(store.state.documentName)} is open from "${current}", which cannot be saved: ` +
      `only .${extension} files can be. Save to "${documentPathFor(current, kind)}" instead.`
  )
}

const KIND_NAMES = {
  design: 'a design',
  board: 'a board',
  slides: 'a slide deck'
} as const satisfies Record<DocumentKind, string>

/**
 * The kind of document `create_document` makes: the one asked for, or else the one its path saves
 * as, so `retro.jam` makes a board. A path that saves as another kind is refused before the tab
 * opens, with the path to retry with.
 */
function newDocumentKind(path: string | undefined, kind: DocumentKind | undefined): DocumentKind {
  const pathKind = path ? documentKindOfFile(path) : undefined
  if (!path || !kind || pathKind === kind) return kind ?? pathKind ?? 'design'
  throw new Error(
    `Cannot create ${KIND_NAMES[kind]} at "${path}": it saves as .${DOCUMENT_EXTENSIONS[kind]}. ` +
      `Create it at "${documentPathFor(path, kind)}" instead.`
  )
}

/**
 * Without a file to save to, point at a `.fig` beside the file the document came from. One from
 * the web came from no file, so only a path the agent chooses will do.
 */
function unsavedDocumentError(store: AutomationTarget['store']): Error {
  const kind = store.state.documentKind
  const name = store.state.documentName
  const source = store.getSourceIdentity().path
  if (!isDiskPath(source)) {
    return new Error(
      `${quotedName(name)} has not been saved to a file yet; ` +
        `pass a path ending in .${DOCUMENT_EXTENSIONS[kind]}`
    )
  }
  return new Error(
    `${quotedName(name)} was opened from "${source}", which cannot be saved. ` +
      `Save to "${documentPathFor(source, kind)}" instead.`
  )
}

/** Whether a file is at `path`; throws when a browser app cannot ask the server, and saves nothing. */
async function isThere(path: string): Promise<boolean> {
  return (await (isTauri() ? readFileModified({ path }) : readServedModified(path))) !== null
}

/** Tells an agent what to do about a file its save left alone. */
function explainConflict(error: unknown): never {
  if (!(error instanceof SaveConflictError)) throw error
  const reload =
    error.reason === 'changed'
      ? ', or close the document and open the file again to get what is on disk'
      : ''
  throw new Error(`${error.message} Pass another path to save there${reload}.`)
}

const closeArgsSchema = v.object({
  path: v.optional(v.string()),
  ...overwriteEntry,
  unsaved: v.optional(v.picklist(['error', 'save', 'discard']), 'error')
})

/**
 * The file commands. `files` is the MCP server a browser app reads and writes paths through;
 * without one, as in-process on the landing page, a browser path is a URL beside the page.
 */
export function createFileHandlers(files?: ServedFiles) {
  // Automation never opens the Save dialog: nobody may be there to answer it.
  async function saveWithoutPrompt(
    store: AutomationTarget['store'],
    path?: string,
    overwrite = true
  ): Promise<void> {
    const name = store.state.documentName
    // close_document with unsaved "save" uses this too, so an existing file is checked the same way.
    assertAutomationSaveDestination(store, path || undefined)
    if (!path && !store.hasWritableSource()) throw unsavedDocumentError(store)
    // On desktop the app made the file's folder when the person allowed the save.
    // A failed save to a new path leaves the document with the source it had. The file the
    // document is open from is saved in place, so what another program changed there stays.
    const current = store.getDocumentFilePath()
    const inPlace =
      !path || (!isTauri() && !!current && pathsMatch(await fullDiskPath(path), current))
    if (path && !inPlace && !overwrite && (await isThere(path))) {
      throw new Error(
        `"${path}" is already there, so nothing was saved. ` +
          'Pass overwrite: true to replace it, or another path.'
      )
    }
    const saved = inPlace
      ? await store.saveFigFile({ unattended: true }).catch(explainConflict)
      : await store.saveFigFileToPath(path)
    if (!saved) throw new Error(`Could not save ${quotedName(name)}`)
  }

  async function handleSaveFile(target: AutomationTarget, args: unknown): Promise<unknown> {
    const { path, overwrite } = parseToolArgs('save_document', saveArgsSchema, args)
    await saveWithoutPrompt(target.store, path, overwrite)
    const saved = target.store.getDocumentFilePath()
    return {
      ok: true,
      result: {
        saved: true,
        ...(isDiskPath(saved) && { path: saved }),
        ...leftOutResult(target.store)
      }
    }
  }

  async function handleCloseFile(target: AutomationTarget, args: unknown): Promise<unknown> {
    const { path, overwrite, unsaved } = parseToolArgs('close_document', closeArgsSchema, args)
    const store = target.store
    let leftOut = {}
    if (guestsOn([store]) > 0) {
      throw new Error(
        `${quotedName(store.state.documentName)} is hosted and people are on it. ` +
          'Closing it would cut them off; stop hosting in the app first'
      )
    }
    if (store.hasUnsavedChanges() && !closesWithoutSaving(store)) {
      if (unsaved === 'error') {
        throw new Error(
          `${quotedName(store.state.documentName)} has unsaved changes. ` +
            (isRecord(args) && args.agent !== undefined
              ? 'Call close_document again with unsaved "save", and path when it has no file yet, or "discard".'
              : 'Save or discard them with --save or --discard.')
        )
      }
      if (unsaved === 'save') {
        await saveWithoutPrompt(store, path, overwrite)
        leftOut = leftOutResult(store)
      }
    }
    // `closeTab` lets go of a board's copy its host has, whatever was asked for.
    await closeTab(target.documentId, unsaved === 'discard' ? 'discard' : 'save')
    return { ok: true, result: { closed: getTabById(target.documentId) === undefined, ...leftOut } }
  }

  // Creating and opening work while the selected tab is Home or a New tab.
  async function handleNewDocument(args: unknown): Promise<TargetResponse> {
    const { path, overwrite, kind, name } = parseToolArgs('create_document', createArgsSchema, args)
    const tab = await createDocumentTabWith(newDocumentKind(path, kind), async ({ store }) => {
      // A saved document is named after its file.
      if (path) await saveWithoutPrompt(store, path, overwrite)
      else if (name) store.renameDocument(name)
    })
    // The agent holds its id now, which only a document with a copy keeps after a crash.
    if (!path) tab.store.keepNewDocument()
    const target = resolveAutomationTarget(tab.store, { document_id: tab.id })
    return responseWithTarget({ ok: true, result: { created: true } }, target)
  }

  async function handleOpenFile(args: unknown, signal?: AbortSignal): Promise<TargetResponse> {
    const path = (args as { path?: string }).path
    if (!path) throw new Error('Missing "path" in args')
    // The opened tab's own store, not the active one: another tab can come to the front while
    // the file is read and decoded.
    let store: EditorStore | undefined
    if (isTauri()) {
      store = await openFileFromPath(path, { signal })
    } else if (files) {
      // The browser cannot read the path, so it fetches it from the MCP server, with the same
      // cap and format check as every other browser open.
      store = await openBrowserFileFromURL(files.url(path), {
        path,
        headers: files.headers,
        signal
      })
    } else {
      store = await openBrowserFileFromURL(resolveBrowserFileURL(path), { signal })
    }
    if (!store) throw new Error(`Could not open "${path}"`)
    const target = resolveAutomationTarget(store, undefined)
    return responseWithTarget({ ok: true, result: { opened: true } }, target)
  }

  return { handleSaveFile, handleCloseFile, handleNewDocument, handleOpenFile }
}
