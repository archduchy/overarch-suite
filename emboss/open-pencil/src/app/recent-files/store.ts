import { invoke } from '@tauri-apps/api/core'
import { useLocalStorage } from '@vueuse/core'
import { basename } from 'pathe'
import * as v from 'valibot'
import { computed } from 'vue'

import { DOCUMENT_EXTENSIONS } from '@open-pencil/core/io'
import type { DocumentKind } from '@open-pencil/scene-graph'

import { getVersionStore } from '@/app/document/versions/store'
import {
  DEFAULT_STORAGE_PROFILE,
  storageLocationOf,
  storageProfileId,
  type StorageDocumentBinding,
  type StorageProviderID
} from '@/app/integrations/storage'
import { isTauri } from '@/app/tauri/env'

import { isBrowserFileGone } from './browser'
import { recentFilesAvailable, recentFilesLimit } from './preferences'
import { recentDocumentViewSchema } from './schema'
import { clearRecentFileThumbnails } from './thumbnails'

const RECENT_DOCUMENTS_STORAGE_KEY = 'open-pencil:recent-documents'

export type RecentDocumentView = v.InferOutput<typeof recentDocumentViewSchema>

export interface RecentLocalDocument {
  id: string
  kind: 'local'
  path: string
  name: string
  updatedAt: string
  /** A design or a board; entries recorded before this was kept have none. */
  documentKind?: DocumentKind
  view?: RecentDocumentView
}

export interface RecentStorageDocument {
  id: string
  kind: 'storage'
  providerId: StorageProviderID
  profileId?: string
  containerId?: string
  documentId: string
  name: string
  updatedAt: string
  /** A design or a board; entries recorded before this was kept have none. */
  documentKind?: DocumentKind
  view?: RecentDocumentView
}

/** A file picked or dropped in a browser, which gives a handle to it and no path. */
export interface RecentPickedDocument {
  /** What the handle is kept under (`VersionStore.fileId`). */
  id: string
  kind: 'picked'
  name: string
  updatedAt: string
  documentKind: DocumentKind
  view?: RecentDocumentView
}

export type RecentDocument = RecentLocalDocument | RecentPickedDocument | RecentStorageDocument

export const recentDocuments = useLocalStorage<RecentDocument[]>(RECENT_DOCUMENTS_STORAGE_KEY, [])

function fileName(path: string): string {
  return basename(path) || path
}

function localDocumentId(path: string): string {
  return `local:${path}`
}

function storageDocumentId(binding: StorageDocumentBinding): string {
  const profileId = storageProfileId(binding)
  // Documents of single-account providers keep the IDs they had before profiles existed.
  return profileId === DEFAULT_STORAGE_PROFILE
    ? `storage:${binding.providerId}:${binding.documentId}`
    : `storage:${binding.providerId}:${profileId}:${binding.documentId}`
}

function normalizedRecentDocuments(): RecentDocument[] {
  return recentDocuments.value.slice(0, recentFilesLimit.value)
}

export const recentFiles = computed<RecentDocument[]>(normalizedRecentDocuments)

export const recentLocalFilePaths = computed<string[]>(() =>
  normalizedRecentDocuments().flatMap((document) =>
    document.kind === 'local' ? [document.path] : []
  )
)

function remember(document: RecentDocument): void {
  const others = normalizedRecentDocuments().filter((recent) => recent.id !== document.id)
  const previous = recentDocuments.value.find((recent) => recent.id === document.id)
  // Opening or saving a document again keeps the view it was left at.
  const view = document.view ?? previous?.view
  recentDocuments.value = [view ? { ...document, view } : document, ...others].slice(
    0,
    recentFilesLimit.value
  )
}

/**
 * The recent-files id of an open document: a stored one by its binding, a file by its path; none
 * for a document that is neither, which recent files do not list.
 */
export function recentDocumentIdOf(
  path: string | null,
  binding: StorageDocumentBinding | null
): string | null {
  if (binding) return storageDocumentId(binding)
  return path ? localDocumentId(path) : null
}

/** Keeps the view a listed document was left at, without moving it up the list. */
export function rememberRecentDocumentView(id: string, view: RecentDocumentView): void {
  if (!recentDocuments.value.some((document) => document.id === id)) return
  recentDocuments.value = recentDocuments.value.map((document) =>
    document.id === id ? { ...document, view } : document
  )
}

