import { quotedName } from '@/app/ai/quoted-name'
import { isDiskPath } from '@/app/document/io/served'
import type { DocumentSourceIdentity } from '@/app/document/io/types'
import { handlesMatch, pathsMatch } from '@/app/tabs/open/identity'

/** An open document, by what its file is known by. */
export interface OpenDocument {
  state: { documentName: string }
  getDocumentFilePath: () => string | null
  getSourceIdentity: () => DocumentSourceIdentity
}

let openDocuments: () => readonly OpenDocument[] = () => []

/** Tells saves which documents are open. Named by the tabs, which this folder cannot import. */
export function listOpenDocumentsFrom(list: () => readonly OpenDocument[]): void {
  openDocuments = list
}

/** The file a save was to write belongs to another open document, which would later write it too. */
export class FileHeldError extends Error {
  constructor(file: string, name: string) {
    super(
      `"${file}" is open as ${quotedName(name)}, so another document cannot be saved there. ` +
        'Close that one first, or save under another name.'
    )
    this.name = 'FileHeldError'
  }
}

function others(state: OpenDocument['state']): OpenDocument[] {
  return openDocuments().filter((document) => document.state !== state)
}

/**
 * Refuses to save the document of `state` to the file at `path` while another document has it.
 * It answers at once, so of two saves to one new file the second finds the first.
 */
export function assertPathFree(state: OpenDocument['state'], path: string): void {
  const holder = others(state).find((document) =>
    [document.getDocumentFilePath(), document.getSourceIdentity().path].some(
      (held) => isDiskPath(held) && pathsMatch(held, path)
    )
  )
  if (holder) throw new FileHeldError(path, holder.state.documentName)
}

/** The same for a file the browser gave out. */
export async function assertHandleFree(
  state: OpenDocument['state'],
  handle: FileSystemFileHandle
): Promise<void> {
  for (const document of others(state)) {
    if (await handlesMatch(document.getSourceIdentity().handle, handle)) {
      throw new FileHeldError(handle.name, document.state.documentName)
    }
  }
}
