/** @jsxImportSource @open-pencil/design-jsx */
/**
 * The shop of a game as a market stall: a striped awning over a shelf of toys. The deal of the day
 * is the loud one; the goods are eight equal cards, each with its price on the button that buys it.
 */
import {
  Component,
  defineVars,
  Frame,
  Instance,
  property,
  type DesignVariable,
  type TreeNode
} from '@open-pencil/design-jsx'

import { coin, GOODS, treasure, type GoodsColors } from '../art/goods'
import type { AddPart, StartDesign } from '../kit/design'
import { picture, type Pen } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Background: '#FFF0D2',
  Card: '#FFFFFF',
  Text: '#2B1744',
  'Quiet text': '#6A5880',
  Sign: '#3A1D63',
  Deal: '#FFC93C',
  Price: '#157A43',
  'Tint/Sky': '#CBE8FF',
  'Tint/Pink': '#FFD3E1',
  'Tint/Mint': '#CDF2D6',
  'Tint/Lilac': '#E0D4FF',
  'Art/Awning': '#FF5C4D',
  'Art/Awning shade': '#E04438',
  'Art/Awning white': '#FFF9F0',
  'Art/Awning grey': '#EBDCD0',
  'Art/Red': '#FF5470',
  'Art/Red dark': '#D9365A',
  'Art/Gold': '#FFCF3F',
  'Art/Gold dark': '#F0A21E',
  'Art/Blue': '#2F8CFF',
  'Art/Blue dark': '#1C66D1',
  'Art/Green': '#2EBE73',
  'Art/Violet': '#8A5BFF',
  'Art/Violet dark': '#5B34C9',
  'Art/Orange': '#FF8A2A',
  'Art/White': '#FFFFFF',
  'Art/Grey': '#D5DAE6',
  'Art/Wood': '#C67A3E',
  'Art/Wood dark': '#8F4F28'
})

const ART: GoodsColors = {
  red: c['Art/Red'],
  redDark: c['Art/Red dark'],
  gold: c['Art/Gold'],
  goldDark: c['Art/Gold dark'],
  blue: c['Art/Blue'],
  blueDark: c['Art/Blue dark'],
  green: c['Art/Green'],
  violet: c['Art/Violet'],
  violetDark: c['Art/Violet dark'],
  orange: c['Art/Orange'],
  white: c['Art/White'],
  grey: c['Art/Grey'],
  ink: c.Text,
  wood: c['Art/Wood'],
  woodDark: c['Art/Wood dark']
}

const styles = {
  Sign: { size: 72, weight: 900, line: 80, tracking: -2.5 },
  'Deal title': { size: 56, weight: 900, line: 60, tracking: -2 },
  'Big price': { size: 36, weight: 800, line: 44, tracking: -0.8 },
  Coins: { size: 32, weight: 800, line: 40, tracking: -0.6 },
  'Item name': { size: 24, weight: 700, line: 32, tracking: -0.4 },
  Price: { size: 24, weight: 800, line: 32, tracking: -0.3 },
  Body: { size: 22, weight: 500, line: 32 },
  Label: { size: 20, weight: 700, line: 28 }
} satisfies TypeStyles

const write = writer(styles)

const STRIPES = 16
const STRIPE = 1920 / STRIPES

/** The awning over the stall: stripes that end in a row of round flaps. */
function awning(pen: Pen): TreeNode[] {
  const stripes = Array.from({ length: STRIPES }, (_, index) => {
    const red = index % 2 === 0
    const x = index * STRIPE
    return [
      pen.path(
        `${red ? 'Red' : 'White'} flap ${Math.floor(index / 2) + 1}`,
        `M${x} 128 L${x + STRIPE} 128 L${x + STRIPE} 148 C${x + STRIPE} 206 ${x} 206 ${x} 148 Z`,
        red ? c['Art/Awning shade'] : c['Art/Awning grey']
      ),
      pen.rect(
        `${red ? 'Red' : 'White'} stripe ${Math.floor(index / 2) + 1}`,
        [x, 0],
        [STRIPE, 136],
        red ? c['Art/Awning'] : c['Art/Awning white']
      )
    ]
  })
  return stripes.flat()
}

const card = { name: property('Name', 'Item name'), price: property('Price', '100') }

function coinPicture(size: number): TreeNode {
  return picture('Coin', [40, 40], size, (pen) => coin(pen, ART))
}

function itemCard(itemId: string): TreeNode {
  return (
    <Component name="Item card" flex="col" w={280} h="hug" p={12} gap={12} rounded={24} bg={c.Card}>
      <Instance name="Item" of={property('Item', itemId)} />
      <Frame name="Words" flex="col" w="fill" h="hug" gap={12} px={4}>
        {write('Item name', card.name, c.Text, { w: 'fill' })}
        <Frame
          name="Buy button"
          flex="row"
          w="fill"
          h={56}
          gap={8}
          justify="center"
          items="center"
          rounded={16}
          bg={c.Price}
        >
          {coinPicture(28)}
          {write('Price', card.price, c.Card)}
        </Frame>
      </Frame>
    </Component>
  )
}

function category(name: string, selected: boolean): TreeNode {
  return (
    <Component
      name={name}
      flex="row"
      w="hug"
      h={56}
      px={28}
      justify="center"
      items="center"
      rounded={32}
      bg={selected ? c.Text : c.Card}
    >
      {write('Label', property('Label', 'Category'), selected ? c.Card : c.Text)}
    </Component>
  )
}

type GoodsName = keyof typeof GOODS

const SHELF: ReadonlyArray<
  readonly [name: string, goods: GoodsName, tint: DesignVariable, price: string]
