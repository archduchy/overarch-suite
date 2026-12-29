// Bundles the project's own MCP server, from source, into one file that needs no node_modules.
// node bundle-mcp.mjs <repo folder> <output folder>, with the version it is to say in EMBOSS_VERSION
import { copyFileSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [repo, outDir] = process.argv.slice(2).map((path) => resolve(path))
const load = (path) => import(pathToFileURL(resolve(repo, path)).href)
const { build } = await load('node_modules/vite/dist/node/index.js')
const { createOpenPencilAliases } = await load('vite/aliases.ts')
const { thirdPartyNoticesPlugin } = await load('vite/third-party-notices.ts')
// The browser build swaps some of Node's modules for stand-ins in vite/; here the real ones serve.
const standIns = resolve(repo, 'vite')
const nodeAliases = createOpenPencilAliases(repo).filter(
  ({ replacement }) => !resolve(replacement).startsWith(standIns)
)

await build({
  configFile: false,
  root: repo,
  logLevel: 'warn',
  publicDir: false,
  define: { __EMBOSS_VERSION__: JSON.stringify(process.env.EMBOSS_VERSION) ?? 'undefined' },
  resolve: {
    alias: [
      { find: /^#mcp\/(.*)$/, replacement: `${resolve(repo, 'packages/mcp/src')}/$1` },
      ...nodeAliases
    ]
  },
  plugins: [
    {
      // css-tree reads its data files with require(), from beside itself; take them in.
      name: 'required-json',
      enforce: 'pre',
      transform(code, id) {
        if (!/node_modules/.test(id) || !/createRequire\(import\.meta\.url\)/.test(code)) return
        const imports = []
        const taken = code.replace(/\brequire\((['"])([^'"]+\.json)\1\)/g, (_, quote, path) => {
          imports.push(`import requiredJSON${imports.length} from ${JSON.stringify(path)}`)
          return `requiredJSON${imports.length - 1}`
        })
        if (imports.length > 0) return { code: `${imports.join('\n')}\n${taken}`, map: null }
      }
    },
    {
      name: 'raw-text',
      transform(code, id) {
        if (/\.(md|kiwi)$/.test(id)) return { code: `export default ${JSON.stringify(code)}`, map: null }
      }
    },
    // The licences of what gets bundled, as the editor's own build writes them. Its second part is
    // for the editor's service worker, which is not here.
    thirdPartyNoticesPlugin(repo, outDir)[0]
  ],
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve(repo, 'packages/mcp/src/server.ts'),
    outDir,
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rolldownOptions: { output: { entryFileNames: 'server.mjs', chunkFileNames: '[name]-[hash].mjs' } }
  }
})

// The engines load their .wasm from beside the module that names it.
const WASM = {
  'canvaskit.wasm': 'packages/canvaskit/dist/canvaskit.wasm',
  'taffy.wasm': 'packages/taffy/dist/taffy.wasm',
  'html-engine.wasm': 'packages/html-engine/wasm/html-engine.wasm',
  'harfbuzz.wasm': 'packages/core/node_modules/harfbuzzjs/dist/harfbuzz.wasm'
}
const code = readdirSync(outDir)
  .filter((name) => name.endsWith('.mjs'))
  .map((name) => readFileSync(join(outDir, name), 'utf8'))
  .join('\n')
for (const name of new Set(code.match(/[\w-]+\.wasm\b/g))) {
  if (WASM[name]) copyFileSync(resolve(repo, WASM[name]), join(outDir, name))
  else throw new Error(`The MCP server needs ${name}; add where it is to bundle-mcp.mjs`)
}
