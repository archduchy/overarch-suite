import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkBrandAssets } from '#brand/check'
import { brand, repositoryRoot, webFiles } from '#brand/config'
import { generateDesktop } from '#brand/desktop'
import { canonicalIcns, icoSizes, validateFiles, validateMaskable } from '#brand/validate'
import { generateWeb } from '#brand/web'
import sharp from 'sharp'

const files = await generateWeb(repositoryRoot)

function file(name: string): Buffer {
  const bytes = files.get(name)
  if (!bytes) throw new Error(`Missing ${name}`)
  return bytes
}

const background = Buffer.from(brand.background.slice(1), 'hex')

/** The colours an SVG paints at full opacity, as `#RRGGBB`. */
async function paintedColors(svg: Buffer | undefined): Promise<string[]> {
  const pixels = await sharp(svg).ensureAlpha().raw().toBuffer()
  const colors = new Set<string>()
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset + 3] === 255)
      colors.add(
        `#${pixels
          .subarray(offset, offset + 3)
          .toString('hex')
          .toUpperCase()}`
      )
  }
  return [...colors]
}

describe('brand generation', () => {
  test('produces the web and docs contract, without taking ownership of the PWA manifest', async () => {
    await validateFiles(files, 'web')
    await validateFiles(files, 'docs')
    for (const name of webFiles) expect(files.has(name)).toBe(true)
    expect([...files.keys()].some((name) => name.endsWith('.webmanifest'))).toBe(false)
    expect(icoSizes(file('favicon.ico')).sort((a, b) => a - b)).toEqual([16, 32, 48])
  })

  test('takes any plain SVG and makes the files it lacks from the main mark', async () => {
    const root = await mkdtemp(join(tmpdir(), 'open-pencil-brand-art-'))
    const brandFile = (name: string, svg: string) =>
      writeFile(join(root, 'assets/brand', name), svg)
    const square = (attributes: string, paint: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><defs><linearGradient id="g"><stop stop-color="red"/></linearGradient></defs><g transform="scale(2)"><rect width="50" height="50" ${paint}/></g></svg>`
    try {
      await mkdir(join(root, 'assets/brand'), { recursive: true })
      // A mark that fills its box, with no viewBox and a gradient, as a design tool exports it.
      await brandFile('mark.svg', square('width="100" height="100"', 'fill="url(#g)"'))
      const one = await generateWeb(root)
      await validateFiles(one, 'web')
      const main = one.get('brand/mark.svg')
      for (const name of ['mark-micro', 'mark-dark', 'mark-micro-dark'])
        expect(one.get(`brand/${name}.svg`)).toEqual(main)
      expect(await paintedColors(one.get('brand/mark-mono.svg'))).toEqual([brand.monoLight])
      expect(await paintedColors(one.get('brand/mark-mono-dark.svg'))).toEqual([brand.monoDark])

      const dark = square('viewBox="0 0 100 100"', 'fill="#00FF00"')
      const micro = square('viewBox="0 0 100 100"', 'fill="#0000FF"')
      await brandFile('mark-dark.svg', dark)
      expect((await generateWeb(root)).get('brand/mark-micro-dark.svg')?.toString()).toBe(dark)
      await brandFile('mark-micro.svg', micro)
      const all = await generateWeb(root)
      expect(all.get('brand/mark-dark.svg')?.toString()).toBe(dark)
      expect(all.get('brand/mark-micro.svg')?.toString()).toBe(micro)
      expect(all.get('brand/mark-micro-dark.svg')?.toString()).toBe(micro)
      expect(all.get('brand/app-icon.svg')).toEqual(one.get('brand/app-icon.svg'))
      expect(all.get('brand/favicon.svg')).not.toEqual(one.get('brand/favicon.svg'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 30_000)

  test('keeps dark-mode favicon styling and one-colour artwork flat', async () => {
    expect(file('brand/favicon.svg').toString()).toContain('prefers-color-scheme: dark')
    expect(await paintedColors(file('brand/mark-mono.svg'))).toEqual([brand.monoLight])
    expect(await paintedColors(file('brand/mark-mono-dark.svg'))).toEqual([brand.monoDark])
  })

  test('shares the rounded tile across profile and any-purpose PWA assets', async () => {
    for (const [name, size] of [
      ['brand/app-icon-1024.png', 1024],
      ['brand/favicon-96x96.png', 96],
      ['brand/pwa-192.png', 192],
      ['brand/pwa-512.png', 512]
    ] as const) {
      const { data, info } = await sharp(file(name))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      expect([info.width, info.height]).toEqual([size, size])
      expect(data[3]).toBe(0)
      // No desktop-style inset: the background reaches the midpoint of each edge.
      for (const [x, y] of [
        [size / 2, 0],
        [0, size / 2],
        [size - 1, size / 2],
        [size / 2, size - 1]
      ]) {
        const edge = (y * size + x) * 4
        expect([...data.subarray(edge, edge + 4)]).toEqual([...background, 255])
      }
      const offset = (Math.round((size * 80) / 1024) * size + size / 2) * 4
      expect([...data.subarray(offset, offset + 4)]).toEqual([...background, 255])
    }
    const svg = await sharp(file('brand/app-icon.svg')).ensureAlpha().raw().toBuffer()
    const png = await sharp(file('brand/app-icon-1024.png')).ensureAlpha().raw().toBuffer()
    expect(svg.equals(png)).toBe(true)
  })

  test('rejects a transparent maskable icon', async () => {
    await expect(
      validateMaskable(await sharp(file('brand/mark.svg')).resize(512).png().toBuffer())
    ).rejects.toThrow('opaque')
  })

  test('rejects missing and wrong-size output', async () => {
    const missing = new Map(files)
    missing.delete('favicon.ico')
    await expect(validateFiles(missing, 'docs')).rejects.toThrow('Missing brand output')
    const wrong = new Map(files)
    wrong.set('apple-touch-icon.png', file('brand/pwa-512.png'))
    await expect(validateFiles(wrong, 'docs')).rejects.toThrow('apple-touch-icon.png')
  })

  test('validates native icon and StoreLogo dimensions', async () => {
    const desktop = await generateDesktop(repositoryRoot)
    await validateFiles(desktop, 'desktop')
    for (const name of ['icon.png', 'StoreLogo.png']) {
      const wrong = new Map(desktop)
      wrong.set(name, await sharp(file('brand/app-icon.svg')).resize(64, 64).png().toBuffer())
      await expect(validateFiles(wrong, 'desktop')).rejects.toThrow(name)
    }
  }, 30_000)

  test('web output is byte-reproducible across repeated adapter instances', async () => {
    await checkBrandAssets(repositoryRoot, ['web'])
  })

  test('normalizes ICNS frame ordering without changing frame bytes', () => {
    const chunk = (type: string) => {
      const buffer = Buffer.alloc(9)
      buffer.write(type)
      buffer.writeUInt32BE(9, 4)
      buffer[8] = 42
      return buffer
    }
    const a = chunk('ic07'),
      b = chunk('ic08')
    const header = Buffer.alloc(8)
    header.write('icns')
    header.writeUInt32BE(26, 4)
    expect(canonicalIcns(Buffer.concat([header, b, a]))).toEqual(Buffer.concat([header, a, b]))
    expect(() => canonicalIcns(Buffer.from('icns'))).toThrow('header')
    const bad = Buffer.concat([header, a, b])
    bad.writeUInt32BE(0, 12)
    expect(() => canonicalIcns(bad)).toThrow('chunk length')
  })

  test('rejects ICO frames that point outside their container', () => {
    const bad = Buffer.from(file('favicon.ico'))
    bad.writeUInt32LE(bad.length, 18)
    expect(() => icoSizes(bad)).toThrow('bounds')
  })
})