> = [
  ['Royal crown', 'crown', c['Tint/Lilac'], '900'],
  ['Rubber duck', 'duck', c['Tint/Sky'], '120'],
  ['Party hat', 'partyHat', c['Tint/Mint'], '250'],
  ['Balloon', 'balloon', c['Tint/Sky'], '80'],
  ['Coin magnet', 'magnet', c['Tint/Pink'], '400'],
  ['Giant donut', 'donut', c['Tint/Mint'], '300'],
  ['Jet pack', 'jetpack', c['Tint/Lilac'], '350'],
  ['Top hat', 'topHat', c['Tint/Pink'], '600']
]

function dealPanel(button: string): TreeNode {
  return (
    <Frame
      name="Deal of the day"
      flex="col"
      w={560}
      h="fill"
      p={32}
      justify="between"
      rounded={32}
      bg={c.Deal}
      overflow="hidden"
    >
      {picture(
        'Sunny floor',
        [560, 776],
        560,
        (pen) => [
          pen.oval('Light', [280, 270], [520, 520], c.Background, { opacity: 0.55 }),
          pen.oval('Inner light', [280, 270], [380, 380], c.Background, { opacity: 0.6 })
        ],
        { position: 'absolute', x: 0, y: 0 }
      )}
      <Frame name="Deal top" flex="row" w="fill" h="hug" justify="between" items="center">
        <Frame
          name="Deal label"
          flex="row"
          w="hug"
          h={44}
          px={20}
          items="center"
          rounded={24}
          bg={c.Sign}
        >
          {write('Label', 'Deal of the day', c.Card)}
        </Frame>
        {write('Label', 'Ends at 8:00 PM', c.Text)}
      </Frame>
      {picture('Treasure chest', [480, 380], 480, (pen) => treasure(pen, ART))}
      <Frame name="Deal words" flex="col" w="fill" h="hug" gap={24}>
        <Frame name="Deal name" flex="col" w="fill" h="hug" gap={8}>
          {write('Deal title', 'Treasure chest', c.Text, { w: 'fill' })}
          {write('Body', '1,000 coins, a ruby and a surprise hat.', c.Text, { w: 'fill' })}
        </Frame>
        <Instance of={button} name="Buy the chest" w="fill" properties={{ Label: 'Buy for 500' }} />
      </Frame>
    </Frame>
  )
}

async function draw(addPart: AddPart): Promise<TreeNode> {
  const items = new Map<string, string>()
  for (const [name, goods, tint] of SHELF) {
    const id = await addPart(
      <Component
        name={`Item/${name}`}
        flex="col"
        w={256}
        h={192}
        rounded={16}
        bg={tint}
        overflow="hidden"
      >
        {picture(name, [200, 150], 256, (pen) => GOODS[goods](pen, ART))}
      </Component>
    )
    items.set(name, id)
  }
  const cardId = await addPart(itemCard(items.get('Royal crown') ?? ''))
  const selected = await addPart(category('Selected category', true))
  const other = await addPart(category('Category', false))
  const button = await addPart(
    <Component
      name="Big button"
      flex="row"
      w={496}
      h={88}
      px={32}
      gap={12}
      justify="center"
      items="center"
      rounded={24}
      bg={c.Price}
    >
      {coinPicture(40)}
      {write('Big price', property('Label', 'Buy'), c.Card)}
    </Component>
  )

  return (
    <Frame name="Shop" flex="col" w={1920} h={1080} bg={c.Background} overflow="hidden">
      {picture('Awning', [1920, 192], 1920, awning, { position: 'absolute', x: 0, y: 0 })}
      <Frame
        name="Top bar"
        flex="row"
        w="fill"
        h={192}
        px={64}
        pb={24}
        justify="between"
        items="center"
      >
        <Frame
          name="Shop sign"
          flex="row"
          w="hug"
          h={112}
          px={48}
          items="center"
          rounded={24}
          bg={c.Sign}
        >
          {write('Sign', 'Toy market', c.Card)}
        </Frame>
        <Frame
          name="My coins"
          flex="row"
          w="hug"
          h={64}
          pl={12}
          pr={28}
          gap={12}
          items="center"
          rounded={32}
          bg={c.Card}
        >
          {coinPicture(40)}
          {write('Coins', '2,450', c.Text)}
        </Frame>
      </Frame>
      <Frame name="Stall" flex="row" w="fill" grow={1} px={64} pt={48} pb={64} gap={40}>
        {dealPanel(button)}
        <Frame name="Shelf" flex="col" grow={1} h="fill" justify="between">
          <Frame name="Categories" flex="row" w="fill" h="hug" gap={12}>
            <Instance of={selected} name="All toys" properties={{ Label: 'All toys' }} />
            <Instance of={other} name="Hats" properties={{ Label: 'Hats' }} />
            <Instance of={other} name="Boosts" properties={{ Label: 'Boosts' }} />
            <Instance of={other} name="Snacks" properties={{ Label: 'Snacks' }} />
          </Frame>
          <Frame name="Items" flex="row" wrap w="fill" h="hug" gap={24} rowGap={24}>
            {SHELF.map(([name, , , price]) => (
              <Instance
                of={cardId}
                name={name}
                properties={{ Name: name, Price: price, Item: items.get(name) ?? '' }}
              />
            ))}
          </Frame>
        </Frame>
      </Frame>
    </Frame>
  )
}

export const SHOP: StartDesign = {
  id: 'shop',
  name: 'Shop',
  size: [1920, 1080],
  canvas: '#F3DDB4',
  styles,
  draw
}
