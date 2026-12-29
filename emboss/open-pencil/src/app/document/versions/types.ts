/** Why an automatic version was made: while editing, as the file was opened, or before a restore. */
export type VersionReason = 'edited' | 'opened' | 'restore'

/** A version of a document kept on this computer, without the document itself. */
export interface DocumentVersion {
  id: string
  /** Which document it is a version of; see `versionDocumentId`. */
  documentId: string
  /** The id the document's `.fig` carries, which copies share; missing on older versions. */
  rootId?: string
  documentName: string
  /** When it was made, as an ISO time. */
  createdAt: string
  /** The name the person gave it; null for an automatic version, which may be pruned. */
  name: string | null
  description: string
  reason: VersionReason
  /** The bytes of the document it holds. */
  size: number
}

/** The versions among `versions` to delete, chosen at once so no other window changes them. */
export type VersionSelection = (versions: readonly DocumentVersion[]) => readonly string[]

/** Where versions are kept. Every write either happens whole or leaves what was there. */
export interface VersionStore {
  /** A document's versions, newest first. */
  list(documentId: string): Promise<DocumentVersion[]>
  /** Every document's versions, in no order. */
  all(): Promise<DocumentVersion[]>
  read(id: string): Promise<Uint8Array | null>
  add(version: DocumentVersion, bytes: Uint8Array): Promise<void>
  /** Names or describes a version; null when it is gone. */
  edit(
    id: string,
    info: Pick<DocumentVersion, 'name' | 'description'>
  ): Promise<DocumentVersion | null>
  /** Deletes what `select` picks among every document's versions, and returns those deleted. */
  prune(select: VersionSelection): Promise<DocumentVersion[]>
  /** Gives a document's versions to another identity, as when it is first saved to a file. */
  reassign(from: string, to: string): Promise<void>
  /** The identity of the file a browser handle names, the same each time it is opened. */
  fileId(handle: FileSystemFileHandle): Promise<string>
  /** The handle `fileId` gave that identity to; null when none is kept. */
  file(id: string): Promise<FileSystemFileHandle | null>
}
