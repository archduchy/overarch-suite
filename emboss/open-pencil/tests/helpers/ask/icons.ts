import { plugin } from 'bun'

// Vite draws the icons as components; the tests only need something in their place.
void plugin({
  name: 'icons',
  setup(build) {
    build.onResolve({ filter: /^~icons\// }, ({ path }) => ({ path, namespace: 'icons' }))
    build.onLoad({ filter: /.*/, namespace: 'icons' }, () => ({
      contents: 'export default () => null',
      loader: 'js'
    }))
  }
})
