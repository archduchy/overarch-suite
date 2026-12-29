/** @jsxImportSource @open-pencil/design-jsx */
/**
 * A plant care app. The plant that needs water is the hero: a tall one that leans into the card
 * where the answer is one tap. Everything else on the screen is quieter than that card.
 */
import {
  Component,
  defineVars,
  Frame,
  Instance,
  property,
  type TreeNode
} from '@open-pencil/design-jsx'

import { cactus, fern, leaf, pot, snakePlant, type PlantColors } from '../art/plants'
import type { AddPart, StartDesign } from '../kit/design'
import { picture, type Pen } from '../kit/pen'
import { writer, type TypeStyles } from '../kit/type'

const c = defineVars('Colors', {
  Background: '#F2F5EA',
  Card: '#FFFFFF',
  Text: '#14261D',
  'Quiet text': '#56665C',
  Forest: '#143D2C',
  'Forest light': '#1D5039',
  Lime: '#CDF56B',
  Outline: '#B9C4B6',
  'Tint/Green': '#DCEFD2',
  'Tint/Coral': '#FFE1D7',
  'Tint/Yellow': '#FAEEC0',
  'Art/Leaf': '#4DA56C',
  'Art/Leaf dark': '#2C7A50',
  'Art/Leaf light': '#8FD27F',
  'Art/Pot': '#FF7D5C',
  'Art/Pot dark': '#DE5F3F',
  'Art/Flower': '#FF9DB6'
})

const PLANT: PlantColors = {
  leaf: c['Art/Leaf'],
  leafDark: c['Art/Leaf dark'],
  leafLight: c['Art/Leaf light'],
  pot: c['Art/Pot'],
  potDark: c['Art/Pot dark'],
  flower: c['Art/Flower']
}

const styles = {
  'Big title': { size: 34, weight: 800, line: 40, tracking: -1 },
  'Card title': { size: 30, weight: 800, line: 34, tracking: -0.9 },
  Heading: { size: 19, weight: 700, line: 24, tracking: -0.3 },
  'Item name': { size: 17, weight: 600, line: 22, tracking: -0.2 },
  Button: { size: 16, weight: 700, line: 20, tracking: -0.1 },
  Body: { size: 14, weight: 500, line: 20 },
  Small: { size: 12, weight: 600, line: 16 }
} satisfies TypeStyles

const write = writer(styles)

/** The tall plant of the card, which stands whole in its lower right corner. */
function heroPlant(pen: Pen): TreeNode[] {
  const { leaf: green, leafDark, leafLight } = PLANT
  const lime = [c.Lime, leafLight] as const
  const light = [leafLight, green] as const
  const dark = [green, leafDark] as const
  return [
    pen.oval('Glow', [262, 128], [244, 244], c['Forest light']),
    pen.oval('Pot shadow', [268, 244], [124, 14], c.Forest),
    ...leaf(pen, 'Back left leaf', [266, 154], { angle: -128, length: 116, width: 40 }, dark),
    ...leaf(pen, 'Back right leaf', [268, 154], { angle: -48, length: 112, width: 40 }, dark),
    ...leaf(pen, 'Low left leaf', [264, 158], { angle: -160, length: 78, width: 32 }, light),
    ...leaf(pen, 'Low right leaf', [272, 158], { angle: -18, length: 76, width: 32 }, light),
    ...leaf(pen, 'Left leaf', [266, 156], { angle: -106, length: 142, width: 46 }, light),
    ...leaf(pen, 'Right leaf', [269, 156], { angle: -72, length: 128, width: 44 }, lime),
    ...pot(pen, [268, 152], 100, 92, PLANT)
  ]
}

function plantTile(name: string, tint: typeof c.Card, draw: (pen: Pen) => TreeNode[]): TreeNode {
  return (
    <Component
      name={`Picture/${name}`}
      flex="col"
      w={56}
      h={56}
      rounded={16}
      bg={tint}
      overflow="hidden"
    >
      {picture(name, [64, 64], 56, draw)}
    </Component>
  )
}

const row = { name: property('Name', 'Plant name'), note: property('Note', 'Room and water') }

