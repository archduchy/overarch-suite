import type { Color } from '@open-pencil/scene-graph/primitives'

import { PEER_COLORS } from '@/constants'

const [red, blue, green, yellow, purple, orange, cyan, pink] = PEER_COLORS

/** The color a host has on every board of theirs. */
export const HOST_COLOR: Color = blue

/** The colors a host hands out, those easiest to tell apart first: pink and orange come near red. */
export const GUEST_COLORS: readonly Color[] = [red, green, yellow, purple, cyan, pink, orange]
