import * as v from 'valibot'

import type { NodeChange, Paint } from '@open-pencil/kiwi/fig/codec'
import type { Fill, SceneNode, VideoPlayback, VideoTimeline } from '@open-pencil/scene-graph'
import { layerVideoPlayback } from '@open-pencil/scene-graph/media'

type VideoFillPlayback = NonNullable<Paint['videoFillPlayback']>

/** The fields of a clip's place on a timeline that `.fig` keeps as 64-bit whole microseconds. */
const MICROSECOND_FIELDS = ['timelineOffsetUs', 'playbackDurationUs', 'loopPhaseOffsetUs'] as const

/** A clip's place on a timeline as plain numbers, which a document can be copied and shared as. */
export function readVideoTimeline(saved: VideoFillPlayback): VideoTimeline {
  const { timelineOffsetUs, playbackDurationUs, loopPhaseOffsetUs, ...rest } = saved
  const timeline: VideoTimeline = structuredClone(rest)
  const wide = { timelineOffsetUs, playbackDurationUs, loopPhaseOffsetUs }
  for (const field of MICROSECOND_FIELDS) {
    const value = wide[field]
    if (value !== undefined) timeline[field] = Number(value)
  }
  return timeline
}

export function writeVideoTimeline(timeline: VideoTimeline): VideoFillPlayback {
  const { timelineOffsetUs, playbackDurationUs, loopPhaseOffsetUs, ...rest } = timeline
  const saved: VideoFillPlayback = structuredClone(rest)
  const wide = { timelineOffsetUs, playbackDurationUs, loopPhaseOffsetUs }
  for (const field of MICROSECOND_FIELDS) {
    const value = wide[field]
    if (value !== undefined && Number.isFinite(value)) saved[field] = BigInt(Math.round(value))
  }
  return saved
}

const layerPlaybackSchema = v.object({
  autoplay: v.optional(v.boolean()),
  mediaLoop: v.optional(v.boolean()),
  muted: v.optional(v.boolean()),
  showControls: v.optional(v.boolean()),
  startTimeMs: v.optional(v.number()),
  endTimeMs: v.optional(v.number()),
  playbackRate: v.optional(v.number())
})

/** Whether a record paints a video, whose `videoPlayback` is then the video's own. */
export function paintsVideo(record: Pick<NodeChange, 'fillPaints' | 'strokePaints'>): boolean {
  return [...(record.fillPaints ?? []), ...(record.strokePaints ?? [])].some(
    (paint) => paint.type === 'VIDEO'
  )
}

/** `paints` with the playback their record keeps once for the layer given to each video paint. */
export function withLayerPlayback<T extends Fill>(paints: T[], record: NodeChange): T[] {
  if (!paints.some((paint) => paint.type === 'VIDEO')) return paints
  const parsed = v.safeParse(layerPlaybackSchema, record.videoPlayback)
  if (!parsed.success) return paints
  const { mediaLoop, ...rest } = parsed.output
  const playback: VideoPlayback = { ...rest, ...(mediaLoop !== undefined && { loop: mediaLoop }) }
  return paints.map((paint) =>
    paint.type === 'VIDEO' ? { ...paint, videoPlayback: { ...playback } } : paint
  )
}

/** Writes how a layer's videos play on its record, or on the claim an instance makes of them. */
export function serializeVideoPlayback(
  node: Pick<SceneNode, 'fills' | 'strokes'>,
  record: Record<string, unknown>
): void {
  const playback = layerVideoPlayback(node)
  if (!playback) return
  const { loop, ...rest } = playback
  record.videoPlayback = { ...rest, ...(loop !== undefined && { mediaLoop: loop }) }
}
