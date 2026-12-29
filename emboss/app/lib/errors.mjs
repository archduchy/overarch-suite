/** What went wrong while starting, in words for the person. */
export class StartError extends Error {}

/** Emboss's own window could not start; the next try opens in a browser (`own-window.mjs`). */
export class WindowFailed extends StartError {}

/** The build in use has no editor without a window, so Claude needs the window open. */
export class NeedsWindow extends StartError {}
