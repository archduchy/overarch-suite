/** @jsxImportSource @open-pencil/design-jsx */
/**
 * Draws a picture from plain shapes. A picture is an auto layout frame whose shapes keep their own
 * place in it, so it moves and scales as one layer while every shape stays editable. Shapes are
 * written in the picture's own coordinates, whatever size it is drawn at.
 */
import {
  Ellipse,
  Frame,
  Rectangle,
  Vector,
  type BaseProps,
  type DesignVariable,
  type TreeNode
} from '@open-pencil/design-jsx'
import { computeAccurateBounds } from '@open-pencil/scene-graph/geometry'
import { parseSVGPathData } from '@open-pencil/scene-graph/parse-path'

export type Point = readonly [x: number, y: number]

interface ShapeProps {
  opacity?: number
}

/** The shape follows the picture when somebody resizes it. */
const SCALES = { horizontal: 'SCALE', vertical: 'SCALE' } as const

/** Shortens a coordinate to a tenth of a pixel, which no one sees and a file is smaller for. */
function short(value: number): string {
  return String(Math.round(value * 10) / 10)
}

/** `d` with every number replaced; its numbers come in pairs, across and then down. */
function numbers(d: string, change: (value: number) => number): string {
  return d.replace(/-?\d+(?:\.\d+)?/g, (value) => short(change(Number(value))))
}

/** A closed path along `points`. */
export function outline(points: readonly Point[]): string {
  const steps = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${short(x)} ${short(y)}`)
  return `${steps.join(' ')} Z`
}

/** `points` turned by `degrees` around `center`, for shapes that lean. */
export function turned(points: readonly Point[], degrees: number, center: Point): Point[] {
  const angle = (degrees * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return points.map(([x, y]) => {
    const [dx, dy] = [x - center[0], y - center[1]]
    return [center[0] + dx * cos - dy * sin, center[1] + dx * sin + dy * cos]
  })
}

export class Pen {
  constructor(private readonly scale: number) {}

  /** A path in SVG syntax, of the commands M, L, C, Q, and Z, whose numbers come in pairs. */
  path(name: string, d: string, color: DesignVariable, props: ShapeProps = {}): TreeNode {
    return (
      <Vector
        name={name}
        position="absolute"
        {...this.fitted(d)}
        fill={color}
        constraints={SCALES}
        {...props}
      />
    )
  }

  /** A shape with straight sides. */
  shape(name: string, points: readonly Point[], color: DesignVariable, props: ShapeProps = {}) {
    return this.path(name, outline(points), color, props)
  }

  /** A circle or an oval around its middle. */
  oval(
    name: string,
    [x, y]: Point,
    [width, height]: Point,
    color: DesignVariable,
    props: ShapeProps = {}
  ): TreeNode {
    return (
      <Ellipse
        name={name}
        position="absolute"
        {...this.box([x - width / 2, y - height / 2], [width, height])}
        fill={color}
        constraints={SCALES}
        {...props}
      />
    )
  }

  /** A box with round corners, from its top left. */
  rect(
    name: string,
    from: Point,
    size: Point,
    color: DesignVariable,
    props: ShapeProps & { rounded?: number } = {}
  ): TreeNode {
    return (
      <Rectangle
        name={name}
        position="absolute"
        {...this.box(from, size)}
        fill={color}
        constraints={SCALES}
        {...props}
      />
    )
  }

  /** A line of even thickness along an SVG path, with round ends and corners. */
  curve(
    name: string,
    d: string,
    thickness: number,
    color: DesignVariable,
    { dash, ...props }: ShapeProps & { dash?: number[] } = {}
  ): TreeNode {
    return (
      <Vector
        name={name}
        position="absolute"
        {...this.fitted(d)}
        stroke={color}
        strokeWidth={Math.max(1, Math.round(thickness * this.scale))}
        strokeAlign="center"
        strokeCap="round"
        strokeJoin="round"
        strokeDash={dash?.map((length) => Math.round(length * this.scale))}
        constraints={SCALES}
        {...props}
      />
    )
  }

  /** The path at the picture's scale, in the smallest box on whole pixels that holds it. */
  private fitted(d: string) {
    const scaled = numbers(d, (value) => value * this.scale)
    const path = parseSVGPathData(scaled, 'NONZERO', { includeOpenRegions: true })
    if (!path.ok) throw new Error(`"${d}" is not a path: ${path.error}`)
    const bounds = computeAccurateBounds(path.network)
    const x = Math.floor(bounds.x)
    const y = Math.floor(bounds.y)
    let across = true
    return {
      x,
      y,
      w: Math.max(1, Math.ceil(bounds.x + bounds.width) - x),
      h: Math.max(1, Math.ceil(bounds.y + bounds.height) - y),
      d: numbers(scaled, (value) => {
        const moved = value - (across ? x : y)
        across = !across
        return moved
      })
    }
  }

  /** Boxes land on whole pixels, so their edges stay sharp. */
  private box([x, y]: Point, [width, height]: Point) {
    const left = Math.round(x * this.scale)
    const top = Math.round(y * this.scale)
    return {
      x: left,
      y: top,
      w: Math.max(1, Math.round((x + width) * this.scale) - left),
      h: Math.max(1, Math.round((y + height) * this.scale) - top)
    }
  }
}

/** A picture of `size`, drawn `width` wide. */
export function picture(
  name: string,
  size: Point,
  width: number,
  draw: (pen: Pen) => TreeNode[],
  props: BaseProps = {}
): TreeNode {
  const scale = width / size[0]
  return (
    <Frame
      name={name}
      flex="col"
      w={width}
      h={Math.round(size[1] * scale)}
      overflow="hidden"
      {...props}
    >
      {draw(new Pen(scale))}
    </Frame>
  )
}
