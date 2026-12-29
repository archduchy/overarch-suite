/** @jsxImportSource @open-pencil/design-jsx */
/**
 * What the player carries, shown as the bag it is in: an open leather backpack whose main pocket is
 * the grid and whose front pocket holds what is at hand. The chosen thing stands large beside it.
 */
import {
  Component,
  defineVars,
  Frame,
  Instance,
  property,
  type TreeNode
} from '@open-pencil/design-jsx'

import { SUPPLIES, type SupplyColors } from '../art/supplies'
import type { AddPart, StartDesign } from '../kit/design'
import { picture, type Pen } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Background: '#17211F',
  Panel: '#22302D',
  'Panel light': '#30423E',
  Text: '#FBF0DC',
  'Quiet text': '#B5C4BC',
  Amber: '#FFB547',
  'Dark text': '#23170E',
  'Bag/Leather': '#A8623A',
  'Bag/Leather light': '#C27A4B',
  'Bag/Leather dark': '#7A4226',
  'Bag/Stitches': '#EBC08E',
  'Bag/Inside': '#3A2118',
  'Bag/Slot': '#52301F',
  'Bag/Empty slot': '#452819',
  'Bag/Label': '#6B3820',
  'Art/Metal': '#C9D3D6',
  'Art/Metal dark': '#2B3436',
  'Art/Brass': '#F2B84B',
  'Art/Brass dark': '#C5842A',
  'Art/Flame': '#FF9D3C',
  'Art/Flame core': '#FFF1B8',
  'Art/Red': '#EE5A4C',
  'Art/Red dark': '#BC3A38',
  'Art/Green': '#4CC38A',
  'Art/Green dark': '#27936A',
  'Art/Blue': '#5AB0E8',
  'Art/Blue dark': '#2F7FBE',
  'Art/Violet': '#A47BE8',
  'Art/Violet dark': '#7450BE',
  'Art/Paper': '#F3DFB6',
  'Art/Paper dark': '#D3B481',
  'Art/Crust': '#D88F4A',
  'Art/Crust dark': '#A05F2B',
  'Art/White': '#FFFFFF'
})

const ART: SupplyColors = {
  metal: c['Art/Metal'],
  metalDark: c['Art/Metal dark'],
  brass: c['Art/Brass'],
  brassDark: c['Art/Brass dark'],
  flame: c['Art/Flame'],
  flameCore: c['Art/Flame core'],
  red: c['Art/Red'],
  redDark: c['Art/Red dark'],
  green: c['Art/Green'],
  greenDark: c['Art/Green dark'],
  blue: c['Art/Blue'],
  blueDark: c['Art/Blue dark'],
  violet: c['Art/Violet'],
  violetDark: c['Art/Violet dark'],
  paper: c['Art/Paper'],
  paperDark: c['Art/Paper dark'],
  crust: c['Art/Crust'],
  crustDark: c['Art/Crust dark'],
  white: c['Art/White']
}

const styles = {
  'Screen title': { size: 48, weight: 900, line: 56, tracking: -1.4 },
  'Item title': { size: 52, weight: 900, line: 60, tracking: -1.6 },
  Button: { size: 28, weight: 800, line: 36, tracking: -0.4 },
  Heading: { size: 24, weight: 700, line: 32, tracking: -0.3 },
  Body: { size: 22, weight: 500, line: 32 },
  Number: { size: 22, weight: 700, line: 32 },
  Count: { size: 20, weight: 800, line: 24 }
} satisfies TypeStyles

const write = writer(styles)

type SupplyName = keyof typeof SUPPLIES

const BAG_WIDTH = 1080
/** The bag's leather starts 20 below the top of its drawing; the panel beside it starts level with it. */
const PANEL_HEIGHT = 952 - 20
const SLOT = 132
const GAP = 12

