/**
 * What Roblox itself drew, measured in Roblox Studio 0.751 on 31 December 2026: a white Frame with
 * a turned UIGradient whose Transparency goes from 1 to 0 at 0.2 and back to 1 at 0.75, read pixel
 * by pixel from a screenshot. These are readings, not results of the exporter's own arithmetic.
 */
export interface MeasuredGradient {
  width: number
  height: number
  rotation: number
  scale: number
  /** The shown pixels, first and one past the last, a quarter, half and three quarters in. */
  shown: [first: number, end: number][]
}

/** Whether a gradient's shown pixels were read along columns, which its edges cross more nearly. */
export const readsColumns = ({ rotation }: Pick<MeasuredGradient, 'rotation'>) =>
  [70, 90, 110, -65].includes(rotation)

type Row = [
  width: number,
  height: number,
  rotation: number,
  scale: number,
  shown: [number, number, number, number, number, number]
]

const ROWS: Row[] = [
  [300, 80, 0, 1, [60, 225, 60, 225, 60, 225]],
  [300, 80, 20, 1, [82, 220, 75, 212, 68, 205]],
  [300, 80, 45, 1, [121, 210, 101, 190, 81, 170]],
  [300, 80, 70, 1, [40, 80, 13, 62, 0, 35]],
  [300, 80, 90, 1, [16, 60, 16, 60, 16, 60]],
  [300, 80, 110, 1, [0, 35, 13, 63, 40, 80]],
  [300, 80, 160, 1, [80, 218, 88, 225, 95, 232]],
  [300, 80, -30, 1, [83, 185, 95, 196, 106, 208]],
  [300, 80, -65, 1, [0, 35, 16, 69, 51, 80]],
  [300, 80, -135, 1, [129, 218, 109, 198, 89, 178]],
  [80, 300, 0, 1, [16, 60, 16, 60, 16, 60]],
  [80, 300, 20, 1, [40, 80, 13, 62, 0, 35]],
  [80, 300, 45, 1, [66, 80, 0, 80, 0, 5]],
  [80, 300, 70, 1, [82, 220, 75, 212, 68, 205]],
  [80, 300, 90, 1, [60, 225, 60, 225, 60, 225]],
  [80, 300, 110, 1, [68, 205, 75, 213, 83, 220]],
  [80, 300, 160, 1, [0, 40, 18, 67, 45, 80]],
  [80, 300, -30, 1, [0, 24, 8, 67, 51, 80]],
  [80, 300, -65, 1, [89, 204, 98, 213, 107, 222]],
  [80, 300, -135, 1, [74, 80, 0, 80, 0, 13]],
  [200, 120, 0, 1, [40, 150, 40, 150, 40, 150]],
  [200, 120, 20, 1, [43, 167, 32, 157, 21, 146]],
  [200, 120, 45, 1, [57, 190, 27, 160, 0, 130]],
  [200, 120, 70, 1, [37, 112, 19, 94, 1, 76]],
  [200, 120, 90, 1, [24, 90, 24, 90, 24, 90]],
  [200, 120, 110, 1, [1, 76, 19, 94, 38, 112]],
  [200, 120, 160, 1, [33, 157, 43, 168, 54, 179]],
  [200, 120, -30, 1, [3, 150, 20, 167, 38, 185]],
  [200, 120, -65, 1, [0, 81, 24, 104, 47, 120]],
  [200, 120, -135, 1, [69, 200, 39, 172, 9, 142]],
  [300, 80, 0, 1.5, [15, 263, 15, 263, 15, 263]],
  [300, 80, 20, 1.5, [45, 250, 38, 243, 30, 236]],
  [300, 80, 45, 1.5, [97, 230, 77, 210, 57, 190]],
  [300, 80, 70, 1.5, [26, 80, 0, 74, 0, 47]],
  [300, 80, 90, 1.5, [4, 70, 4, 70, 4, 70]],
  [300, 80, 110, 1.5, [0, 47, 0, 74, 27, 80]],
  [300, 80, 160, 1.5, [50, 255, 57, 262, 64, 270]],
  [300, 80, -30, 1.5, [55, 208, 67, 220, 79, 231]],
  [300, 80, -65, 1.5, [0, 49, 4, 80, 39, 80]],
  [300, 80, -135, 1.5, [109, 242, 89, 222, 69, 202]]
]

export const MEASURED: MeasuredGradient[] = ROWS.map(([width, height, rotation, scale, shown]) => ({
  width,
  height,
  rotation,
  scale,
  shown: [
    [shown[0], shown[1]],
    [shown[2], shown[3]],
    [shown[4], shown[5]]
  ]
}))

/**
 * The gradients of slanted shapes that Studio drew within a quarter pixel of the shape: the
 * object's `Rotation` and `Scale`, and the part of the gradient that is not see-through.
 */
export const DRAWN_TRUE = {
  tab: {
    rotation: 33.690067525979785,
    scale: 1,
    from: 0.03846153846153838,
    to: 0.9615384615384617
  },
  wideTab: {
    rotation: 26.56505117707799,
    scale: 1.7068,
    from: 0.11917037731427238,
    to: 0.8808296226857276
  },
  oneEnd: { rotation: 45, scale: 1, from: 0, to: 0.9166666666666667 },
  halfBox: { rotation: -69.44395478041653, scale: 1, from: 0, to: 0.5 },
  cutCorner: { rotation: -36.86989764584402, scale: 1.64656, from: 0, to: 0.9251287532795647 },
  twoCorners: {
    rotation: -45,
    scale: 1.8406666666666662,
    from: 0.09253893516841721,
    to: 0.9074610648315828
  }
}
