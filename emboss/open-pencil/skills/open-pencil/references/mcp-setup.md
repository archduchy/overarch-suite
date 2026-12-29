# MCP server setup

Emboss's MCP server comes with this copy of Emboss. Install nothing for it: the `@open-pencil/*` and `openpencil-mcp` packages on npm are not Emboss's.

## The local app

Give the client the `mcp.mjs` of the launcher folder, `app`, using its full path on this computer. Settings › MCP shows the exact command.

```json
{
  "mcpServers": {
    "emboss": {
      "command": "node",
      "args": ["<Emboss folder>/app/mcp.mjs"]
    }
  }
}
```

In Claude Code: `claude mcp add --scope user emboss -- node "<Emboss folder>/app/mcp.mjs"`. It works in the window when that is open, and without a window otherwise; only its tool `show_window` opens one.

## The development server

`bun run dev` in the source folder runs the editor and, beside it, the MCP server at `http://127.0.0.1:7600/mcp` (Streamable HTTP). A client connects to that address while the editor is open in a browser. If it asks for a token, send the `clientToken` from the server's discovery file as a Bearer token.

Authentication is enabled by default with an automatically generated token. `OPENPENCIL_MCP_AUTH_TOKEN` can supply an explicit non-empty token; an empty value disables authentication. If browser access needs CORS, set `OPENPENCIL_MCP_CORS_ORIGIN` to a trusted origin. Never combine wildcard CORS (`*`) with disabled authentication.

## Browser-native WebMCP (experimental)

WebMCP is off by default. In **Settings → MCP → WebMCP**, choose **Inspect** for read-only tools or **Edit** for scoped changes. These controls are independent of local MCP settings. Supporting browsers expose inspection and undoable existing-layer/property and variable edits directly from the Emboss workspace through `document.modelContext`, without an MCP server connection. Discover this browser surface separately: it excludes structural creation/deletion, arbitrary JS/JSX execution, external assets, filesystem operations, and credentials.

Calls capture the active document/page. Cancellation prevents an edit from starting but does not reverse an already committed edit; use editor undo instead. Atomic edits require at most 10,000 nodes and variables combined, including when these same tools run through app AI/MCP.

## Tool access

Users configure local server tools in **Settings → Tool access** → **Local MCP**, independently from **Built-in AI** tool preferences. Local MCP changes require a server restart and client reconnection; built-in AI changes apply to the next message. ACP and Pi agents use the MCP surface, not the direct-model AI tool selection. Tool switches are not a sandbox: enabled scripting tools can still perform operations whose dedicated tools are disabled.

Discover available tools and their arguments from the connected server or browser; availability varies by version and mode. Each tool's schema and execution/exposure metadata are authoritative. Numeric inputs accept numbers or numeric strings consistently, but reject non-finite values. Do not rely on a fixed tool count or a copied inventory.

> Tool availability can depend on server mode. `open_document` and disk-writing export paths are scoped to the effective filesystem root, and so is `save_document` when it receives `path`; without one it saves to the file the document is open from. For the desktop app's server, set the root in Settings › MCP: the app replaces an `OPENPENCIL_MCP_ROOT` value set before launch. For a server you start yourself, set `OPENPENCIL_MCP_ROOT` explicitly.
