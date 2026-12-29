import type { LinkMedia } from '../connection'

/** The label a guest's own voice travels under on its way to the host. */
export const VOICE_LABEL = 'voice'

export interface VoiceRelayOptions {
  /** The guests with the board open. */
  guests: () => Iterable<string>
  /** Whether a guest's presence says it is in the call. */
  inCall: (guest: string) => boolean
  mediaOf: (guest: string) => LinkMedia | null
}

/** Passes each guest's voice on to the other guests in the call, since guests only reach the host. */
export function createVoiceRelay({ guests, inCall, mediaOf }: VoiceRelayOptions) {
  const voices = new Map<string, MediaStreamTrack>()
  /** By listener, the track each speaker's voice was last sent as. */
  const sent = new Map<string, Map<string, MediaStreamTrack>>()

  /** Sends and stops voices so everyone in the call hears exactly the others in it. */
  function update() {
    const callers = Array.from(guests()).filter(inCall)
    for (const listener of guests()) {
      const media = mediaOf(listener)
      if (!media) continue
      const heard = sent.get(listener) ?? new Map<string, MediaStreamTrack>()
      sent.set(listener, heard)
      const speakers = callers.includes(listener)
        ? callers.filter((speaker) => speaker !== listener && voices.has(speaker))
        : []
      for (const speaker of Array.from(heard.keys())) {
        if (speakers.includes(speaker)) continue
        media.stop(speaker)
        heard.delete(speaker)
      }
      for (const speaker of speakers) {
        const voice = voices.get(speaker)
        if (!voice || heard.get(speaker) === voice) continue
        media.send(speaker, voice)
        heard.set(speaker, voice)
      }
    }
  }

  return {
    update,
    voiceOf: (guest: string) => voices.get(guest),
    /** Takes the track a guest's voice arrives as, or null when it stops. */
    hear(guest: string, voice: MediaStreamTrack | null) {
      if (voice) voices.set(guest, voice)
      else voices.delete(guest)
      update()
    },
    /** Forgets a guest whose connection is gone, and everything sent over it. */
    forget(guest: string) {
      voices.delete(guest)
      sent.delete(guest)
      update()
    }
  }
}
