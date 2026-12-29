import type { Component } from 'vue'
import IconALargeSmall from '~icons/lucide/a-large-small'
import IconAlignCenter from '~icons/lucide/align-center'
import IconBaseline from '~icons/lucide/baseline'
import IconBlend from '~icons/lucide/blend'
import IconCaseSensitive from '~icons/lucide/case-sensitive'
import IconColumns3 from '~icons/lucide/columns-3'
import IconCrop from '~icons/lucide/crop'
import IconDownload from '~icons/lucide/download'
import IconDroplet from '~icons/lucide/droplet'
import IconFilePlus from '~icons/lucide/file-plus'
import IconFiles from '~icons/lucide/files'
import IconImage from '~icons/lucide/image'
import IconImageUp from '~icons/lucide/image-up'
import IconLanguages from '~icons/lucide/languages'
import IconLayers from '~icons/lucide/layers'
import IconLetterText from '~icons/lucide/letter-text'
import IconList from '~icons/lucide/list'
import IconMousePointerClick from '~icons/lucide/mouse-pointer-click'
import IconMove from '~icons/lucide/move'
import IconPaintBucket from '~icons/lucide/paint-bucket'
import IconPin from '~icons/lucide/pin'
import IconPlay from '~icons/lucide/play'
import IconRotateCw from '~icons/lucide/rotate-cw'
import IconScaling from '~icons/lucide/scaling'
import IconShare from '~icons/lucide/share-2'
import IconSpace from '~icons/lucide/space'
import IconSparkles from '~icons/lucide/sparkles'
import IconSquare from '~icons/lucide/square'
import IconSquareDashed from '~icons/lucide/square-dashed'
import IconSquareRoundCorner from '~icons/lucide/square-round-corner'
import IconSun from '~icons/lucide/sun'
import IconSwatchBook from '~icons/lucide/swatch-book'
import IconTextCursorInput from '~icons/lucide/text-cursor-input'
import IconType from '~icons/lucide/type'
import IconUser from '~icons/lucide/user'

import type { MessagesOf } from '@open-pencil/vue/i18n'

import type { SettingsSection } from '@/app/settings/dialog'
import type { RevealTarget } from '@/app/shell/reveal'

/** Which part of the editor a place is in, for saying where it is. */
export type PlaceArea = 'panel' | 'prototype' | 'motion' | 'left' | 'settings'

export interface AskPlace {
  icon: Component
  /** Its name in the `ask` messages. */
  label: PlaceLabel
  area: PlaceArea
  /** Where `reveal` leads. */
  target: RevealTarget
  /** Says where it is better than its area does. */
  where?: keyof Pick<MessagesOf<'ask'>, 'shareWhere' | 'fileNameWhere'>
  /** Changes the document without a layer picked, so not for who may only look at it. */
  edits?: boolean
  /** Opens what holds it as well: the panel of its button, or the list of pages. */
  opens?: 'share' | 'pages'
  /** Shown only while nothing is picked, so what is picked is let go first. */
  emptySelection?: boolean
  /** The settings page to open first. */
  settings?: SettingsSection
}

type PlaceLabel = keyof Pick<
  MessagesOf<'ask'>,
  | 'corners'
  | 'opacity'
  | 'blend'
  | 'colour'
  | 'gradient'
  | 'pictureFill'
  | 'outline'
  | 'blur'
  | 'effects'
  | 'rotation'
  | 'position'
  | 'size'
  | 'padding'
  | 'gap'
  | 'clip'
  | 'pageColour'
  | 'font'
  | 'textSize'
  | 'textAlign'
  | 'lineSpacing'
  | 'letterSpacing'
  | 'textCase'
  | 'list'
  | 'exportSettings'
  | 'constraints'
  | 'guides'
  | 'styles'
  | 'motion'
  | 'interactions'
  | 'layers'
  | 'pages'
  | 'pageAdd'
  | 'share'
  | 'fileName'
  | 'pictureLook'
  | 'pictureReplace'
  | 'language'
  | 'appSize'
  | 'appColour'
  | 'myName'
>

const inPanel = (icon: Component, label: PlaceLabel, target: RevealTarget): AskPlace => ({
  icon,
  label,
  area: 'panel',
  target
})

/**
 * The "Show me" answers, by the id `phrases.ts` gives their words: where a control is, for
 * `reveal`. A section it cannot find a control in is shown itself.
 */
