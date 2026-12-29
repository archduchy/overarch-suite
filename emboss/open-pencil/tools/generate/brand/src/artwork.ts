import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { stringToSvg as stringToSVG } from '@realfavicongenerator/generate-favicon'
import type { ImageAdapter } from '@realfavicongenerator/generate-favicon'
import { getNodeImageAdapter } from '@realfavicongenerator/image-adapter-node'
import sharp from 'sharp'

import { brand } from './config.ts'

const TILE = 1024

/**
 * The logo's files in `assets/brand/`, each any plain SVG on a transparent background. Only
 * `mark.svg` is required; a missing file is made from the ones there are.
 */
export async function loadArtwork(root: string) {
  const read = async (name: string) => {
    const path = join(root, 'assets/brand', name)
    return existsSync(path) ? readFile(path, 'utf8') : undefined
  }
  const main = await readFile(join(root, 'assets/brand/mark.svg'), 'utf8')
  const smallMaster = await read('mark-micro.svg')
  const darkMaster = await read('mark-dark.svg')
  const monoMaster = (await read('mark-mono.svg')) ?? main
  const micro = smallMaster ?? main
  const dark = darkMaster ?? main
  return {
    adapter: await getNodeImageAdapter(),
    main,
    micro,
    dark,
    microDark: (await read('mark-micro-dark.svg')) ?? (darkMaster && !smallMaster ? dark : micro),
    mono: flatten(monoMaster, brand.monoLight),
    monoDark: flatten(monoMaster, brand.monoDark)
  }
}

function viewBoxOf(root: string): string {
  const attribute = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`).exec(root)?.[1]
  const viewBox = attribute('viewBox')
  if (viewBox) return viewBox.trim()
  const width = Number.parseFloat(attribute('width') ?? '')
  const height = Number.parseFloat(attribute('height') ?? '')
  if (!(width > 0 && height > 0))
    throw new Error('A brand SVG needs a viewBox, or a width and height')
  return `0 0 ${width} ${height}`
}

/** The artwork's silhouette in one colour, whatever its shapes are painted with. */
export function flatten(source: string, color: string): string {
  const root = /<svg\b[^>]*>/.exec(source)?.[0]
  if (!root) throw new Error('A brand SVG has no <svg> element')
  const viewBox = viewBoxOf(root)
  const [x, y, width, height] = viewBox.split(/[\s,]+/)
  // The namespaces the artwork's own markup may use, such as xlink.
  const namespaces = (root.match(/\sxmlns:\w+=["'][^"']*["']/g) ?? []).join('')
  const paint = (
    root.match(/\s(?:fill|stroke|style|class)(?:-[a-z]+)?=["'][^"']*["']/g) ?? []
  ).join('')
  const inner = source.slice(source.indexOf(root) + root.length, source.lastIndexOf('</svg>'))
  return [
    `<svg xmlns="http://www.w3.org/2000/svg"${namespaces} viewBox="${viewBox}">`,
    `<filter id="brand-flat" filterUnits="userSpaceOnUse" x="${x}" y="${y}" width="${width}" height="${height}" color-interpolation-filters="sRGB">`,
    `<feFlood flood-color="${color}"/><feComposite in2="SourceAlpha" operator="in"/></filter>`,
    `<g filter="url(#brand-flat)"><g${paint}>${inner.trim()}</g></g>`,
    '</svg>',
    ''
  ].join('\n')
}

/** How far from the center the artwork's paint reaches, as a part of its width. */
export async function reach(source: string): Promise<number> {
  const size = 512
  const { data } = await sharp(Buffer.from(source))
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let farthest = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (data[(y * size + x) * 4 + 3] < 8) continue
      farthest = Math.max(farthest, Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2))
    }
  }
  if (farthest === 0) throw new Error('A brand SVG draws nothing')
  return farthest / size
}

type TileKind = 'web' | 'maskable' | 'tile' | 'desktop'

function markScale(kind: TileKind): number {
  if (kind === 'maskable') return brand.maskableScale
  return kind === 'tile' ? brand.tileScale : brand.appScale
}

/** Shared rounded app icon; touch and maskable variants leave cropping to the platform. */
export async function appArtwork(source: string, adapter: ImageAdapter, kind: TileKind) {
  const svg = adapter.createSvg().size(TILE, TILE).viewbox(0, 0, TILE, TILE)
  const rounded = kind === 'tile' || kind === 'desktop'
  const inset = kind === 'desktop' ? brand.tileInset : 0
  const background = svg
    .rect(TILE - inset * 2, TILE - inset * 2)
    .move(inset, inset)
    .fill(brand.background)
  if (rounded) background.radius(brand.tileRadius)
  // A mark that fills its own box is drawn smaller, so a round platform mask never cuts it.
  const fitting = kind === 'maskable' ? brand.maskableReach / (await reach(source)) : 1
  const scale = Math.min(markScale(kind), fitting)
  const mark = stringToSVG(source, adapter)
  mark.viewbox(viewBoxOf(/<svg\b[^>]*>/.exec(source)?.[0] ?? ''))
  mark.size(TILE * scale, TILE * scale)
  mark.move((TILE * (1 - scale)) / 2, (TILE * (1 - scale)) / 2)
  svg.add(mark)
  return svg.svg()
}
