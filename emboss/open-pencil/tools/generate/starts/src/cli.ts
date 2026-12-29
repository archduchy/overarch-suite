import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { buildStart, drawScreen, STARTS, withRenderer, writeStart } from './build'
import { checkStart, readStart } from './check'

/**
 * Writes the ready starts Home offers: `bun run generate:starts [folder for full-size pictures]`.
 * Each is a document and a small preview in `public/starts`; nothing is written when a check finds
 * something in one of them.
 */
/** `bun run` starts a script of the root package in the repository's root. */
const TARGET = resolve('public/starts')
const [pictures] = process.argv.slice(2)
const pictureFolder = pictures ? resolve(process.env.INIT_CWD ?? process.cwd(), pictures) : null

const written: Array<readonly [path: string, bytes: Uint8Array]> = []
const problems: string[] = []
for (const design of STARTS) {
  await withRenderer(async (renderer) => {
    const graph = await buildStart(design)
    const file = await writeStart(graph, renderer)
    const preview = await drawScreen(graph, renderer, 'preview')
    written.push([join(TARGET, `${design.id}.fig`), file])
    written.push([join(TARGET, `${design.id}.webp`), preview])
    if (pictureFolder) {
      const picture = await drawScreen(graph, renderer, 'full')
      written.push([join(pictureFolder, `${design.id}.png`), picture])
    }

    const findings = Object.entries(await checkStart(await readStart(file), renderer))
    const counts = findings.map(([check, found]) => `${check} ${found.length}`).join(', ')
    console.info(
      `${design.id}: file ${file.length} bytes, preview ${preview.length} bytes; ${counts}`
    )
    for (const [check, found] of findings) {
      for (const finding of found) problems.push(`${design.id}: ${check}: ${finding}`)
    }
  })
}

if (problems.length > 0) {
  throw new Error(`Nothing was written; the checks found:\n${problems.join('\n')}`)
}
await mkdir(TARGET, { recursive: true })
if (pictureFolder) await mkdir(pictureFolder, { recursive: true })
for (const [path, bytes] of written) await writeFile(path, bytes)
console.info(`Wrote ${written.length} files`)
