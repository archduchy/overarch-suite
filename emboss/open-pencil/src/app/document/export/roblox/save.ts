import { noop } from 'es-toolkit'

import { fileName } from '@open-pencil/core/io/file-names'
import type {
  RobloxExportOptions,
  RobloxPicture,
  RobloxScreen
} from '@open-pencil/core/io/formats/roblox'
import type { SceneGraph } from '@open-pencil/scene-graph'

import { saveExportedFile } from '@/app/document/export/files'
import { downloadBlob } from '@/app/document/io/browser'

/** The converter, loaded when the dialog first needs it. */
export const loadRoblox = () => import('@open-pencil/core/io/formats/roblox')

export type RobloxModule = Awaited<ReturnType<typeof loadRoblox>>

/** A converted screen with the converter that made it, which also writes its files. */
export interface MadeScreen {
  screen: RobloxScreen
  roblox: RobloxModule
}

export async function makeScreen(
  graph: SceneGraph,
  nodeId: string,
  options: Required<Pick<RobloxExportOptions, 'text' | 'scale' | 'background'>> &
    Pick<RobloxExportOptions, 'signal'>
): Promise<MadeScreen> {
  const roblox = await loadRoblox()
  return { roblox, screen: await roblox.convertScreen(graph, nodeId, options) }
}

/** `downloadBlob` that tells: the browser then picks the place, and the person has to be told. */
function downloadAnd(onDownload: () => void): typeof downloadBlob {
  return (...file) => {
    downloadBlob(...file)
    onDownload()
  }
}

/**
 * Saves the zip with the screen and its pictures; `false` means the person cancelled. Calls
 * `onDownload` when it went to the browser's downloads and not where the person said, as it also
 * does where making it took longer than a browser lets a click open a save window.
 */
export function saveScreen(
  { screen, roblox }: MadeScreen,
  onDownload: () => void = noop
): Promise<boolean> {
  return saveExportedFile(
    roblox.robloxArchive(screen),
    fileName(screen.name, { tail: ' for Roblox.zip', fallback: 'Screen' }),
    'ZIP',
    '.zip',
    'application/zip',
    downloadAnd(onDownload)
  )
}

/** Saves the Studio file alone, with the pictures' Roblox ids in it, as `saveScreen` does the zip. */
export function saveFilledScreen(
  { screen, roblox }: MadeScreen,
  ids: ReadonlyMap<string, string>,
  onDownload: () => void = noop
): Promise<boolean> {
  return saveExportedFile(
    new TextEncoder().encode(roblox.robloxModel(screen, ids)),
    roblox.robloxModelName(screen),
    'Roblox',
    '.rbxmx',
    'application/xml',
    downloadAnd(onDownload)
  )
}

/** The pictures of `names` that no line of `pasted` names, with or without a number. */
export function namesNotIn(
  pasted: string,
  names: readonly RobloxPicture['name'][],
  read: RobloxModule['readPictureIds']
): string[] {
  // A number on every line leaves only the names that are not there.
  const numbered = pasted.split('\n').map((line) => `${line} 1000000`)
  return read(numbered.join('\n'), names).missing
}

/** `pasted` with a line for every picture of `missing`, ready for its number. */
export function withNames(pasted: string, missing: readonly RobloxPicture['name'][]): string {
  const lines = pasted.split('\n').filter((line) => line.trim() !== '')
  const named = new Set(lines.map((line) => line.trim()))
  return [...lines, ...missing.filter((name) => !named.has(name)).map((name) => `${name} `)].join(
    '\n'
  )
}
