import type { SceneNode } from '@open-pencil/scene-graph'

import type { EditorStore } from '@/app/editor/active-store'

import { pictureOf } from '../picture/shown'
import { pictureMode } from './state'

/**
 * The way into picture mode for the rest of the editor. Everything behind it, the tools and the
 * engine that paints, is loaded with the first picture somebody opens.
 */
const loadOpening = () => import('./open')

/** Layers whose own double click does nothing else, so a picture on them may take it. */
const PLAIN: ReadonlySet<SceneNode['type']> = new Set(['RECTANGLE', 'ROUNDED_RECTANGLE', 'ELLIPSE'])

/** A double click on the canvas: opens the layer when it is there to show a picture. */
export function openOnDoubleClick(store: EditorStore, node: SceneNode): void {
  if (PLAIN.has(node.type) && pictureOf(node)) void openPictureLayer(store, node.id)
}

export async function openPictureLayer(store: EditorStore, nodeId: string): Promise<boolean> {
  return (await loadOpening()).openPicture(store, nodeId)
}

/** Opens the mask of a layer's picture, to paint on it. */
export async function openPictureMask(store: EditorStore, nodeId: string): Promise<boolean> {
  return (await loadOpening()).openPicture(store, nodeId, 'mask')
}

/** Opens a layer's picture to cut it out between two lines. */
export async function cutOutPicture(store: EditorStore, nodeId: string): Promise<void> {
  if (!(await openPictureLayer(store, nodeId))) return
  await (await import('./cutout')).startCutout(store, pictureMode(store))
}

/** Opens the one selected picture, or says that one has to be selected. */
export async function openSelectedPicture(store: EditorStore): Promise<boolean> {
  return (await loadOpening()).openSelectedPicture(store)
}

/** Shows the selected layers as one picture; they stay, hidden, under it. */
export async function turnIntoPicture(store: EditorStore): Promise<void> {
  await (await import('./new')).turnIntoPicture(store)
}

const loadClipboard = () => import('./clipboard')

export async function copyFromPicture(store: EditorStore): Promise<void> {
  await (await loadClipboard()).copyFromPicture(store)
}

export async function cutFromPicture(store: EditorStore): Promise<void> {
  await (await loadClipboard()).cutFromPicture(store)
}

export async function pasteIntoPicture(store: EditorStore, file: Blob | null): Promise<void> {
  await (await loadClipboard()).pasteIntoPicture(store, file)
}

export async function pasteClipboardIntoPicture(store: EditorStore): Promise<void> {
  await (await loadClipboard()).pasteClipboardIntoPicture(store)
}
