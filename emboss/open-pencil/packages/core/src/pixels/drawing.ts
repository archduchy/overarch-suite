import {
  Stroke,
  Transform,
  transformMask,
  type AffineMatrix,
  type Mask,
  type PenPoint,
  type Sampling,
  type TileEdit,
  type TileGrid,
  type WorkerPool
} from '@open-pencil/pixels'

import { BigStroke, startBigStroke, type StrokeInput } from './big-stroke'
import { lightness, type PartName } from './recipe/parts'
import { wholeTiles, type Changed, type PictureLevels } from './show/levels'
import type { PictureStroke, PictureTransform, StrokeOptions } from './types'
import { WaitingWork } from './waiting'

/** What is being drawn and not yet a step. */
interface Running {
  /** Brings the pixels up to date, and what is shown of `level` when that is about to be drawn. */
  show: (level: number | null) => void
  /** Ends it as it is. */
  end: () => void
  /** Ends it as if it never was. */
  cancel: () => void
}

/** A big brush's stroke that has ended, while workers finish its pixels. */
interface Finishing {
  show: (level: number) => void
  /** Finishes it here and now. */
  now: () => void
  /** Drops it. What waits for it goes on once `release` is called. */
  cancel: () => void
  release: () => void
}

/** A stroke on a mask paints how much is let through: erasing hides, and a colour is a grey. */
function maskBrush({ erase, color, ...brush }: StrokeOptions): StrokeOptions {
  const [red, green, blue] = erase ? [0, 0, 0] : color
  const grey = lightness(red, green, blue)
  return { ...brush, color: [grey, grey, grey] }
}

export interface TransformOptions {
  copy?: boolean
  label?: string
}

/** The open picture that is drawn on, and what it does with what comes of that. */
export interface DrawnPicture {
  readonly session: {
    readonly grid: TileGrid
    readonly part: PartName
    readonly selection: Mask | null
    readonly closed: boolean
  }
  readonly levels: PictureLevels
  readonly workers: () => WorkerPool | null
  /** Tiles of the grid hold other pixels. */
  readonly touch: (changed: Changed) => void
  /** Only one level shows something else, as while a big brush is drawn there alone. */
  readonly touchLevel: (level: number, changed: Changed) => void
  /** `touch`, with the layer drawn again. */
  readonly show: (changed: Changed) => void
  /** More was drawn, whose pixels are worked out just before the layer is drawn again. */
  readonly advance: () => void
  /** What was drawn went, and the grid never held it. */
  readonly undone: () => void
  readonly redraw: () => void
  /** Makes what was drawn one undo step. */
  readonly commit: (label: string, edit: TileEdit, selection?: Mask | null) => void
}

