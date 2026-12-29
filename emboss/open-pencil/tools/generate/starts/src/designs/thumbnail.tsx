/** @jsxImportSource @open-pencil/design-jsx */
/**
 * The picture on a video: the same build after one hour and after a hundred. It has to work at the
 * size of a stamp, so it says only two numbers, and nothing sits where the play time is shown.
 */
import { defineVars, Frame, type TreeNode } from '@open-pencil/design-jsx'

import { beforeAndAfter } from '../art/builds'
import type { StartDesign } from '../kit/design'
import { picture } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Before: '#D4D9E1',
  'Before text': '#22262F',
  'After text': '#FFE24D',
  'Art/Grey wall': '#A9B1BE',
  'Art/Grey shade': '#8A93A3',
  'Art/Grey field': '#B9C0CB',
  'Art/Grey door': '#5F6878',
  'Art/Cut': '#FFFFFF',
  'Art/Evening': '#3A1C8C',
  'Art/Sunset': '#8A35B8',
  'Art/Sun': '#FFB23E',
  'Art/Hill': '#5A2399',
  'Art/Ground': '#24104F',
  'Art/Wall': '#FFE6C7',
  'Art/Wall shade': '#E3AE97',
  'Art/Roof': '#FF5470',
  'Art/Roof shade': '#CC2F59',
  'Art/Window': '#7A3AA8',
  'Art/Door': '#3B1A5E'
})

const styles = {
  Number: { size: 232, weight: 900, line: 192, tracking: -4 },
  Word: { size: 88, weight: 900, line: 88, tracking: -3 }
} satisfies TypeStyles

const write = writer(styles)

async function draw(): Promise<TreeNode> {
  return (
    <Frame
      name="Thumbnail"
      flex="row"
      w={1280}
      h={720}
      px={64}
      pt={40}
      justify="between"
      bg={c.Before}
      overflow="hidden"
    >
      {picture(
        'Before and after',
        [1280, 720],
        1280,
        (pen) =>
          beforeAndAfter(pen, {
            plain: c['Art/Grey wall'],
            plainDark: c['Art/Grey shade'],
            plainGround: c['Art/Grey field'],
            plainDoor: c['Art/Grey door'],
            divider: c['Art/Cut'],
            evening: c['Art/Evening'],
            sunset: c['Art/Sunset'],
            sun: c['Art/Sun'],
            hill: c['Art/Hill'],
            ground: c['Art/Ground'],
            wall: c['Art/Wall'],
            wallDark: c['Art/Wall shade'],
            roof: c['Art/Roof'],
            roofDark: c['Art/Roof shade'],
            window: c['Art/Window'],
            door: c['Art/Door']
          }),
        { position: 'absolute', x: 0, y: 0 }
      )}
      <Frame name="Before" flex="col" w="hug" h="hug">
        {write('Number', '1', c['Before text'])}
        {write('Word', 'hour', c['Before text'])}
      </Frame>
      <Frame name="After" flex="col" w="hug" minW={496} h="hug">
        {write('Number', '100', c['After text'])}
        {write('Word', 'hours', c['After text'])}
      </Frame>
    </Frame>
  )
}

export const THUMBNAIL: StartDesign = {
  id: 'thumbnail',
  name: 'Thumbnail',
  size: [1280, 720],
  canvas: '#15161B',
  styles,
  draw
}
