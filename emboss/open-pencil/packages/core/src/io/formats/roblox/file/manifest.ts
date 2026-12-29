import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'

import type { RobloxNote, RobloxObject, RobloxPicture } from '#core/io/formats/roblox/types'

import { placeIn } from './model'
import type { RobloxValue } from './values'

const rounded = (value: number) => Number(value.toFixed(4)) + 0
const point = ({ x, y }: Vector) => ({ x: rounded(x), y: rounded(y) })
const lengths = ({ x, y }: Vector) => ({ width: rounded(x), height: rounded(y) })

function transparencyOf({ properties, picture, className }: RobloxObject): number {
  const names = {
    Frame: 'BackgroundTransparency',
    ImageLabel: picture ? 'ImageTransparency' : 'BackgroundTransparency',
    TextLabel: 'TextTransparency',
    CanvasGroup: 'GroupTransparency'
  } as const
  const value: RobloxValue | undefined = Object.hasOwn(properties, names[className])
    ? properties[names[className]]
    : undefined
  return value?.type === 'float' ? rounded(value.value) : 0
}

/** One object as `screen.json` tells of it, its place in the screen's pixels and in its holder. */
function layerEntry(object: RobloxObject, holder: Rect, screen: Rect, layer: number): object {
  const { box, anchor, text } = object
  const place = placeIn(box, holder, anchor)
  return {
    name: object.name,
    kind: object.role,
    layer,
    ...(object.picture && { picture: object.picture.file }),
    position: { x: rounded(box.x - screen.x), y: rounded(box.y - screen.y) },
    size: { width: rounded(box.width), height: rounded(box.height) },
    share: { position: point(place.position), size: lengths(place.size) },
    anchor: point(anchor),
    ...(object.rotation !== 0 && { rotation: rounded(object.rotation) }),
    transparency: transparencyOf(object),
    ...(text && {
      text: { value: text.text, font: text.font, size: rounded(text.size), lines: text.lines }
    }),
    ...(object.children.length > 0 && {
      children: object.children.map((child, index) =>
        layerEntry(child, object.list?.content ?? box, screen, index + 1)
      )
    })
  }
}

/** `screen.json`: what is where in the exported screen, for a person or a script to read. */
export function screenJSON(
  screen: RobloxObject,
  pictures: readonly RobloxPicture[],
  notes: readonly RobloxNote[]
): string {
  const { box } = screen
  return `${JSON.stringify(
    {
      format: 'emboss-roblox-screen',
      version: 1,
      about:
        'position and size are pixels of the design, from the top left of the screen. share is ' +
        'the same as a part of the layer above, from 0 to 1, by the anchor point. layer 1 is at ' +
        'the back.',
      name: screen.name,
      size: { width: rounded(box.width), height: rounded(box.height) },
      pictures: pictures.map(({ name, file, width, height }) => ({ name, file, width, height })),
      layers: screen.children.map((child, index) => layerEntry(child, box, box, index + 1)),
      notes: notes.map(({ kind, layers }) => ({ kind, layers: layers.map(({ name }) => name) }))
    },
    null,
    2
  )}\n`
}