/** What is drawn on an open picture: strokes and moved pixels, one at a time, each then a step. */
export class Drawing {
  /** What is drawn next waits here for what is still being worked out. */
  readonly work = new WaitingWork()
  private running: Running | null = null
  private finishing: Finishing | null = null
  private another: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly on: DrawnPicture) {}

  /** Whether something is being drawn that is no step yet. */
  get isActive(): boolean {
    return this.running !== null || this.finishing !== null
  }

  /** Brings what is shown of `level` up to date, which is about to be drawn. */
  show(level: number): void {
    ;(this.finishing ?? this.running)?.show(level)
  }

  /** Brings the grid up to date with what is being drawn. */
  flush(): void {
    this.running?.show(null)
  }

  /** Ends what is being drawn as it is. Its pixels may still have to be worked out. */
  end(): void {
    this.running?.end()
  }

  /** The same, with its pixels there on return. */
  endNow(): void {
    this.running?.end()
    while (this.finishing) this.finishing.now()
  }

  /** Drops what is being drawn. What waits for it goes on once the function given is called. */
  cancel(): () => void {
    this.running?.cancel()
    const { finishing } = this
    finishing?.cancel()
    return () => finishing?.release()
  }

  close(): void {
    clearTimeout(this.another)
    // Whoever waits for this picture would wait for good.
    this.work.close()
  }

  beginStroke(options: StrokeOptions): PictureStroke {
    const { on } = this
    this.running?.end()
    const { label, ...given } = options
    const name = label ?? (given.erase ? 'Erase' : 'Paint')
    const brush = on.session.part === 'mask' ? maskBrush(given) : given
    let stroke: Stroke | BigStroke | null = null
    let over = false
    const drawing = (use: (stroke: StrokeInput) => void) => {
      if (over) return
      this.whenReady(() => {
        if (stroke) use(stroke)
      })
    }
    const running: Running = {
      show: (level) => {
        if (stroke instanceof BigStroke) {
          if (level !== null) this.showBig(stroke, level)
        } else if (stroke) this.on.touch(stroke.flush())
      },
      end: () => {
        finish((drawn) => {
          if (drawn instanceof BigStroke) this.finishBig(name, drawn)
          else this.on.commit(name, drawn.finish())
        })
      },
      cancel: () => {
        finish((drawn) => {
          if (drawn instanceof BigStroke) this.cancelBig(drawn)
          else this.on.show(wholeTiles(drawn.cancel()))
        })
      }
    }
    const finish = (how: (stroke: Stroke | BigStroke) => void) => {
      if (over) return
      over = true
      if (this.running === running) this.running = null
      this.whenReady(() => {
        if (stroke) how(stroke)
      })
    }
    this.running = running
    this.whenReady(() => {
      const { grid, selection } = on.session
      stroke =
        startBigStroke(on.levels, brush, selection, on.workers, on.touchLevel) ??
        new Stroke(grid, brush, selection)
    })
    return {
      add: (points) => {
        drawing((drawn) => {
          for (const { x, y, pressure } of points) drawn.add(x, y, pressure)
          this.on.advance()
        })
      },
      line: (from: PenPoint, to: PenPoint) => {
        drawing((drawn) => {
          drawn.line(from, to)
          this.on.advance()
        })
      },
      end: running.end,
      cancel: running.cancel
    }
  }

  private showBig(stroke: BigStroke, level: number): void {
    if (!stroke.show(level)) this.drawAnother()
  }

  /** There was no time for all of it: the next frame goes on, even while the pen rests. */
  drawAnother(): void {
    clearTimeout(this.another)
    this.another = setTimeout(() => {
      if (!this.on.session.closed) this.on.redraw()
    })
  }

  private cancelBig(stroke: BigStroke): void {
    stroke.cancel()
    this.on.undone()
  }

  /** Makes a big brush's stroke a step once its pixels are there; what comes next waits for it. */
  private finishBig(name: string, stroke: BigStroke): void {
    const release = this.work.hold()
    const over = (then: () => void) => {
      if (this.finishing !== finishing) return
      this.finishing = null
      try {
        then()
      } finally {
        release()
      }
    }
    const finishing: Finishing = {
      show: (level) => this.showBig(stroke, level),
      now: () => over(() => this.on.commit(name, stroke.now())),
      cancel: () => {
        this.finishing = null
        this.cancelBig(stroke)
      },
      release
    }
    this.finishing = finishing
    stroke
      .finish()
      .then(
        (edit) =>
          over(() => {
            stroke.hide()
            this.on.commit(name, edit)
          }),
        // A worker stopped: the page does it alone.
        () => finishing.now()
      )
      .catch((error: unknown) => {
        console.warn('[Painting] A stroke could not be kept:', error)
      })
  }

  beginTransform({
    copy = false,
    label = 'Transform pixels'
  }: TransformOptions = {}): PictureTransform {
    this.endNow()
    if (this.work.busy) throw new Error('The picture is still being worked on.')
    const { grid, selection } = this.on.session
    const transform = new Transform(grid, selection, copy)
    let next: { matrix: AffineMatrix; how: Sampling } | null = null
    let last: { matrix: AffineMatrix; how: Sampling } | null = null
    const flush = (): Changed => {
      if (!next) return new Map()
      last = next
      next = null
      return transform.preview(last.matrix, last.how)
    }
    const over = () => {
      const was = this.running === running
      if (was) this.running = null
      return !was
    }
    const running: Running = {
      show: () => this.on.touch(flush()),
      end: () => {
        if (over()) return
        this.on.show(flush())
        const edit = transform.finish()
        const moved = selection && last && transformMask(selection, last.matrix, last.how)
        this.on.commit(label, edit, moved)
      },
      cancel: () => {
        if (!over()) this.on.show(wholeTiles(transform.cancel()))
      }
    }
    this.running = running
    return {
      setMatrix: (matrix, how) => {
        if (this.running !== running) return
        next = { matrix, how }
        this.on.advance()
      },
      commit: running.end,
      cancel: running.cancel
    }
  }

  /** Draws once the pixels are there, unless the picture was closed by then. */
  private whenReady(draw: () => void): void {
    this.work.run(() => {
      if (!this.on.session.closed) draw()
    })
  }
}
