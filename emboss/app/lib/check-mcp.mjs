// Starts a freshly built MCP server on a spare port, asks it for its tools, and ends.
// node check-mcp.mjs <folder with server.mjs> <the version it must say>
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const folder = resolve(process.argv[2])
const version = process.argv[3]
process.env.OPENPENCIL_MCP_DISCOVERY_PATH = join(folder, 'check.json')
const port = await new Promise((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const free = probe.address().port
    probe.close(() => done(free))
  })
})
const authToken = randomBytes(32).toString('hex')
const { startServer } = await import(pathToFileURL(join(folder, 'server.mjs')).href)
const server = await startServer({ httpPort: port, withTcp: true, authToken, mcpRoots: [folder], listEveryKind: true })
const origin = `http://127.0.0.1:${port}`
const health = await (await fetch(`${origin}/health`)).json()
if (health.status !== 'no_app') throw new Error(`Unexpected health: ${JSON.stringify(health)}`)

if (health.version !== version) throw new Error(`The MCP server says version ${health.version} instead of ${version}`)

let session
async function call(method, params, id) {
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${authToken}`,
      ...(session ? { 'mcp-session-id': session } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
  })
  session ??= response.headers.get('mcp-session-id')
  return id === undefined ? null : response.json()
}
const hello = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } }, 1)
if (hello.result?.serverInfo?.name !== 'emboss') throw new Error('The MCP server does not say it is Emboss')
if (hello.result.serverInfo.version !== version) {
  throw new Error(`Claude is told version ${hello.result.serverInfo.version} instead of ${version}`)
}
await call('notifications/initialized')
const { result } = await call('tools/list', {}, 2)
if (!(result?.tools?.length > 0)) throw new Error('The MCP server lists no tools')
// One the document tools have, one of the prototype, one that needs the editor, one the app runs.
for (const name of ['render', 'get_prototype', 'edit_page', 'present'])
  if (!result.tools.some((tool) => tool.name === name)) throw new Error(`The MCP server does not list ${name}`)
await server.close()
process.exit(0)
