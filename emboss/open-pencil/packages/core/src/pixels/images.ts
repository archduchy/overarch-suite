import type { SceneGraph } from '@open-pencil/scene-graph'
import {
  isLazyImageName,
  UnreadableImageError,
  type LazyImages
} from '@open-pencil/scene-graph/images'
import { layerMediaHashes } from '@open-pencil/scene-graph/transfer'

import type { PictureStore } from './store'

type Entry = [string, Uint8Array]

/**
 * A document's images once something in it was painted: the files it had, and the painted pictures,
 * whose PNGs are made only when read. Going through all of them gives the painted pictures layers
 * show and leaves out states that only undo still holds, so no copy or file ever carries those.
 */
export class PictureImages extends Map<string, Uint8Array> implements LazyImages {
  constructor(
    private readonly graph: SceneGraph,
    readonly stored: Map<string, Uint8Array>,
    readonly store: PictureStore
  ) {
    super()
  }

  isLazy(name: string): boolean {
    return this.store.made(name)
  }

  /** The painted pictures layers show now, found anew each time, as any edit may change them. */
  used(): Set<string> {
    const names = new Set<string>()
    for (const node of this.graph.getAllNodes()) {
      for (const hash of layerMediaHashes(node)) {
        if (isLazyImageName(hash) && this.store.has(hash)) names.add(hash)
      }
    }
    return names
  }

  async prepare(): Promise<void> {
    // Layers may show other pictures by the time these are ready, as while someone paints on.
    const prepared = new Set<string>()
    const missingNow = () => [...this.used()].filter((name) => !prepared.has(name))
    for (let names = missingNow(); names.length > 0; names = missingNow()) {
      // oxlint-disable-next-line no-await-in-loop -- what is still missing is known only then
      await this.store.prepare(names)
      for (const name of names) prepared.add(name)
    }
    const missing = (name: string) =>
      this.store.made(name) && !this.store.readable(name) && !this.stored.has(name)
    for (const node of this.graph.getAllNodes()) {
      if (layerMediaHashes(node).some(missing)) throw new UnreadableImageError(node.name)
    }
  }

  share(): Map<string, Uint8Array> {
    return new Map(this)
  }

  override get(name: string): Uint8Array | undefined {
    return (isLazyImageName(name) ? this.store.png(name) : undefined) ?? this.stored.get(name)
  }

  override has(name: string): boolean {
    return this.store.has(name) || this.stored.has(name)
  }

  override set(name: string, bytes: Uint8Array): this {
    if (!this.store.has(name)) this.stored.set(name, bytes)
    return this
  }

  override delete(name: string): boolean {
    return this.stored.delete(name)
  }

  override clear(): void {
    this.stored.clear()
  }

  override get size(): number {
    return this.stored.size + this.used().size
  }

  override *entries(): MapIterator<Entry> {
    yield* this.stored.entries()
    for (const name of this.used()) {
      const png = this.store.png(name)
      if (png) yield [name, png]
    }
  }

  override *keys(): MapIterator<string> {
    yield* this.stored.keys()
    yield* this.used()
  }

  override *values(): MapIterator<Uint8Array> {
    for (const [, bytes] of this.entries()) yield bytes
  }

  override [Symbol.iterator](): MapIterator<Entry> {
    return this.entries()
  }

  override forEach(
    visit: (bytes: Uint8Array, name: string, map: Map<string, Uint8Array>) => void,
    thisArg?: unknown
  ): void {
    for (const [name, bytes] of this.entries()) visit.call(thisArg, bytes, name, this)
  }
}

/** The painted pictures of `graph`, when it has any. */
export function pictureStoreOf(graph: SceneGraph): PictureStore | null {
  return graph.images instanceof PictureImages ? graph.images.store : null
}
