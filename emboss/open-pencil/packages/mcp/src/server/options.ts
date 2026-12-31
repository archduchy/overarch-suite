import type { MCPAccessOptions } from '#mcp/auth'
import type { PathConsent } from '#mcp/consent'
import type { ChosenFolders } from '#mcp/folders'
import type { MCPToolScope } from '#mcp/tool/scope'

/** How a server starts; `appToken` and `tokenlessClients` are `MCPAccessOptions`. */
export interface ServerOptions extends MCPAccessOptions {
  /** TCP port for the HTTP + WebSocket server. Ignored when `withTcp` is false. When set to 0 with `withTcp: true`, binds to an ephemeral port. Defaults to 7600. */
  httpPort?: number
  /** Path to the Unix domain socket. Auto-resolved if omitted. */
  socketPath?: string | null
  /** Whether to also listen on TCP (in addition to the socket). API default is `false`; the CLI passes `true` by default (derived from PORT, default 7600). */
  withTcp?: boolean
  enableEval?: boolean
  /** Tool names omitted from every MCP session. */
  disabledTools?: Iterable<string>
  /** What clients can reach: the whole document (default) or only the user's selection. */
  scope?: MCPToolScope
  mcpRoot?: string | null
  mcpRoots?: readonly string[]
  /**
   * Whether the person had the app open the file at this canonical path, such as from their file
   * manager. `/files` then reads and saves that one file outside the roots; tools do not.
   */
  givenFiles?: (path: string) => boolean
  /**
   * Folders the file tools use beside the roots: the one a session's connector was started in, and
   * those the owner chose. `/files` does not read or write them: the page gets only the documents
   * a call opened or saved there, one by one.
   */
  chosenFolders?: ChosenFolders
  /**
   * Told each document outside the roots that a tool call may open or save. Whoever keeps them can
   * let `givenFiles` know them after a restart, as a page that still has one open needs.
   */
  rememberFile?: (path: string) => void
  /** Asked before a tool reads or writes a file its caller named; see `stdioPathConsent`. */
  pathConsent?: PathConsent
  /** The server's token, for the app and every endpoint. Auto-generated (32-hex) when omitted. Pass null explicitly to disable auth. `/mcp` also takes `mcpClientToken(authToken)`, which opens nothing else. */
  authToken?: string | null
  corsOrigin?: string | readonly string[] | null
  /**
   * If set, the server starts a grace-period timer while no app is attached.
   * The timer closes the server and removes its discovery file unless an app
   * registers before it expires. A later app disconnect starts a new grace
   * period, which lets app-spawned servers survive brief reloads while still
   * cleaning up after renderer or process crashes. Undefined/0 disables the
   * watchdog — the default, since a bare CLI invocation for manual testing
   * should not self-terminate just because nobody connected yet. The desktop
   * app opts in when it spawns the server.
   */
  appAttachTimeoutMs?: number
  /**
   * How long an MCP session may sit without requests before it is closed.
   * Defaults to 15 minutes; 0 disables expiration. An open GET/SSE stream
   * does not count as activity.
   */
  sessionIdleTimeoutMs?: number
  /**
   * How long a tool call waits for the app to register before it fails with
   * APP_NOT_CONNECTED. Defaults to 10 s so a stdio bridge started slightly
   * before the desktop app still succeeds; tests shorten it.
   */
  appWaitTimeoutMs?: number
  /**
   * Whoever sends the calls starts the app again before the next one, as Emboss's own connector
   * does. A call that finds no app then says that the app ended before it answered, rather than
   * having the agent stop and ask the person to start it.
   */
  appStartsAgain?: boolean
  /**
   * Lists the tools for one kind of document, such as the slide tools for decks, whether or not
   * such a document is open. For a client that reads the list once and never hears it changed;
   * the app refuses a call on a document of another kind.
   */
  listEveryKind?: boolean
}
