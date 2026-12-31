import { removeFolder as remove } from '../lib/remove-folder.mjs'

/** Deletes a test's folder. An ended server on a busy PC holds its files for a while longer. */
export const removeFolder = (folder) => remove(folder, 30_000)
