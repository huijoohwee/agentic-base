import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

test('another view on the page can render with the React inside the browser artifact', async t => {
  const dom = new JSDOM('<main></main>'), previous = [globalThis.window, globalThis.document]
  Object.assign(globalThis, { window: dom.window, document: dom.window.document })
  t.after(() => { [globalThis.window, globalThis.document] = previous; dom.window.close() })
  const { reactRuntime } = await import('../packages/views-react/dist/browser-data-view.js')
  // These are import names: a build points `import … from 'react-dom/client'` at reactRuntime['react-dom/client'].
  const { useState } = reactRuntime.react, { flushSync } = reactRuntime['react-dom'], { jsx } = reactRuntime['react/jsx-runtime']
  const root = reactRuntime['react-dom/client'].createRoot(document.querySelector('main'))
  let raise
  const Counter = ({ label }) => { const [count, set] = useState(1); raise = () => set(count + 1); return jsx('output', { children: `${label} ${count}` }) }
  flushSync(() => root.render(jsx(Counter, { label: 'Shared' })))
  flushSync(() => raise())
  assert.equal(document.querySelector('output').textContent, 'Shared 2')
  flushSync(() => root.unmount())
})
