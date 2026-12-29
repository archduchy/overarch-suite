import type { SceneNode } from '@open-pencil/scene-graph'

import type { RobloxFont } from '#core/io/formats/roblox/fonts'
import type { RobloxFontSwap, RobloxNote, RobloxNoteKind } from '#core/io/formats/roblox/types'

/** What the person is told about an export, gathered while its layers are converted. */
export class ExportNotes {
  readonly #layers = new Map<RobloxNoteKind, Map<string, string>>()
  readonly #swaps = new Map<string, RobloxFontSwap>()

  add(kind: RobloxNoteKind, node: Pick<SceneNode, 'id' | 'name'>): void {
    const layers = this.#layers.get(kind) ?? new Map<string, string>()
    layers.set(node.id, node.name)
    this.#layers.set(kind, layers)
  }

  usesFonts(node: Pick<SceneNode, 'id' | 'name'>, fonts: readonly RobloxFont[]): void {
    for (const font of fonts) {
      if (font.replaces !== null)
        this.#swaps.set(font.replaces, { from: font.replaces, to: font.family })
      if (font.lostItalic) this.add('no-italic', node)
    }
  }

  get notes(): RobloxNote[] {
    return [...this.#layers].map(([kind, layers]) => ({
      kind,
      layers: [...layers].map(([id, name]) => ({ id, name }))
    }))
  }

  get swaps(): RobloxFontSwap[] {
    return [...this.#swaps.values()].sort((a, b) => a.from.localeCompare(b.from, 'en'))
  }
}