/** The backpack itself, open toward the player: carry loop, straps, flap, body, and buckles. */
function backpack(pen: Pen): TreeNode[] {
  const buckle = (name: string, x: number) => [
    pen.rect(`${name} strap`, [x - 28, 20], [56, 196], c['Bag/Leather dark'], { rounded: 12 }),
    pen.rect(`${name} buckle`, [x - 40, 150], [80, 48], c['Art/Brass'], { rounded: 12 }),
    pen.rect(`${name} buckle hole`, [x - 24, 162], [48, 24], c['Bag/Leather dark'], { rounded: 6 }),
    pen.rect(`${name} pin`, [x - 4, 158], [8, 32], c['Art/Brass dark'], { rounded: 4 })
  ]
  return [
    pen.path(
      'Body',
      'M30 120 L1050 120 C1066 300 1080 640 1072 850 C1070 916 1030 952 966 952 L114 952 C50 952 10 916 8 850 C0 640 14 300 30 120 Z',
      c['Bag/Leather']
    ),
    pen.path(
      'Body shade',
      'M8 820 C120 892 960 892 1072 820 L1072 850 C1070 916 1030 952 966 952 L114 952 C50 952 10 916 8 850 Z',
      c['Bag/Leather dark']
    ),
    pen.path(
      'Flap',
      'M84 20 L996 20 C1040 20 1062 44 1064 88 L1070 178 C1072 206 1054 220 1026 220 L54 220 C26 220 8 206 10 178 L16 88 C18 44 40 20 84 20 Z',
      c['Bag/Leather light']
    ),
    pen.curve(
      'Flap stitches',
      'M30 172 L36 92 C38 58 56 40 90 40 L990 40 C1024 40 1042 58 1044 92 L1050 172',
      3,
      c['Bag/Stitches'],
      { dash: [16, 12] }
    ),
    pen.curve(
      'Body stitches',
      'M34 860 C42 906 70 930 120 930 L960 930 C1010 930 1038 906 1046 860',
      3,
      c['Bag/Stitches'],
      {
        dash: [16, 12]
      }
    ),
    ...buckle('Left', 800),
    ...buckle('Right', 940)
  ]
}

function slot(itemId: string, chosen: boolean): TreeNode {
  return (
    <Component
      name={chosen ? 'Chosen slot' : 'Slot'}
      flex="row"
      w={SLOT}
      h={SLOT}
      pr={12}
      pb={12}
      justify="center"
      items="center"
      rounded={20}
      bg={c['Bag/Slot']}
      stroke={chosen ? c.Amber : c['Bag/Label']}
      strokeWidth={chosen ? 4 : 2}
      overflow="hidden"
    >
      <Instance name="Item" of={property('Item', itemId)} />
      <Frame
        name="Count"
        flex="row"
        w={32}
        h={32}
        justify="center"
        items="center"
        rounded={12}
        bg={c['Bag/Inside']}
        position="absolute"
        x={SLOT - 36}
        y={SLOT - 36}
        constraints={{ horizontal: 'MAX', vertical: 'MAX' }}
        visible={property('Show count', true)}
      >
        {write('Count', property('Count', '1'), c.Text, { w: 'fill', textAlign: 'center' })}
      </Frame>
    </Component>
  )
}

/** The main pocket, left to right and top to bottom; the rest of its slots are free. */
const POCKET: ReadonlyArray<readonly [SupplyName, count: number]> = [
  ['apple', 6],
  ['lantern', 1],
  ['map', 1],
  ['potion', 3],
  ['rope', 1],
  ['mushroom', 9],
  ['key', 1],
  ['book', 1],
  ['fish', 4],
  ['gem', 2],
  ['bread', 5]
]
const POCKET_SLOTS = 18
const AT_HAND: ReadonlyArray<readonly [SupplyName, count: number]> = [
  ['spyglass', 1],
  ['bread', 2],
  ['potion', 1]
]
const AT_HAND_SLOTS = 6

const ITEM_NAMES: Record<SupplyName, string> = {
  lantern: 'Storm lantern',
  apple: 'Apple',
  key: 'Brass key',
  potion: 'Potion',
  mushroom: 'Mushroom',
  fish: 'Fish',
  map: 'Map',
  gem: 'Emerald',
  book: 'Night book',
  bread: 'Bread',
  rope: 'Rope',
  spyglass: 'Spyglass'
}

/** One line of the chosen thing's facts: a name, a bar, and a number. */
function statRow(): TreeNode {
  return (
    <Component name="Fact" flex="row" w={560} h={32} gap={20} items="center">
      {write('Body', property('Name', 'Fact'), c['Quiet text'], { grow: 1 })}
      {write('Number', property('Value', '10'), c.Text)}
    </Component>
  )
}