/** One plant of the list. `done` is the row of a plant that has had its water. */
function plantRow(name: string, plant: string, done: boolean): TreeNode {
  return (
    <Component
      name={name}
      flex="row"
      w={350}
      h={80}
      px={12}
      gap={16}
      items="center"
      rounded={24}
      bg={c.Card}
    >
      <Instance name="Picture" of={property('Picture', plant)} />
      <Frame name="Words" flex="col" grow={1} h="hug" gap={2}>
        {write('Item name', row.name, c.Text, { w: 'fill' })}
        {write('Body', row.note, c['Quiet text'], { w: 'fill' })}
      </Frame>
      {done
        ? picture('Done mark', [32, 32], 32, (pen) => [
            pen.oval('Circle', [16, 16], [32, 32], c.Forest),
            pen.curve('Check', 'M10 16.5 L14.5 21 L22.5 12', 3, c.Lime)
          ])
        : picture('To do mark', [32, 32], 32, (pen) => [
            pen.oval('Circle', [16, 16], [32, 32], c.Outline),
            pen.oval('Middle', [16, 16], [27, 27], c.Card)
          ])}
    </Component>
  )
}

/** The icons of the bar at the bottom, in one color each. */
const ICONS: Record<string, (pen: Pen) => TreeNode[]> = {
  Plants: (pen) => [
    pen.path('Leaf', 'M4 20 C2 9 9 3 21 3 C22 15 15 21 4 20 Z', c.Text),
    pen.curve('Vein', 'M4 20 L14 10', 1.6, c.Lime)
  ],
  Calendar: (pen) => [
    pen.rect('Left ring', [6, 2], [3, 5], c['Quiet text'], { rounded: 2 }),
    pen.rect('Right ring', [15, 2], [3, 5], c['Quiet text'], { rounded: 2 }),
    pen.rect('Sheet', [3, 4], [18, 17], c['Quiet text'], { rounded: 4 }),
    pen.rect('Days', [6, 10], [12, 8], c.Card, { rounded: 2 })
  ],
  Profile: (pen) => [
    pen.oval('Head', [12, 8], [9, 9], c['Quiet text']),
    pen.path('Shoulders', 'M3.5 21 C3.5 12 20.5 12 20.5 21 Z', c['Quiet text'])
  ]
}

function icon(name: string): TreeNode {
  return (
    <Component name={`Icon/${name}`} flex="col" w={24} h={24}>
      {picture(name, [24, 24], 24, ICONS[name])}
    </Component>
  )
}

function tab(name: string, iconId: string, selected: boolean): TreeNode {
  return (
    <Component name={name} flex="col" w={88} h="hug" gap={4} items="center">
      <Frame
        name="Icon area"
        flex="row"
        w={64}
        h={32}
        justify="center"
        items="center"
        rounded={16}
        bg={selected ? c.Lime : c.Card}
      >
        <Instance name="Icon" of={property('Icon', iconId)} />
      </Frame>
      {write('Small', property('Label', 'Page'), selected ? c.Text : c['Quiet text'])}
    </Component>
  )
}

function statusBar(): TreeNode {
  return (
    <Frame name="Status bar" flex="row" w="fill" h={48} px={28} justify="between" items="center">
      {write('Button', '9:41', c.Text)}
      {picture('Signal and battery', [48, 14], 48, (pen) => [
        pen.rect('Low signal', [0, 9], [3, 4], c.Text, { rounded: 2 }),
        pen.rect('Some signal', [5, 6], [3, 7], c.Text, { rounded: 2 }),
        pen.rect('Good signal', [10, 3], [3, 10], c.Text, { rounded: 2 }),
        pen.rect('Battery', [20, 1], [24, 12], c.Text, { rounded: 4 }),
        pen.rect('Battery tip', [45, 5], [2, 4], c.Text, { rounded: 2 })
      ])}
    </Frame>
  )
}

