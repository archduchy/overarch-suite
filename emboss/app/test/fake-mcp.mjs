/**
 * Stands in for the build's MCP server: health, a session, two tools less those switched off, and an
 * editor when told so. It says in the discovery file which settings it runs with, as the real one does.
 */
export const FAKE_CONNECTOR = `
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
const sessions = new Set()
let resumed = null
let project = null
let folders = null
let made = 0
export async function startServer({ httpPort, authToken, listEveryKind, appStartsAgain, disabledTools = [], scope, chosenFolders, rememberFile, givenFiles }) {
  folders = chosenFolders
  const answer = (id, method, params) => {
    if (method === 'initialize') return { protocolVersion: params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'emboss', version: '1' } }
    if (method === 'tools/list') return { tools: [{ name: 'one' }, { name: 'two' }].filter(({ name }) => !disabledTools.includes(name)), every: listEveryKind, startsAgain: appStartsAgain }
    if (params?.name === 'get_authoring_reference') {
      rememberFile(params.arguments?.file)
      const { closed, howToAdd } = folders
      let more
      try {
        more = folders.more()
      } catch (error) {
        more = error.name
      }
      return { project, asked: folders.project, more, closed, howToAdd, kept: givenFiles(params.arguments?.file) }
    }
    return { content: [{ type: 'text', text: params?.name ?? '' }], resumed }
  }
  const server = createServer((request, response) => {
    if (request.url === '/health') return response.end(JSON.stringify({ status: process.env.FAKE_HEALTH ?? 'no_app' }))
    if (!request.headers.authorization) return response.writeHead(401).end()
    const session = request.headers['mcp-session-id']
    if (request.method === 'DELETE') return response.writeHead(sessions.delete(session) ? 200 : 404).end()
    let body = ''
    request.on('data', (chunk) => (body += chunk)).on('end', () => {
      const { id, method, params } = JSON.parse(body)
      const headers = { 'content-type': 'application/json' }
      if (method === 'initialize') {
        resumed = request.headers['x-openpencil-resumes'] ?? null
        project = request.headers['x-emboss-project'] ?? null
        headers['mcp-session-id'] = 's' + ++made + '-' + process.pid
        sessions.add(headers['mcp-session-id'])
      } else if (!sessions.has(session)) return response.writeHead(404).end()
      if (id === undefined) return response.writeHead(202).end()
      response.writeHead(200, headers).end(JSON.stringify({ jsonrpc: '2.0', id, result: answer(id, method, params) }))
    })
  })
  await new Promise((done, fail) => server.once('error', fail).listen(httpPort, '127.0.0.1', done))
  writeFileSync(process.env.OPENPENCIL_MCP_DISCOVERY_PATH, JSON.stringify({ clientToken: 'x', disabledTools, scope }))
  return { server, close: () => new Promise((done) => { server.close(done); server.closeAllConnections() }) }
}
`