function details(parts: { main: string; other: string; fact: string }): TreeNode {
  return (
    <Frame
      name="Chosen item"
      flex="col"
      grow={1}
      h={PANEL_HEIGHT}
      gap={28}
      p={32}
      rounded={32}
      bg={c.Panel}
    >
      <Frame
        name="Item stand"
        flex="row"
        w="fill"
        grow={1}
        justify="center"
        items="center"
        rounded={24}
        bg={c['Panel light']}
        overflow="hidden"
      >
        {picture('Storm lantern', [340, 340], 340, (pen) => [
          pen.oval('Wide glow', [170, 170], [336, 336], c['Art/Flame'], { opacity: 0.14 }),
          pen.oval('Glow', [170, 178], [240, 240], c['Art/Flame'], { opacity: 0.24 }),
          pen.oval('Shadow', [170, 306], [170, 16], c['Art/Metal dark'], { opacity: 0.5 }),
          picture('Lantern', [100, 100], 256, (inner) => SUPPLIES.lantern(inner, ART), {
            position: 'absolute',
            x: 42,
            y: 68
          })
        ])}
      </Frame>
      <Frame name="About the item" flex="col" w="fill" h="hug" gap={12}>
        {write('Item title', 'Storm lantern', c.Text, { w: 'fill' })}
        {write(
          'Body',
          'Stays lit in wind and rain. Moths love it, so do not stand still for long.',
          c['Quiet text'],
          {
            w: 'fill'
          }
        )}
      </Frame>
      <Frame name="Facts" flex="col" w="fill" h="hug" gap={12}>
        <Instance
          of={parts.fact}
          name="Light"
          w="fill"
          properties={{ Name: 'Light', Value: '12 steps' }}
        />
        <Instance
          of={parts.fact}
          name="Oil"
          w="fill"
          properties={{ Name: 'Oil left', Value: '3 nights' }}
        />
        <Instance
          of={parts.fact}
          name="Weight"
          w="fill"
          properties={{ Name: 'Weight', Value: '1.2 kg' }}
        />
      </Frame>
      <Frame name="Buttons" flex="row" w="fill" h="hug" gap={16}>
        <Instance of={parts.main} name="Equip" grow={1} properties={{ Label: 'Equip' }} />
        <Instance of={parts.other} name="Drop" properties={{ Label: 'Drop' }} />
      </Frame>
    </Frame>
  )
}

async function draw(addPart: AddPart): Promise<TreeNode> {
  const items = new Map<SupplyName, string>()
  for (const [key, supply] of Object.entries(SUPPLIES)) {
    const name = key as SupplyName
    const id = await addPart(
      <Component name={`Item/${ITEM_NAMES[name]}`} flex="col" w={72} h={72}>
        {picture(ITEM_NAMES[name], [100, 100], 72, (pen) => supply(pen, ART))}
      </Component>
    )
    items.set(name, id)
  }
  const itemId = (name: SupplyName) => items.get(name) ?? ''
  const slotId = await addPart(slot(itemId('apple'), false))
  const chosenId = await addPart(slot(itemId('lantern'), true))
  const emptyId = await addPart(
    <Component
      name="Empty slot"
      flex="row"
      w={SLOT}
      h={SLOT}
      rounded={20}
      bg={c['Bag/Empty slot']}
    />
  )
  const fact = await addPart(statRow())
  const button = (name: string, main: boolean) => (
    <Component
      name={name}
      flex="row"
      w="hug"
      h={80}
      px={36}
      justify="center"
      items="center"
      rounded={20}
      bg={main ? c.Amber : c['Panel light']}
    >
      {write('Button', property('Label', 'Button'), main ? c['Dark text'] : c.Text)}
    </Component>
  )
  const main = await addPart(button('Main button', true))
  const other = await addPart(button('Button', false))

  const slots = (row: ReadonlyArray<readonly [SupplyName, number]>, size: number) =>
    Array.from({ length: size }, (_, index) => {
      if (index >= row.length) return <Instance of={emptyId} name={`Free slot ${index + 1}`} />
      const [name, count] = row[index]
      const properties = { Item: itemId(name), Count: String(count), 'Show count': count > 1 }
      const of = name === 'lantern' ? chosenId : slotId
      return <Instance of={of} name={ITEM_NAMES[name]} properties={properties} />
    })

  return (
    <Frame
      name="Inventory"
      flex="row"
      w={1920}
      h={1080}
      p={64}
      gap={56}
      items="end"
      bg={c.Background}
      overflow="hidden"
    >
      <Frame name="Backpack" flex="col" w={BAG_WIDTH} h="fill" px={104} gap={36} items="center">
        {picture('Leather bag', [1080, 952], BAG_WIDTH, backpack, {
          position: 'absolute',
          x: 0,
          y: 0
        })}
        <Frame name="Flap" flex="row" w="fill" h={220} pt={20} items="center">
          <Frame name="Bag title" flex="col" w="hug" h="hug" gap={4}>
            {write('Screen title', 'Backpack', c['Dark text'])}
            {write('Heading', '21 of 30 kg', c['Dark text'])}
          </Frame>
        </Frame>
        <Frame
          name="Main pocket"
          flex="row"
          wrap
          w={6 * SLOT + 5 * GAP + 48}
          h="hug"
          p={24}
          gap={GAP}
          rowGap={GAP}
          rounded={32}
          bg={c['Bag/Inside']}
        >
          {slots(POCKET, POCKET_SLOTS)}
        </Frame>
        <Frame name="Front pocket" flex="row" w="hug" h="hug" px={24} gap={GAP}>
          {slots(AT_HAND, AT_HAND_SLOTS)}
        </Frame>
      </Frame>
      {details({ main, other, fact })}
    </Frame>
  )
}

export const INVENTORY: StartDesign = {
  id: 'inventory',
  name: 'Inventory',
  size: [1920, 1080],
  canvas: '#0E1513',
  styles,
  draw
}
