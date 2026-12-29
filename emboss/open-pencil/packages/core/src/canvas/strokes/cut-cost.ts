import type { PolygonOutlineCommand } from '@open-pencil/scene-graph/polygon'
import { maxOf, minOf } from '@open-pencil/std/arrays'

/** Longest a stroke may keep the app busy while Skia cuts or unites its outline, in milliseconds. */
const CUT_BUDGET = 3000

/**
 * What cutting costs, in milliseconds, measured on outlines of 200 to 87,000 curves: for every two
 * curves whose boxes meet, which Skia then intersects, and for every two curves at all, which it
 * walks past to find them.
 */
const MEETING_COST = 0.01
const PASSING_COST = 5e-6

/** The box around a curve and its handles. */
interface CurveBox {
  left: number
  right: number
  top: number
  bottom: number
}

function curveBoxes(commands: readonly PolygonOutlineCommand[]): CurveBox[] {
  const boxes: CurveBox[] = []
  let x = 0
  let y = 0
  for (const command of commands) {
    if (command.type === 'Z') continue
    if (command.type !== 'M') {
      const curved = command.type === 'C'
      const xs = curved ? [x, command.x1, command.x2, command.x] : [x, command.x]
      const ys = curved ? [y, command.y1, command.y2, command.y] : [y, command.y]
      boxes.push({
        left: minOf(xs),
        right: maxOf(xs),
        top: minOf(ys),
        bottom: maxOf(ys)
      })
    }
    x = command.x
    y = command.y
  }
  return boxes
}

/**
 * Whether Skia cuts or unites an outline in reasonable time. A path that crosses itself hundreds of
 * times, stroked wide, would take it a minute, and a boolean is worked out again without anyone
 * asking for it.
 */
export function cutsInTime(commands: readonly PolygonOutlineCommand[]): boolean {
  const passing = commands.length ** 2 * PASSING_COST
  if (passing > CUT_BUDGET) return false
  const allowed = (CUT_BUDGET - passing) / MEETING_COST
  if (commands.length ** 2 / 2 <= allowed) return true
  const boxes = curveBoxes(commands).toSorted((a, b) => a.left - b.left)
  let meetings = 0
  let open: CurveBox[] = []
  for (const box of boxes) {
    open = open.filter(({ right }) => right >= box.left)
    for (const { top, bottom } of open) {
      if (top <= box.bottom && bottom >= box.top) meetings++
    }
    if (meetings > allowed) return false
    open.push(box)
  }
  return true
}