/** The view a listed document was left at, if one was kept and stored intact. */
export function recentDocumentView(id: string): RecentDocumentView | null {
  const view: unknown = recentDocuments.value.find((document) => document.id === id)?.view
  const parsed = v.safeParse(recentDocumentViewSchema, view)
  return parsed.success ? parsed.output : null
}

/** What a file on this device is by its name; a design when its extension says nothing else. */
function localDocumentKind(path: string): DocumentKind {
  const lower = path.toLowerCase()
  if (lower.endsWith(`.${DOCUMENT_EXTENSIONS.board}`)) return 'board'
  return lower.endsWith(`.${DOCUMENT_EXTENSIONS.slides}`) ? 'slides' : 'design'
}

/**
 * A recent file's kind: as recorded, or for one recorded before kinds were, by its name on this
 * device and as a design elsewhere, as storage lists files whose kind they do not know.
 */
export function recentDocumentKind(document: RecentDocument): DocumentKind {
  if (document.documentKind) return document.documentKind
  return document.kind === 'local' ? localDocumentKind(document.path) : 'design'
}

/** Remembers a file opened or saved on this device, as the kind the opened document is. */
export function rememberRecentFile(path: string, documentKind: DocumentKind): void {
  remember({
    id: localDocumentId(path),
    kind: 'local',
    path,
    name: fileName(path),
    updatedAt: new Date().toISOString(),
    documentKind
  })
}

/**
 * Remembers a file by the handle the browser gave for it, where the app lists such files. A
 * browser that cannot keep the handle leaves the file out of the list, and the document open.
 */
export async function rememberPickedFile(
  handle: FileSystemFileHandle,
  documentKind: DocumentKind
): Promise<void> {
  if (!recentFilesAvailable()) return
  try {
    remember({
      id: await getVersionStore().fileId(handle),
      kind: 'picked',
      name: handle.name,
      updatedAt: new Date().toISOString(),
      documentKind
    })
  } catch (error) {
    console.warn('[Recent files] Could not remember a file', error)
  }
}

export function rememberRecentStorageDocument(
  binding: StorageDocumentBinding,
  name: string,
  documentKind: DocumentKind
): void {
  remember({
    id: storageDocumentId(binding),
    kind: 'storage',
    ...storageLocationOf(binding),
    documentId: binding.documentId,
    name,
    updatedAt: new Date().toISOString(),
    documentKind
  })
}

export function forgetRecentDocument(id: string): void {
  recentDocuments.value = normalizedRecentDocuments().filter((document) => document.id !== id)
}

export function forgetRecentFile(path: string): void {
  forgetRecentDocument(localDocumentId(path))
}

export function forgetRecentStorageDocument(binding: StorageDocumentBinding): void {
  forgetRecentDocument(storageDocumentId(binding))
}

/** An entry as it was when checked: one opened or saved again since then is a new version. */
function entryVersion(document: RecentDocument): string {
  return `${document.id}\0${document.updatedAt}`
}

/** The listed files that the desktop system says are gone. */
async function missingDesktopFiles(): Promise<RecentDocument[]> {
  const checked = recentDocuments.value.filter((document) => document.kind === 'local')
  if (checked.length === 0) return []
  try {
    const paths = await invoke<string[]>('missing_recent_files', {
      paths: checked.map((document) => document.path)
    })
    const missing = new Set(paths)
    return checked.filter((document) => missing.has(document.path))
  } catch (error) {
    console.warn('[Recent files] Could not check for missing files', error)
    return []
  }
}

/** The listed files that are gone from where a browser app reaches them. */
async function missingBrowserFiles(): Promise<RecentDocument[]> {
  const checked = recentDocuments.value.filter((document) => document.kind !== 'storage')
  const gone = await Promise.all(checked.map(isBrowserFileGone))
  return checked.filter((_document, index) => gone[index])
}

/**
 * Forgets files on this device that the system says are gone. One it cannot look up for another
 * reason is kept, and so is an entry opened or saved again while the check ran.
 */
export async function forgetMissingRecentFiles(): Promise<void> {
  if (!recentFilesAvailable()) return
  const missing = await (isTauri() ? missingDesktopFiles() : missingBrowserFiles())
  const gone = new Set(missing.map(entryVersion))
  if (gone.size === 0) return
  recentDocuments.value = recentDocuments.value.filter(
    (document) => !gone.has(entryVersion(document))
  )
}

export async function clearRecentFiles(): Promise<void> {
  recentDocuments.value = []
  await clearRecentFileThumbnails()
}

export function recentLocalFileAt(index: number): string | null {
  return recentLocalFilePaths.value[index] ?? null
}