async function draw(addPart: AddPart): Promise<TreeNode> {
  const fernId = await addPart(plantTile('Fern', c['Tint/Green'], (pen) => fern(pen, PLANT)))
  const cactusId = await addPart(plantTile('Cactus', c['Tint/Coral'], (pen) => cactus(pen, PLANT)))
  const snakePlantId = await addPart(
    plantTile('Snake plant', c['Tint/Yellow'], (pen) => snakePlant(pen, PLANT))
  )
  const thirstyRow = await addPart(plantRow('Plant to water', fernId, false))
  const wateredRow = await addPart(plantRow('Watered plant', snakePlantId, true))
  const plantsIcon = await addPart(icon('Plants'))
  const calendarIcon = await addPart(icon('Calendar'))
  const profileIcon = await addPart(icon('Profile'))
  const selectedTab = await addPart(tab('Selected tab', plantsIcon, true))
  const otherTab = await addPart(tab('Tab', calendarIcon, false))
  const button = await addPart(
    <Component
      name="Button"
      flex="row"
      w="hug"
      h={48}
      px={24}
      justify="center"
      items="center"
      rounded={24}
      bg={c.Lime}
    >
      {write('Button', property('Label', 'Button'), c.Text)}
    </Component>
  )

  return (
    <Frame name="Phone screen" flex="col" w={390} h={844} bg={c.Background} overflow="hidden">
      {statusBar()}
      <Frame name="Content" flex="col" w="fill" grow={1} px={20} pt={8} gap={20}>
        <Frame name="Header" flex="row" w="fill" h="hug" items="center" justify="between">
          <Frame name="Greeting" flex="col" w="hug" h="hug">
            {write('Body', 'Good morning, Mia', c['Quiet text'])}
            {write('Big title', 'My plants', c.Text)}
          </Frame>
          <Frame
            name="Add button"
            flex="row"
            w={48}
            h={48}
            justify="center"
            items="center"
            rounded={24}
            bg={c.Card}
          >
            {picture('Plus', [20, 20], 20, (pen) => [
              pen.rect('Across', [1, 8.5], [18, 3], c.Text, { rounded: 2 }),
              pen.rect('Down', [8.5, 1], [3, 18], c.Text, { rounded: 2 })
            ])}
          </Frame>
        </Frame>
        <Frame
          name="Water today"
          flex="col"
          w="fill"
          h={264}
          p={24}
          justify="between"
          rounded={32}
          bg={c.Forest}
          overflow="hidden"
        >
          {picture('Tall plant', [350, 264], 350, heroPlant, { position: 'absolute', x: 0, y: 0 })}
          <Frame name="Message" flex="col" w={156} h="hug" gap={8}>
            {write('Card title', 'Two plants are thirsty', c.Card, { w: 'fill' })}
            {write('Body', '350 ml in all', c['Tint/Green'], { w: 'fill' })}
          </Frame>
          <Instance of={button} name="Water button" properties={{ Label: 'Water now' }} />
        </Frame>
        <Frame name="Today" flex="col" w="fill" h="hug" gap={12}>
          {write('Heading', 'Today', c.Text)}
          <Frame name="Plants" flex="col" w="fill" h="hug" gap={8}>
            <Instance
              of={thirstyRow}
              name="Fern"
              w="fill"
              properties={{ Name: 'Fern', Note: 'Living room, 300 ml' }}
            />
            <Instance
              of={thirstyRow}
              name="Cactus"
              w="fill"
              properties={{ Name: 'Cactus', Note: 'Kitchen, 50 ml', Picture: cactusId }}
            />
            <Instance
              of={wateredRow}
              name="Snake plant"
              w="fill"
              properties={{ Name: 'Snake plant', Note: 'Watered at 8:15 AM' }}
            />
          </Frame>
        </Frame>
      </Frame>
      <Frame
        name="Bottom bar"
        flex="row"
        w="fill"
        h={88}
        px={28}
        pt={12}
        justify="between"
        items="start"
        roundedTL={24}
        roundedTR={24}
        bg={c.Card}
      >
        <Instance of={selectedTab} name="Plants tab" properties={{ Label: 'Plants' }} />
        <Instance of={otherTab} name="Calendar tab" properties={{ Label: 'Calendar' }} />
        <Instance
          of={otherTab}
          name="Profile tab"
          properties={{ Label: 'Profile', Icon: profileIcon }}
        />
      </Frame>
    </Frame>
  )
}

export const PHONE: StartDesign = {
  id: 'phone',
  name: 'Phone screen',
  size: [390, 844],
  canvas: '#E3E8DA',
  styles,
  draw
}
