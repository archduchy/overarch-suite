/** What `lstat` answers for a plain file. */
export const EMPTY_FILE_INFO = {
  isFile: false,
  isDirectory: false,
  isSymlink: false,
  size: 0,
  mtime: null,
  atime: null,
  birthtime: null,
  readonly: false
}

/** The decoded path a `write_file` call names in its headers. */
export function pathOf(options: unknown): string {
  const headers = (options as { headers?: { path?: string } } | undefined)?.headers
  return decodeURIComponent(headers?.path ?? '')
}

/**
 * The sizes of the files a save writes, for a mocked desktop app: `seen` hears every command, and
 * `lstat` answers as plugin-fs does, failing for a file that was never written.
 */
export function createSaveFiles() {
  const sizes = new Map<string, number>()
  return {
    seen(cmd: string, args: unknown, options: unknown) {
      if (cmd !== 'plugin:fs|write_file' || !(args instanceof Uint8Array)) return
      const path = pathOf(options)
      const append = JSON.stringify(options).includes('\\"append\\":true')
      sizes.set(path, (append ? (sizes.get(path) ?? 0) : 0) + args.byteLength)
    },
    lstat(path: string) {
      const size = sizes.get(path)
      if (size === undefined)
        throw new Error(
          `failed to get metadata of path: ${path} with error: The system cannot find the file specified. (os error 2)`
        )
      return { ...EMPTY_FILE_INFO, isFile: true, size }
    }
  }
}
