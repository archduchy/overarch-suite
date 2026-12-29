import type { Size } from '@open-pencil/scene-graph/primitives'
import type { PrototypeDevice } from '@open-pencil/scene-graph/prototype'

/**
 * How a device is drawn: a phone with a camera pill, notch or hole or with a home button, a tablet,
 * a watch, a laptop, a screen on a stand, or a plain edge around a size of one's own.
 */
export type DeviceShape =
  | 'pill-phone'
  | 'notch-phone'
  | 'hole-phone'
  | 'button-phone'
  | 'tablet'
  | 'watch'
  | 'laptop'
  | 'monitor'
  | 'plain'

/** A device to choose. */
export interface DevicePreset extends Size {
  /** Its `presetIdentifier`: Figma's where that is known, else this app's own, in lower case. */
  id: string
  name: string
  shape: DeviceShape
}

export type DeviceGroupId = 'iphone' | 'android' | 'tablet' | 'computer' | 'watch' | 'older'

export interface DeviceGroup {
  id: DeviceGroupId
  presets: readonly DevicePreset[]
}

const devices = (
  shape: DeviceShape,
  list: readonly (readonly [id: string, name: string, width: number, height: number])[]
): DevicePreset[] => list.map(([id, name, width, height]) => ({ id, name, width, height, shape }))

/**
 * The devices to choose from, sized as Figma's frame presets of the same names. The identifiers in
 * capitals are the ones Figma's own files hold.
 */
export const DEVICE_GROUPS: readonly DeviceGroup[] = [
  {
    id: 'iphone',
    presets: [
      ...devices('pill-phone', [
        ['iphone-17', 'iPhone 17', 402, 874],
        ['iphone-16-17-pro', 'iPhone 16 & 17 Pro', 402, 874],
        ['iphone-16-17-pro-max', 'iPhone 16 & 17 Pro Max', 440, 956],
        ['iphone-air', 'iPhone Air', 420, 912],
        ['iphone-16', 'iPhone 16', 393, 852],
        ['iphone-16-plus', 'iPhone 16 Plus', 430, 932],
        ['iphone-14-15-pro', 'iPhone 14 & 15 Pro', 393, 852],
        ['iphone-14-15-pro-max', 'iPhone 14 & 15 Pro Max', 430, 932]
      ]),
      ...devices('notch-phone', [
        ['APPLE_IPHONE_14_MIDNIGHT', 'iPhone 13 & 14', 390, 844],
        ['iphone-14-plus', 'iPhone 14 Plus', 428, 926]
      ])
    ]
  },
  {
    id: 'android',
    presets: devices('hole-phone', [
      ['android-compact', 'Android Compact', 412, 917],
      ['android-small', 'Android Small', 360, 640],
      ['android-large', 'Android Large', 360, 800]
    ])
  },
  {
    id: 'tablet',
    presets: devices('tablet', [
      ['ipad-mini-8-3', 'iPad mini 8.3', 744, 1133],
      ['APPLE_IPAD_PRO_11_SILVER', 'iPad Pro 11"', 834, 1194],
      ['ipad-pro-12-9', 'iPad Pro 12.9"', 1024, 1366],
      ['android-medium', 'Android Medium', 700, 840],
      ['android-expanded', 'Android Expanded', 1280, 800],
      ['surface-pro-8', 'Surface Pro 8', 1440, 960]
    ])
  },
  {
    id: 'computer',
    presets: [
      ...devices('laptop', [
        ['macbook-air', 'MacBook Air', 1280, 832],
        ['macbook-pro-14', 'MacBook Pro 14"', 1512, 982],
        ['macbook-pro-16', 'MacBook Pro 16"', 1728, 1117]
      ]),
      ...devices('monitor', [
        ['desktop', 'Desktop', 1440, 1024],
        ['tv', 'TV', 1280, 720]
      ])
    ]
  },
  {
    id: 'watch',
    presets: devices('watch', [
      ['watch-series-10-42', 'Apple Watch Series 10 42mm', 187, 223],
      ['watch-series-10-46', 'Apple Watch Series 10 46mm', 208, 248],
      ['watch-41', 'Apple Watch 41mm', 176, 215],
      ['watch-45', 'Apple Watch 45mm', 198, 242],
      ['watch-44', 'Apple Watch 44mm', 184, 224],
      ['watch-40', 'Apple Watch 40mm', 162, 197]
    ])
  },
  {
    id: 'older',
    presets: [
      ...devices('notch-phone', [
        ['APPLE_IPHONE_13_MINI_MIDNIGHT_ADJUSTED_9_23', 'iPhone 13 mini', 375, 812],
        ['iphone-11-pro-max', 'iPhone 11 Pro Max', 414, 896],
        ['APPLE_IPHONE_11PRO_SILVER', 'iPhone 11 Pro / X', 375, 812]
      ]),
      ...devices('button-phone', [
        ['APPLE_IPHONE_8_PLUS_GOLD', 'iPhone 8 Plus', 414, 736],
        ['APPLE_IPHONE_8_GOLD', 'iPhone 8', 375, 667],
        ['iphone-se', 'iPhone SE', 320, 568]
      ])
    ]
  }
]

const presets = new Map(
  DEVICE_GROUPS.flatMap((group) => group.presets.map((preset) => [preset.id, preset]))
)

/** The preset of that identifier, if this app has it. */
export function devicePreset(id: string | undefined): DevicePreset | undefined {
  return id === undefined ? undefined : presets.get(id)
}

/** What names of devices this app does not list say about how they look, the first to fit. */
const NAMED_SHAPES: readonly (readonly [name: RegExp, shape: DeviceShape])[] = [
  [/watch/i, 'watch'],
  [/ipad|tablet|surface/i, 'tablet'],
  [/macbook|laptop/i, 'laptop'],
  [/imac|desktop|(^|_)tv/i, 'monitor'],
  [/iphone_?(se|[5-8])(_|$)/i, 'button-phone'],
  [/iphone_?(x|1[123]|14(?!_?pro))/i, 'notch-phone'],
  [/iphone/i, 'pill-phone'],
  [/pixel|galaxy|android|nexus|phone/i, 'hole-phone']
]

/** How a device is drawn; one this app does not list by what its name says. */
export function deviceShape({ type, presetIdentifier }: PrototypeDevice): DeviceShape {
  if (type !== 'PRESET' || !presetIdentifier) return 'plain'
  const listed = devicePreset(presetIdentifier)?.shape
  return listed ?? NAMED_SHAPES.find(([name]) => name.test(presetIdentifier))?.[1] ?? 'plain'
}

/** A preset's name; one this app does not list by its identifier, written as words. */
export function deviceName({ presetIdentifier = '' }: PrototypeDevice): string {
  return (
    devicePreset(presetIdentifier)?.name ??
    presetIdentifier
      .split('_')
      .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
      .join(' ')
  )
}