export const PLACES: Readonly<Record<string, AskPlace>> = {
  'show.corners': inPanel(IconSquareRoundCorner, 'corners', {
    section: 'appearance',
    testId: 'corner-radius'
  }),
  'show.opacity': inPanel(IconBlend, 'opacity', { section: 'appearance', testId: 'opacity' }),
  'show.blend': inPanel(IconBlend, 'blend', { section: 'appearance', testId: 'blend-mode' }),
  'show.colour': inPanel(IconPaintBucket, 'colour', { section: 'fill' }),
  'show.gradient': inPanel(IconPaintBucket, 'gradient', { section: 'fill' }),
  'show.picture-fill': inPanel(IconImage, 'pictureFill', { section: 'fill' }),
  'show.picture-look': inPanel(IconSun, 'pictureLook', {
    section: 'picture',
    testId: 'picture-adjust'
  }),
  'show.picture-replace': inPanel(IconImageUp, 'pictureReplace', {
    section: 'picture',
    testId: 'picture-replace'
  }),
  'show.outline': inPanel(IconSquareDashed, 'outline', { section: 'stroke' }),
  'show.blur': inPanel(IconDroplet, 'blur', { section: 'effects' }),
  'show.effects': inPanel(IconSparkles, 'effects', { section: 'effects' }),
  'show.rotation': inPanel(IconRotateCw, 'rotation', { section: 'position', testId: 'rotation' }),
  'show.position': inPanel(IconMove, 'position', { section: 'position' }),
  'show.size': inPanel(IconScaling, 'size', { section: 'layout', testId: 'layer-size' }),
  'show.padding': inPanel(IconSquare, 'padding', {
    section: 'layout',
    testId: 'layout-horizontal-padding-input'
  }),
  'show.gap': inPanel(IconSpace, 'gap', { section: 'layout', testId: 'layout-gap' }),
  'show.clip': inPanel(IconCrop, 'clip', { section: 'layout', testId: 'clip-content-checkbox' }),
  'show.page-colour': {
    ...inPanel(IconPaintBucket, 'pageColour', { section: 'page' }),
    emptySelection: true
  },
  'show.font': inPanel(IconType, 'font', { section: 'typography', testId: 'font-family' }),
  'show.text-size': inPanel(IconALargeSmall, 'textSize', {
    section: 'typography',
    testId: 'font-size'
  }),
  'show.text-align': inPanel(IconAlignCenter, 'textAlign', {
    section: 'typography',
    testId: 'text-align'
  }),
  'show.line-spacing': inPanel(IconBaseline, 'lineSpacing', {
    section: 'typography',
    testId: 'line-height'
  }),
  'show.letter-spacing': inPanel(IconLetterText, 'letterSpacing', {
    section: 'typography',
    testId: 'letter-spacing'
  }),
  'show.text-case': inPanel(IconCaseSensitive, 'textCase', {
    section: 'typography',
    testId: 'text-case'
  }),
  'show.list': inPanel(IconList, 'list', { section: 'typography', testId: 'text-lists' }),
  'show.export': inPanel(IconDownload, 'exportSettings', { section: 'export' }),
  'show.constraints': inPanel(IconPin, 'constraints', { section: 'constraints' }),
  'show.guides': inPanel(IconColumns3, 'guides', { section: 'layout-guides' }),
  'show.styles': {
    ...inPanel(IconSwatchBook, 'styles', { section: 'styles' }),
    emptySelection: true
  },
  'show.motion': {
    icon: IconPlay,
    label: 'motion',
    area: 'motion',
    target: { section: 'motion-animations' }
  },
  'show.interactions': {
    icon: IconMousePointerClick,
    label: 'interactions',
    area: 'prototype',
    target: { section: 'interactions' }
  },
  'show.layers': {
    icon: IconLayers,
    label: 'layers',
    area: 'left',
    target: { testId: 'layers-panel' }
  },
  'show.pages': {
    icon: IconFiles,
    label: 'pages',
    area: 'left',
    target: { testId: 'pages-panel' },
    opens: 'pages'
  },
  'show.page-add': {
    icon: IconFilePlus,
    label: 'pageAdd',
    area: 'left',
    target: { testId: 'pages-add' },
    opens: 'pages',
    edits: true
  },
  'show.share': {
    icon: IconShare,
    label: 'share',
    area: 'left',
    where: 'shareWhere',
    target: { testId: 'collab-share-button' },
    opens: 'share'
  },
  'show.file-name': {
    icon: IconTextCursorInput,
    label: 'fileName',
    area: 'left',
    where: 'fileNameWhere',
    target: { testId: 'app-document-name' }
  },
  'show.language': {
    icon: IconLanguages,
    label: 'language',
    area: 'settings',
    settings: 'general',
    target: { testId: 'settings-language' }
  },
  'show.app-size': {
    icon: IconScaling,
    label: 'appSize',
    area: 'settings',
    settings: 'general',
    target: { testId: 'settings-interface-scale' }
  },
  'show.app-colour': {
    icon: IconPaintBucket,
    label: 'appColour',
    area: 'settings',
    settings: 'general',
    target: { testId: 'settings-accent' }
  },
  'show.my-name': {
    icon: IconUser,
    label: 'myName',
    area: 'settings',
    settings: 'general',
    target: { testId: 'settings-collab-name' }
  }
}
