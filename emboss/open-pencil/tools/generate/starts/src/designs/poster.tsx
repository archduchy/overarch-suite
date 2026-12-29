/** @jsxImportSource @open-pencil/design-jsx */
/**
 * An event poster to print on A3: three words as wide as the sheet, one paper boat sailing right
 * under them, and all the facts in the water.
 */
import { defineVars, Frame, type TreeNode } from '@open-pencil/design-jsx'

import { regatta } from '../art/regatta'
import type { StartDesign } from '../kit/design'
import { picture } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Paper: '#FFD02E',
  Title: '#141C4A',
  'Text on water': '#FFFFFF',
  'Date on water': '#FFD02E',
  'Art/Boat': '#FFFFFF',
  'Art/Boat fold': '#DCE4F5',
  'Art/Boat inside': '#A9B7DB',
  'Art/Red boat': '#FF6141',
  'Art/Red boat fold': '#DD4227',
  'Art/Red boat inside': '#A92C18',
  'Art/Far water': '#3E86FF',
  'Art/Water': '#2456D6',
  'Art/Near water': '#141C4A'
})

const styles = {
  Title: { size: 272, weight: 900, line: 212, tracking: -14 },
  Date: { size: 44, weight: 900, line: 48, tracking: -1.4 },
  Place: { size: 28, weight: 700, line: 36, tracking: -0.5 },
  Details: { size: 20, weight: 500, line: 28 }
} satisfies TypeStyles

const write = writer(styles)

async function draw(): Promise<TreeNode> {
  return (
    <Frame
      name="Poster"
      flex="col"
      w={842}
      h={1191}
      px={48}
      pt={32}
      pb={48}
      justify="between"
      bg={c.Paper}
      overflow="hidden"
    >
      {picture(
        'River',
        [842, 1191],
        842,
        (pen) =>
          regatta(pen, {
            paper: c['Art/Boat'],
            fold: c['Art/Boat fold'],
            crease: c['Art/Boat inside'],
            red: c['Art/Red boat'],
            redDark: c['Art/Red boat fold'],
            redCrease: c['Art/Red boat inside'],
            farWater: c['Art/Far water'],
            water: c['Art/Water'],
            nearWater: c['Art/Near water']
          }),
        { position: 'absolute', x: 0, y: 0 }
      )}
      {write('Title', 'Paper\nBoat\nRace', c.Title, { name: 'Title', w: 'fill' })}
      <Frame name="Facts" flex="row" w="fill" h="hug" justify="between" items="end" gap={32}>
        <Frame name="When and where" flex="col" grow={1} h="hug" gap={8}>
          {write('Date', 'Sunday 6 June, 2 PM', c['Date on water'], { w: 'fill' })}
          {write('Place', 'Mill Bridge, on the south bank', c['Text on water'], { w: 'fill' })}
        </Frame>
        {write('Details', 'Free to enter.\nWe bring the paper.', c['Text on water'])}
      </Frame>
    </Frame>
  )
}

export const POSTER: StartDesign = {
  id: 'poster',
  name: 'Poster',
  size: [842, 1191],
  canvas: '#EADFC4',
  styles,
  draw
}
