/** @jsxImportSource @open-pencil/design-jsx */
/**
 * The title screen of a game about bringing boats home. The lighthouse does the pointing: its beam
 * crosses the night and falls on the title and the one bright button.
 */
import {
  Component,
  defineVars,
  Frame,
  Instance,
  property,
  type TreeNode
} from '@open-pencil/design-jsx'

import { harbor } from '../art/harbor'
import type { AddPart, StartDesign } from '../kit/design'
import { picture } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Night: '#0B1434',
  Text: '#FFF6DF',
  'Quiet text': '#C3CCEB',
  Amber: '#FFC24B',
  'Dark text': '#1B1530',
  Button: '#1B2A5E',
  'Button edge': '#42549A',
  'Art/Dusk': '#142452',
  'Art/Haze': '#213A78',
  'Art/Far hills': '#1A2F68',
  'Art/Near hills': '#122250',
  'Art/Sea': '#2A4A92',
  'Art/Middle waves': '#1C3676',
  'Art/Near waves': '#112453',
  'Art/Rock': '#0D1738',
  'Art/Rock light': '#33508F',
  'Art/Tower': '#F7ECD6',
  'Art/Tower shade': '#CFC0B8',
  'Art/Stripe': '#E8533F',
  'Art/Stripe shade': '#B73A35',
  'Art/Iron': '#1D2140',
  'Art/Light': '#FFD477',
  'Art/Lamp': '#FFF0BF',
  'Art/Moon': '#F4E8C8',
  'Art/Moon shade': '#D9CBAA',
  'Art/Sail': '#FFF6DF'
})

const styles = {
  'Game title': { size: 184, weight: 900, line: 160, tracking: -8 },
  Tagline: { size: 32, weight: 500, line: 40, tracking: -0.3 },
  'Main button': { size: 40, weight: 800, line: 48, tracking: -0.8 },
  Button: { size: 28, weight: 700, line: 36, tracking: -0.4 },
  Small: { size: 20, weight: 500, line: 28 }
} satisfies TypeStyles

const write = writer(styles)

async function draw(addPart: AddPart): Promise<TreeNode> {
  const mainButton = await addPart(
    <Component
      name="Main button"
      flex="row"
      w={440}
      h={104}
      px={36}
      justify="between"
      items="center"
      rounded={24}
      bg={c.Amber}
    >
      {write('Main button', property('Label', 'Play'), c['Dark text'])}
      {picture('Arrow', [32, 32], 32, (pen) => [
        pen.path(
          'Triangle',
          'M8 6 C8 3 10 2 13 3.5 L27 13 C30 15 30 17 27 19 L13 28.5 C10 30 8 29 8 26 Z',
          c['Dark text']
        )
      ])}
    </Component>
  )
  const button = await addPart(
    <Component
      name="Button"
      flex="row"
      w={440}
      h={72}
      px={36}
      items="center"
      rounded={20}
      bg={c.Button}
      stroke={c['Button edge']}
      strokeWidth={2}
    >
      {write('Button', property('Label', 'Button'), c.Text)}
    </Component>
  )

  return (
    <Frame
      name="Game menu"
      flex="col"
      w={1920}
      h={1080}
      px={128}
      pt={96}
      pb={64}
      justify="between"
      bg={c.Night}
      overflow="hidden"
    >
      {picture(
        'Harbor',
        [1920, 1080],
        1920,
        (pen) =>
          harbor(pen, {
            haze: c['Art/Haze'],
            dusk: c['Art/Dusk'],
            hillFar: c['Art/Far hills'],
            hillNear: c['Art/Near hills'],
            sea: c['Art/Sea'],
            seaMiddle: c['Art/Middle waves'],
            seaNear: c['Art/Near waves'],
            rock: c['Art/Rock'],
            rockLight: c['Art/Rock light'],
            tower: c['Art/Tower'],
            towerShade: c['Art/Tower shade'],
            stripe: c['Art/Stripe'],
            stripeShade: c['Art/Stripe shade'],
            iron: c['Art/Iron'],
            light: c['Art/Light'],
            lightCore: c['Art/Lamp'],
            moon: c['Art/Moon'],
            moonShade: c['Art/Moon shade'],
            sail: c['Art/Sail']
          }),
        { position: 'absolute', x: 0, y: 0 }
      )}
      <Frame name="Title and buttons" flex="col" w="hug" h="hug" gap={48}>
        <Frame name="Title" flex="col" w="hug" h="hug" gap={24}>
          {write('Game title', 'Lantern\nBay', c.Text, { name: 'Game title' })}
          {write('Tagline', 'Bring every boat home before the storm.', c['Quiet text'])}
        </Frame>
        <Frame name="Buttons" flex="col" w="hug" h="hug" gap={16}>
          <Instance of={mainButton} name="Play" properties={{ Label: 'Play' }} />
          <Instance of={button} name="New game" properties={{ Label: 'New game' }} />
          <Instance of={button} name="Settings" properties={{ Label: 'Settings' }} />
          <Instance of={button} name="Quit" properties={{ Label: 'Quit' }} />
        </Frame>
      </Frame>
      <Frame name="Bottom line" flex="row" w="fill" h="hug" justify="between" items="center">
        {write('Small', 'Night 12, 31 boats home', c['Quiet text'])}
        {write('Small', 'Version 1.2', c['Quiet text'])}
      </Frame>
    </Frame>
  )
}

export const GAME_MENU: StartDesign = {
  id: 'game-menu',
  name: 'Game menu',
  size: [1920, 1080],
  canvas: '#060B1F',
  styles,
  draw
}
