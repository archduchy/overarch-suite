import * as v from 'valibot'

import type { SceneNode } from '@open-pencil/scene-graph'

import type { FigmaAPI } from '#core/figma-api'
import { graphOf } from '#core/figma-api/graph'
import type { RobloxScreen } from '#core/io/formats/roblox/screen'
import type { RobloxExportOptions } from '#core/io/formats/roblox/types'
import { defineTool, nodeNotFound, toolNumber } from '#core/tools/schema'

const MOST_CHARACTERS = 200_000
const FEWEST_CHARACTERS = 12_000

const KINDS = ['test_screen', 'pictures', 'motion', 'read_screen'] as const

/** The arguments each kind takes besides `id` and `path`. */
const TAKEN: Readonly<Record<(typeof KINDS)[number], readonly string[]>> = {
  test_screen: ['text', 'background', 'motion'],
  pictures: ['text', 'background', 'pictures', 'max_characters'],
  motion: ['text', 'background'],
  read_screen: ['screen']
}

type Options = Pick<RobloxExportOptions, 'text' | 'background'>

async function motionResult(figma: FigmaAPI, node: SceneNode, options: Options) {
  const { screenMotion } = await import('#core/io/formats/roblox/motion')
  const { script, buttons, movements, left } = await screenMotion(graphOf(figma), node.id, options)
  return {
    script,
    facts: {
      buttons,
      movements,
      ...(left.length > 0 && { not_written: left })
    }
  }
}

/** The pictures a screen needs uploaded for a published game, and why layers became pictures. */
async function needsOf(screen: RobloxScreen) {
  const { uploadsOf } = await import('#core/io/formats/roblox/screen')
  const { ROBLOX_NOTES } = await import('#core/io/formats/roblox/notes')
  return {
    uploads: uploadsOf(screen),
    ...(screen.notes.length > 0 && {
      notes: screen.notes.map(({ kind, layers }) => ({ why: ROBLOX_NOTES[kind], layers }))
    })
  }
}

async function testScreen(figma: FigmaAPI, node: SceneNode, options: Options, moves: boolean) {
  const { convertScreen } = await import('#core/io/formats/roblox/screen')
  const { testScreenScript } = await import('#core/io/formats/roblox/scripts/test-screen')
  const screen = await convertScreen(graphOf(figma), node.id, { ...options, scale: 1 })
  const motion = moves ? await motionResult(figma, node, options) : null
  return {
    text: testScreenScript(screen, { motion: motion?.script }),
    ...(await needsOf(screen)),
    ...motion?.facts
  }
}

async function pictures(
  figma: FigmaAPI,
  node: SceneNode,
  options: Options,
  { names, most }: { names?: string[]; most?: number }
) {
  const { convertScreen } = await import('#core/io/formats/roblox/screen')
  const { picturesScript } = await import('#core/io/formats/roblox/scripts/pictures')
  const codec = figma.rasterCodec
  if (!codec) return { error: 'Pictures cannot be read back here' }
  const screen = await convertScreen(graphOf(figma), node.id, { ...options, scale: 1 })
  const known = screen.pictures.map(({ name }) => name)
  const unknown = names?.find((name) => !known.includes(name))
  if (unknown !== undefined)
    return { error: `The screen has no picture "${unknown}". It has: ${known.join(', ')}` }
  const chosen = names
    ? screen.pictures.filter(({ name }) => names.includes(name))
    : screen.pictures
  if (chosen.length === 0) return { error: `"${node.name}" needs no pictures in Roblox` }
  const made = picturesScript({ name: screen.name, pictures: chosen }, codec, most)
  return { text: made.script, pictures: made.pictures }
}

export const exportRobloxScript = defineTool({
  name: 'export_roblox_script',
  description:
    'A Luau script about a screen, for the Command Bar of Roblox Studio or its execute_luau tool, in the Studio you choose there; Emboss itself runs, saves, publishes, and uploads nothing. test_screen makes the layer as a test ScreenGui in StarterGui, in place of the one it made before, with its pictures still empty; uploads lists the pictures a published game needs uploaded, notes why layers became pictures. pictures then shows them in it through EditableImage without an upload, made smaller where the script would be too long. motion is a LocalScript for the ScreenGui with the looks of its buttons (instances whose component has variants for hover, pressed, and locked) and its keyframes; test_screen takes it in with motion: true. read_screen gives a ScreenGui of the open place as text for import_roblox_screen. not_written names what a script cannot do.',
  execution: { kind: 'async', mutation: 'none' },
  input: v.strictObject({
    kind: v.picklist(KINDS),
    id: v.optional(v.pipe(v.string(), v.description('The screen; every kind but read_screen'))),
    text: v.optional(
      v.pipe(
        v.picklist(['text', 'pictures']),
        v.description('As the Roblox export: text stays text (default) or becomes pictures')
      )
    ),
    background: v.optional(
      v.pipe(
        v.picklist(['parts', 'one']),
        v.description('As the Roblox export: the scenery in parts (default) or as one picture')
      )
    ),
    motion: v.optional(
      v.pipe(v.boolean(), v.description('test_screen: with the motion script inside'))
    ),
    pictures: v.optional(
      v.pipe(
        v.array(v.string()),
        v.minLength(1),
        v.description('pictures: only these, by name; all of them without it')
      )
    ),
    max_characters: v.optional(
      v.pipe(
        toolNumber(v.pipe(v.number(), v.minValue(FEWEST_CHARACTERS), v.maxValue(MOST_CHARACTERS))),
        v.description('pictures: the longest the script may be; 199,000 without it')
      )
    ),
    screen: v.optional(
      v.pipe(
        v.string(),
        v.description('read_screen: the name or path of the ScreenGui, where there are several')
      )
    ),
    path: v.optional(
      v.pipe(
        v.string(),
        v.description('Write the script (.luau, .lua, .txt) here instead of returning it')
      )
    )
  }),
  execute: async (figma, { kind, id, path: _path, ...args }) => {
    const other = Object.entries(args).find(
      ([name, value]) => value !== undefined && !TAKEN[kind].includes(name)
    )
    if (other) return { error: `kind: "${kind}" takes no ${other[0]}` }
    if (kind === 'read_screen') {
      if (id !== undefined) return { error: 'read_screen reads a screen of Studio, not a layer' }
      const { readScreenScript } = await import('#core/io/formats/roblox/scripts/read-screen')
      return { text: readScreenScript(args.screen), file_name: 'Read screen.luau' }
    }
    if (id === undefined) return { error: `kind: "${kind}" needs the id of a layer` }
    const node = graphOf(figma).getNode(id)
    if (!node) return nodeNotFound(id)
    const options = { text: args.text, background: args.background }
    if (kind === 'test_screen') {
      const made = await testScreen(figma, node, options, args.motion === true)
      return { ...made, file_name: `${node.name} test screen.luau` }
    }
    if (kind === 'pictures') {
      const made = await pictures(figma, node, options, {
        names: args.pictures,
        most: args.max_characters
      })
      return 'error' in made ? made : { ...made, file_name: `${node.name} pictures.luau` }
    }
    const { script, facts } = await motionResult(figma, node, options)
    if (script === null)
      return {
        error:
          `Nothing in "${node.name}" moves or changes under the pointer: it has no keyframes, and no instance of a component with variants such as State=Hover. ` +
          (facts.not_written?.join('; ') ?? '')
      }
    return { text: script, file_name: `${node.name} motion.luau`, ...facts }
  }
})
